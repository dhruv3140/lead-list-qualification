import { q } from "./db";
import { classify, generatePrompts, setDeadline } from "./llm";
import { cleanCompanyName, cleanFirstName, cleanLastName, companyDomain, isValidEmail, postFitCheck } from "./clean";

export const STAGES = ["importing", "preprocess", "prompts", "review", "company", "title", "post", "completed"] as const;
export type Stage = (typeof STAGES)[number];

const TIME_BUDGET_MS = 28_000; // a new batch starts only inside this window; LLM retries stop at 50 s
const HARD_LIMIT_MS = 50_000;
const COMPANY_BATCH = 15;
const TITLE_BATCH = 40;
const CONCURRENCY = Number(process.env.LLM_CONCURRENCY) || 3;

type Raw = Record<string, unknown>;

const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
function pick(row: Record<string, string>, names: string[]) {
  for (const n of names) if (row[n] !== undefined && String(row[n]).trim()) return String(row[n]).trim();
  return "";
}

/** Map one CSV row (any header spelling) to the lead columns. */
export function mapRow(rawRow: Raw) {
  const row: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawRow)) row[norm(k)] = v == null ? "" : String(v);
  const first = pick(row, ["firstname", "first"]);
  const last = pick(row, ["lastname", "last", "surname"]);
  const full = pick(row, ["fullname", "name", "contactname"]) || `${first} ${last}`.trim();
  const company = pick(row, ["companyname", "company", "organization", "organisation", "account", "accountname"]);
  const website = pick(row, ["companywebsite", "website", "domain", "companydomain", "url"]);
  return {
    email: pick(row, ["email", "workemail", "emailaddress", "businessemail", "primaryemail"]),
    first_name: first, last_name: last, full_name: full,
    title: pick(row, ["title", "jobtitle", "position", "role"]),
    company_name: company, website,
    employees: pick(row, ["companyemployeecount", "employeecount", "employees", "companysize", "headcount", "size"]),
    industry: pick(row, ["companyindustry", "industry"]),
    description: pick(row, ["companydescription", "description", "companyseodescription", "companyproductandservices"]).slice(0, 700),
    location: pick(row, ["companylocation", "location", "companycountry"]),
    country: pick(row, ["companycountry", "country"]),
    extra: {
      linkedin: pick(row, ["linkedin", "linkedinurl"]), phone: pick(row, ["mobilephone", "phone"]),
      seniority: pick(row, ["seniority"]), department: pick(row, ["department"]),
      size: pick(row, ["companysize"]), person_country: pick(row, ["country"])
    }
  };
}

export async function importRows(campaignId: string, offset: number, rows: Raw[]) {
  const mapped = rows.map((r, i) => {
    const m = mapRow(r);
    const domain = companyDomain(m.website);
    return {
      ...m, row_idx: offset + i, company_domain: domain,
      ckey: `${(m.company_name || "").toLowerCase().trim()}|${domain}`,
      tkey: m.title.toLowerCase().replace(/\s+/g, " ").trim()
    };
  });
  await q(
    `INSERT INTO leads (campaign_id, row_idx, email, first_name, last_name, full_name, title, company_name, website, company_domain,
       employees, industry, description, location, country, extra, ckey, tkey)
     SELECT $1::uuid, x.row_idx, x.email, x.first_name, x.last_name, x.full_name, x.title, x.company_name, x.website, x.company_domain,
       x.employees, x.industry, x.description, x.location, x.country, x.extra, x.ckey, x.tkey
     FROM jsonb_to_recordset($2::jsonb) AS x(row_idx int, email text, first_name text, last_name text, full_name text, title text,
       company_name text, website text, company_domain text, employees text, industry text, description text, location text,
       country text, extra jsonb, ckey text, tkey text)
     ON CONFLICT (campaign_id, row_idx) DO NOTHING`,
    [campaignId, JSON.stringify(mapped)]
  );
  return mapped.length;
}

async function setStage(id: string, stage: Stage, error = "") {
  await q(`UPDATE campaigns SET stage=$2, last_error=$3, updated_at=NOW() WHERE id=$1::uuid`, [id, stage, error]);
}

/** Step 3: blank, malformed and duplicate emails. All set-based SQL, so it is fast for any size. */
async function preprocess(id: string) {
  await q(`UPDATE leads SET email=lower(btrim(email)) WHERE campaign_id=$1::uuid`, [id]);
  await q(`UPDATE leads SET status='dropped', drop_reason='blank_email' WHERE campaign_id=$1::uuid AND email=''`, [id]);
  // Malformed addresses are screened in pages (keyset pagination) by the shared JS validator.
  let lastId = 0;
  for (;;) {
    const rows = await q(`SELECT id, email FROM leads WHERE campaign_id=$1::uuid AND status='active' AND id > $2 ORDER BY id LIMIT 5000`, [id, lastId]);
    if (!rows.length) break;
    lastId = rows[rows.length - 1].id;
    const bad = rows.filter(r => !isValidEmail(r.email)).map(r => r.id);
    if (bad.length) await q(`UPDATE leads SET status='dropped', drop_reason='malformed_email' WHERE id = ANY($1::bigint[])`, [bad]);
  }
  await q(
    `UPDATE leads l SET status='dropped', drop_reason='duplicate_email'
     FROM (SELECT id, row_number() OVER (PARTITION BY email ORDER BY row_idx) AS rn
           FROM leads WHERE campaign_id=$1::uuid AND status='active') d
     WHERE l.id = d.id AND d.rn > 1`,
    [id]
  );
}

async function pool<T>(tasks: Array<() => Promise<T>>, size: number) {
  const results: T[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, async () => {
    while (next < tasks.length) { const i = next++; results[i] = await tasks[i](); }
  }));
  return results;
}

/** Company fit works on UNIQUE companies, so 10,000 leads at 2,000 companies cost 2,000 evaluations. */
async function companyStep(id: string, prompt: string) {
  const started = Date.now();
  let processed = 0;
  let lastError = "";
  while (Date.now() - started < TIME_BUDGET_MS) {
    const pending = await q(
      `SELECT DISTINCT ON (ckey) ckey, company_name, industry, employees, location, country, website, description, extra->>'size' AS size
       FROM leads WHERE campaign_id=$1::uuid AND status='active' AND company_fit IS NULL ORDER BY ckey LIMIT $2`,
      [id, COMPANY_BATCH * CONCURRENCY]
    );
    if (!pending.length) return { done: true, processed };
    const chunks: typeof pending[] = [];
    for (let i = 0; i < pending.length; i += COMPANY_BATCH) chunks.push(pending.slice(i, i + COMPANY_BATCH));
    const decided = await pool(chunks.map(chunk => async () => {
      const items = chunk.map((c, i) => ({
        id: String(i), company: c.company_name, industry: c.industry, employee_count_range: c.employees, employee_count_exact: c.size || undefined, country: c.country,
        headquarters: c.location, website: c.website, description: c.description
      }));
      try {
        const out = await classify(prompt, items);
        return chunk.flatMap((c, i) => out.has(String(i)) ? [{ ckey: c.ckey, ...out.get(String(i))! }] : []);
      } catch (error) { lastError = error instanceof Error ? error.message : String(error); return []; }
    }), CONCURRENCY);
    const flat = decided.flat();
    if (!flat.length) throw new Error(lastError || "The AI returned no usable company decisions. Check the model and API key, then resume.");
    await q(
      `UPDATE leads l SET company_fit=x.fit, company_reason=x.reason
       FROM jsonb_to_recordset($2::jsonb) AS x(ckey text, fit text, reason text)
       WHERE l.campaign_id=$1::uuid AND l.ckey=x.ckey AND l.status='active' AND l.company_fit IS NULL`,
      [id, JSON.stringify(flat)]
    );
    processed += flat.length;
  }
  return { done: false, processed };
}

async function titleStep(id: string, prompt: string) {
  const started = Date.now();
  let processed = 0;
  let lastError = "";
  while (Date.now() - started < TIME_BUDGET_MS) {
    const pending = await q(
      `SELECT DISTINCT ON (tkey) tkey, title, department, seniority
       FROM (SELECT tkey, title, extra->>'department' AS department, extra->>'seniority' AS seniority
             FROM leads WHERE campaign_id=$1::uuid AND status='active' AND title_fit IS NULL) t
       ORDER BY tkey LIMIT $2`,
      [id, TITLE_BATCH * CONCURRENCY]
    );
    if (!pending.length) return { done: true, processed };
    const chunks: typeof pending[] = [];
    for (let i = 0; i < pending.length; i += TITLE_BATCH) chunks.push(pending.slice(i, i + TITLE_BATCH));
    const decided = await pool(chunks.map(chunk => async () => {
      const items = chunk.map((c, i) => ({ id: String(i), job_title: c.title }));
      try {
        const out = await classify(prompt, items);
        return chunk.flatMap((c, i) => out.has(String(i)) ? [{ tkey: c.tkey, ...out.get(String(i))! }] : []);
      } catch (error) { lastError = error instanceof Error ? error.message : String(error); return []; }
    }), CONCURRENCY);
    const flat = decided.flat();
    if (!flat.length) throw new Error(lastError || "The AI returned no usable title decisions. Check the model and API key, then resume.");
    await q(
      `UPDATE leads l SET title_fit=x.fit, title_reason=x.reason
       FROM jsonb_to_recordset($2::jsonb) AS x(tkey text, fit text, reason text)
       WHERE l.campaign_id=$1::uuid AND l.tkey=x.tkey AND l.status='active' AND l.title_fit IS NULL`,
      [id, JSON.stringify(flat)]
    );
    processed += flat.length;
  }
  return { done: false, processed };
}

/** Post-fit checks in pages of 2,000: personal email, domain match, then name cleaning for survivors. */
async function postStep(id: string) {
  const started = Date.now();
  while (Date.now() - started < TIME_BUDGET_MS) {
    const rows = await q(
      `SELECT id, email, website, first_name, last_name, full_name, company_name FROM leads
       WHERE campaign_id=$1::uuid AND status='active' AND post_checked=FALSE ORDER BY id LIMIT 2000`, [id]);
    if (!rows.length) return true;
    const out = rows.map(r => {
      const check = postFitCheck(r.email, r.website);
      const first = cleanFirstName(r.first_name || r.full_name || "");
      const last = cleanLastName(r.last_name || (r.first_name ? "" : r.full_name.split(" ").slice(1).join(" ")));
      return {
        id: r.id, drop: check === "ok" ? "" : check,
        clean_first: first, clean_last: last, clean_full: `${first} ${last}`.trim(),
        clean_company: cleanCompanyName(r.company_name)
      };
    });
    await q(
      `UPDATE leads l SET post_checked=TRUE,
         status = CASE WHEN x.drop = '' THEN 'active' ELSE 'dropped' END,
         drop_reason = x.drop, clean_first=x.clean_first, clean_last=x.clean_last, clean_full=x.clean_full, clean_company=x.clean_company
       FROM jsonb_to_recordset($1::jsonb) AS x(id bigint, drop text, clean_first text, clean_last text, clean_full text, clean_company text)
       WHERE l.id = x.id`,
      [JSON.stringify(out)]
    );
  }
  return false;
}

export async function summary(id: string) {
  const [s] = await q(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE drop_reason='blank_email')::int AS blank_email,
       count(*) FILTER (WHERE drop_reason='malformed_email')::int AS malformed_email,
       count(*) FILTER (WHERE drop_reason='duplicate_email')::int AS duplicate_email,
       count(*) FILTER (WHERE company_fit IS NOT NULL)::int AS company_scored,
       count(*) FILTER (WHERE company_fit='fit')::int AS company_fit,
       count(*) FILTER (WHERE company_fit='no_fit')::int AS company_no_fit,
       count(*) FILTER (WHERE title_fit IS NOT NULL)::int AS title_scored,
       count(*) FILTER (WHERE title_fit='fit')::int AS title_fit,
       count(*) FILTER (WHERE title_fit='no_fit')::int AS title_no_fit,
       count(*) FILTER (WHERE drop_reason='personal_email')::int AS personal_email,
       count(*) FILTER (WHERE drop_reason='domain_mismatch')::int AS domain_mismatch,
       count(DISTINCT ckey) FILTER (WHERE company_fit IS NOT NULL)::int AS companies_scored,
       count(DISTINCT tkey) FILTER (WHERE title_fit IS NOT NULL)::int AS titles_scored,
       count(*) FILTER (WHERE status='active' AND post_checked)::int AS qualified
     FROM leads WHERE campaign_id=$1::uuid`, [id]);
  const after = s.total - s.blank_email - s.malformed_email - s.duplicate_email;
  return { ...s, after_preprocessing: after };
}

/**
 * Do one bounded unit of work and return. The campaign row records the stage, and every lead row records
 * its own results, so the browser can call this again after a pause, a crash or a page reload.
 */
export async function step(id: string) {
  const [c] = await q(`SELECT id, stage, icp_text, company_prompt, title_prompt, expected_rows FROM campaigns WHERE id=$1::uuid`, [id]);
  if (!c) throw new Error("Campaign not found");
  setDeadline(Date.now() + HARD_LIMIT_MS);
  try {
    switch (c.stage as Stage) {
      case "importing": {
        const [n] = await q(`SELECT count(*)::int AS n FROM leads WHERE campaign_id=$1::uuid`, [id]);
        if (c.expected_rows && n.n < c.expected_rows) return { stage: "importing", message: `Imported ${n.n} of ${c.expected_rows} rows` };
        await setStage(id, "preprocess");
        return { stage: "preprocess" };
      }
      case "preprocess":
        await preprocess(id);
        await setStage(id, "prompts");
        return { stage: "prompts" };
      case "prompts": {
        if (!c.company_prompt || !c.title_prompt) {
          const p = await generatePrompts(c.icp_text);
          await q(`UPDATE campaigns SET company_prompt=COALESCE(company_prompt,$2), title_prompt=COALESCE(title_prompt,$3) WHERE id=$1::uuid`, [id, p.company, p.title]);
        }
        await setStage(id, "review");
        return { stage: "review", message: "Prompts generated. Review or edit them, then continue." };
      }
      case "review":
        return { stage: "review", message: "Waiting for approval of the prompts." };
      case "company": {
        const r = await companyStep(id, c.company_prompt);
        if (r.done) {
          await q(`UPDATE leads SET status='dropped', drop_reason='company_no_fit' WHERE campaign_id=$1::uuid AND status='active' AND company_fit='no_fit'`, [id]);
          await setStage(id, "title");
          return { stage: "title" };
        }
        return { stage: "company", processed: r.processed };
      }
      case "title": {
        const r = await titleStep(id, c.title_prompt);
        if (r.done) {
          await q(`UPDATE leads SET status='dropped', drop_reason='title_no_fit' WHERE campaign_id=$1::uuid AND status='active' AND title_fit='no_fit'`, [id]);
          await setStage(id, "post");
          return { stage: "post" };
        }
        return { stage: "title", processed: r.processed };
      }
      case "post": {
        const done = await postStep(id);
        if (done) { await setStage(id, "completed"); return { stage: "completed" }; }
        return { stage: "post" };
      }
      default:
        return { stage: "completed" };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Step failed";
    await q(`UPDATE campaigns SET last_error=$2, updated_at=NOW() WHERE id=$1::uuid`, [id, message]);
    throw error;
  }
}

/** Approve prompts and start the fit stages. */
export async function approve(id: string) {
  await q(`UPDATE campaigns SET stage='company', last_error='', updated_at=NOW() WHERE id=$1::uuid AND stage='review'`, [id]);
}

/** Start again from company fit after the prompts were edited. Clears fit decisions and post-check drops. */
export async function rerun(id: string) {
  await q(
    `UPDATE leads SET status='active', drop_reason='', company_fit=NULL, company_reason='', title_fit=NULL, title_reason='',
       post_checked=FALSE, clean_first='', clean_last='', clean_full='', clean_company=''
     WHERE campaign_id=$1::uuid AND drop_reason NOT IN ('blank_email','malformed_email','duplicate_email')`, [id]);
  await q(`UPDATE campaigns SET stage='company', last_error='', updated_at=NOW() WHERE id=$1::uuid`, [id]);
}
