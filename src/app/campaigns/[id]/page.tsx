"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { statusOf } from "@/lib/ui";

type Summary = Record<string, number>;
type Campaign = {
  id: string; name: string; stage: string; icp_text: string; icp_filename: string; csv_filename: string;
  company_prompt: string | null; title_prompt: string | null; expected_rows: number; import_errors: string[]; last_error: string;
};
type Lead = {
  id: number; email: string; first_name: string; last_name: string; title: string; company_name: string; clean_first: string; clean_company: string;
  company_fit: string | null; title_fit: string | null; status: string; post_checked: boolean; drop_reason: string; company_reason: string; title_reason: string;
};

const STEP_LABELS = ["Import", "Clean", "Prompts", "Company Fit", "Title Fit", "Finalize"];
function stepIndex(stage: string) {
  return ({ importing: 0, preprocess: 1, prompts: 2, review: 2, company: 3, title: 4, post: 5, completed: 6 } as Record<string, number>)[stage] ?? 0;
}
const REASONS: Record<string, string> = {
  blank_email: "Blank email", malformed_email: "Malformed email", duplicate_email: "Duplicate email", company_no_fit: "Company no fit",
  title_no_fit: "Title no fit", personal_email: "Personal email", domain_mismatch: "Domain mismatch"
};

function Stat({ label, value, good }: { label: string; value: number | string; good?: boolean }) {
  return <div className={`stat ${good ? "good" : ""}`}><small>{label}</small><strong>{typeof value === "number" ? value.toLocaleString() : value}</strong></div>;
}
function Fit({ v }: { v: string | null }) {
  if (!v) return <span className="muted">-</span>;
  return <span className={`pill ${v === "fit" ? "green" : "red"}`}>{v === "fit" ? "Fit" : "No Fit"}</span>;
}

export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const [c, setC] = useState<Campaign | null>(null);
  const [s, setS] = useState<Summary | null>(null);
  const [tab, setTab] = useState("overview");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const stop = useRef(false);
  const started = useRef(false);
  const [companyPrompt, setCompanyPrompt] = useState("");
  const [titlePrompt, setTitlePrompt] = useState("");
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/campaigns/${id}`, { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) { setError(data.error || "Could not load campaign."); return null; }
    setC(data.campaign); setS(data.summary);
    return data.campaign as Campaign;
  }, [id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (c && !dirty) { setCompanyPrompt(c.company_prompt || ""); setTitlePrompt(c.title_prompt || ""); } }, [c, dirty]);

  /** Calls the step endpoint until the campaign completes, needs review, fails or the user pauses. */
  const run = useCallback(async (action?: string) => {
    if (running) return;
    stop.current = false; setRunning(true); setError(""); setNote("");
    let body: Record<string, unknown> = action ? { action } : {};
    let failures = 0;
    try {
      for (;;) {
        const res = await fetch(`/api/campaigns/${id}/step`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
        const data = res ? await res.json().catch(() => ({ error: "Bad response" })) : { error: "Network error" };
        if (!res || !res.ok) {
          // Rate limits and timeouts are common with AI APIs. Finished batches are saved, so retry a few times before giving up.
          if (++failures > 6) throw new Error(data.error || "Step failed.");
          setNote(`Waiting and retrying (${failures}/6): ${data.error || "step failed"}`);
          await new Promise(r => setTimeout(r, 5000));
          if (stop.current) { setNote("Paused. Progress is saved; press Resume to continue from the last finished batch."); break; }
          continue;
        }
        failures = 0; body = {}; setNote("");
        setS(data.summary);
        await load();
        if (data.stage === "completed") break;
        if (data.stage === "review") { setTab("prompts"); break; }
        if (data.stage === "importing" && /Imported/.test(data.message || "")) { setNote(data.message); await new Promise(r => setTimeout(r, 1500)); }
        if (stop.current) { setNote("Paused. Progress is saved; press Resume to continue from the last finished batch."); break; }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally { setRunning(false); await load(); }
  }, [id, load, running]);

  useEffect(() => {
    if (c && search.get("autorun") === "1" && !started.current && ["importing", "preprocess", "prompts"].includes(c.stage)) { started.current = true; run(); }
  }, [c, search, run]);

  async function savePrompts(rerun: boolean) {
    setError("");
    const res = await fetch(`/api/campaigns/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ company_prompt: companyPrompt, title_prompt: titlePrompt, rerun }) });
    if (!res.ok) { setError((await res.json()).error || "Could not save."); return; }
    setDirty(false); await load();
    if (rerun) run();
  }

  if (!c || !s) return <>{error ? <div className="err">{error}</div> : <p className="muted">Loading...</p>}</>;

  const status = statusOf(c.stage);
  const idx = stepIndex(c.stage);
  const pct = Math.round((Math.min(idx, 6) / 6) * 100);
  const canRun = ["importing", "preprocess", "prompts", "company", "title", "post"].includes(c.stage);
  const resumed = c.stage !== "importing" && c.stage !== "preprocess";

  return (
    <>
      <div className="row between">
        <div className="row"><Link href="/">&larr;</Link><h1>{c.name}</h1><span className={`pill ${status.cls}`}>{running ? "Processing" : status.label}</span></div>
        {c.stage === "completed" && <a className="btn" href={`/api/campaigns/${id}/export`}>Export CSV</a>}
      </div>
      <div className="tabs">
        {["overview", "prompts", "files", "leads"].map(t => <button key={t} className={`tab ${tab === t ? "on" : ""}`} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      </div>
      {error && <div className="err">{error}</div>}
      {c.last_error && !error && !running && c.stage !== "completed" && <div className="err">Last run stopped: {c.last_error} Press Resume to continue.</div>}
      {note && <div className="note">{note}</div>}

      {tab === "overview" && (
        <>
          <div className="card">
            <div className="steps">
              {STEP_LABELS.map((l, i) => <div key={l} className={`step ${idx > i || c.stage === "completed" ? "done" : idx === i ? "now" : ""}`}><i />{l}</div>)}
            </div>
            <div className="row between" style={{ marginBottom: 8 }}>
              <b>{c.stage === "completed" ? "Completed" : c.stage === "review" ? "Waiting for prompt review" : running ? "Processing leads..." : "Not running"}</b>
              <span>{c.stage === "completed" ? 100 : pct}%</span>
            </div>
            <div className="bar"><div style={{ width: `${c.stage === "completed" ? 100 : pct}%` }} /></div>
            <div className="row" style={{ marginTop: 14 }}>
              {c.stage === "review" && <button className="btn" onClick={() => run("approve")} disabled={running}>Approve prompts and run fit checks</button>}
              {canRun && !running && <button className="btn" onClick={() => run()}>{resumed ? "Resume" : "Start"}</button>}
              {running && <button className="btn secondary" onClick={() => { stop.current = true; setNote("Pausing after the current batch..."); }}>Pause</button>}
            </div>
          </div>
          <div className="grid">
            <Stat label="Leads Imported" value={s.total} />
            <Stat label="After Cleaning" value={s.after_preprocessing} />
            <Stat label="Companies Scored" value={s.companies_scored} />
            <Stat label="Titles Scored" value={s.titles_scored} />
            <Stat label="Company Fit" value={s.company_fit} />
            <Stat label="Title Fit" value={s.title_fit} />
            <Stat label="Dropped: Personal Email" value={s.personal_email} />
            <Stat label="Dropped: Domain Mismatch" value={s.domain_mismatch} />
            <Stat label="Final Qualified Leads" value={c.stage === "completed" ? s.qualified : "-"} good />
          </div>
          <div className="card" style={{ marginTop: 16 }}>
            <h2>Processing Breakdown</h2>
            <table className="breakdown"><tbody>
              <tr><td>Total imported leads</td><td>{s.total.toLocaleString()}</td></tr>
              <tr><td>Blank emails (dropped)</td><td>{s.blank_email.toLocaleString()}</td></tr>
              <tr><td>Malformed emails (dropped)</td><td>{s.malformed_email.toLocaleString()}</td></tr>
              <tr><td>Duplicate emails (dropped)</td><td>{s.duplicate_email.toLocaleString()}</td></tr>
              <tr><td>Leads remaining after preprocessing</td><td>{s.after_preprocessing.toLocaleString()}</td></tr>
              <tr><td>Company fit / no fit</td><td>{s.company_fit.toLocaleString()} / {s.company_no_fit.toLocaleString()}</td></tr>
              <tr><td>Title fit / no fit</td><td>{s.title_fit.toLocaleString()} / {s.title_no_fit.toLocaleString()}</td></tr>
              <tr><td>Personal email addresses (dropped)</td><td>{s.personal_email.toLocaleString()}</td></tr>
              <tr><td>Domain mismatches (dropped)</td><td>{s.domain_mismatch.toLocaleString()}</td></tr>
              <tr><td><b>Final qualified leads</b></td><td><b>{c.stage === "completed" ? s.qualified.toLocaleString() : "-"}</b></td></tr>
            </tbody></table>
            {c.import_errors?.length > 0 && <p className="muted" style={{ marginTop: 12 }}>{c.import_errors.length} CSV rows had parse warnings and were recorded; processing continued. First: {c.import_errors[0]}</p>}
          </div>
        </>
      )}

      {tab === "prompts" && (
        <>
          {c.stage === "review" && <div className="note">Prompts were generated from the ICP. Edit them if needed, then approve to run company and title fit.</div>}
          <div className="card"><h2>Company-Fit Prompt</h2><textarea value={companyPrompt} onChange={e => { setCompanyPrompt(e.target.value); setDirty(true); }} /></div>
          <div className="card"><h2>Title-Fit Prompt</h2><textarea value={titlePrompt} onChange={e => { setTitlePrompt(e.target.value); setDirty(true); }} /></div>
          <div className="row">
            <button className="btn secondary" disabled={!dirty || running} onClick={() => savePrompts(false)}>Save prompts</button>
            {c.stage === "review" ? (
              <button className="btn" disabled={running} onClick={async () => { if (dirty) await savePrompts(false); run("approve"); setTab("overview"); }}>Approve prompts and run fit checks</button>
            ) : (c.stage === "completed" || ["company", "title", "post"].includes(c.stage)) && (
              <button className="btn" disabled={running} onClick={() => { if (confirm("Re-run company fit, title fit and post-checks with these prompts?")) { savePrompts(true); setTab("overview"); } }}>Save and re-run fit checks</button>
            )}
          </div>
        </>
      )}

      {tab === "files" && (
        <div className="card">
          <h2>Files</h2>
          <p>Leads CSV: <b>{c.csv_filename || "uploaded CSV"}</b> ({c.expected_rows.toLocaleString()} rows)</p>
          <p>ICP PDF: <b>{c.icp_filename}</b></p>
          <h2 style={{ marginTop: 16 }}>Text extracted from the ICP</h2>
          <textarea readOnly value={c.icp_text} style={{ minHeight: 260 }} />
        </div>
      )}

      {tab === "leads" && <LeadsTab id={id} done={c.stage === "completed"} />}
    </>
  );
}

function LeadsTab({ id, done }: { id: string; done: boolean }) {
  const [page, setPage] = useState(1);
  const [cf, setCf] = useState("");
  const [tf, setTf] = useState("");
  const [st, setSt] = useState("");
  const [text, setText] = useState("");
  const [data, setData] = useState<{ leads: Lead[]; total: number; pages: number } | null>(null);
  useEffect(() => {
    const p = new URLSearchParams({ page: String(page) });
    if (cf) p.set("company_fit", cf); if (tf) p.set("title_fit", tf); if (st) p.set("status", st); if (text) p.set("q", text);
    const t = setTimeout(() => fetch(`/api/campaigns/${id}/leads?${p}`, { cache: "no-store" }).then(r => r.json()).then(setData), text ? 300 : 0);
    return () => clearTimeout(t);
  }, [id, page, cf, tf, st, text]);
  return (
    <div className="card">
      <div className="filters">
        <select value={cf} onChange={e => { setCf(e.target.value); setPage(1); }}><option value="">Company Fit: All</option><option value="fit">Fit</option><option value="no_fit">No Fit</option><option value="none">Not scored</option></select>
        <select value={tf} onChange={e => { setTf(e.target.value); setPage(1); }}><option value="">Title Fit: All</option><option value="fit">Fit</option><option value="no_fit">No Fit</option><option value="none">Not scored</option></select>
        <select value={st} onChange={e => { setSt(e.target.value); setPage(1); }}><option value="">Status: All</option><option value="qualified">Qualified</option><option value="dropped">Dropped</option></select>
        <input type="text" placeholder="Search email, name, company" value={text} onChange={e => { setText(e.target.value); setPage(1); }} style={{ minWidth: 220 }} />
        {done && <a className="btn secondary" href={`/api/campaigns/${id}/export`}>Export CSV</a>}
      </div>
      <table>
        <thead><tr><th>Email</th><th>First Name</th><th>Company</th><th>Title</th><th>Company Fit</th><th>Title Fit</th><th>Status</th></tr></thead>
        <tbody>
          {data?.leads.map(l => (
            <tr key={l.id}>
              <td>{l.email || <span className="muted">(blank)</span>}</td>
              <td>{l.clean_first || l.first_name}</td>
              <td>{l.clean_company || l.company_name}</td>
              <td>{l.title}</td>
              <td title={l.company_reason}><Fit v={l.company_fit} /></td>
              <td title={l.title_reason}><Fit v={l.title_fit} /></td>
              <td>{l.status === "active" && l.post_checked ? <span className="pill green">Qualified</span> : l.status === "dropped" ? <span className="pill gray">{REASONS[l.drop_reason] || "Dropped"}</span> : <span className="pill">In progress</span>}</td>
            </tr>
          ))}
          {data && !data.leads.length && <tr><td colSpan={7} className="muted">No leads match these filters.</td></tr>}
        </tbody>
      </table>
      <div className="row between" style={{ marginTop: 12 }}>
        <span className="muted">{data ? `Page ${page} of ${data.pages} (${data.total.toLocaleString()} leads)` : "Loading..."}</span>
        <div className="row">
          <button className="btn secondary" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Prev</button>
          <button className="btn secondary" disabled={!data || page >= data.pages} onClick={() => setPage(p => p + 1)}>Next</button>
        </div>
      </div>
    </div>
  );
}
