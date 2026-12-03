// Minimal OpenAI-compatible chat client (OpenAI, Gemini, Groq, OpenRouter all work).

export function llmConfigured() {
  return Boolean(process.env.LLM_API_KEY || process.env.OPENAI_API_KEY);
}

let deadline = Infinity;
/** The pipeline sets a deadline per step so retries never push a request past the serverless time limit. */
export function setDeadline(ms: number) { deadline = ms; }

function sleep(ms: number) { return new Promise(resolve => setTimeout(resolve, ms)); }

export async function chatJSON(system: string, user: string): Promise<any> {
  const key = process.env.LLM_API_KEY || process.env.OPENAI_API_KEY;
  if (!key) throw new Error("LLM_API_KEY is missing. Add an AI API key to run qualification.");
  const base = (process.env.LLM_BASE_URL || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = process.env.LLM_MODEL || process.env.OPENAI_MODEL || "gpt-4o-mini";
  let lastError = "";
  for (let attempt = 0; attempt < 7; attempt++) {
    if (Date.now() > deadline - 4000) throw new Error(`LLM busy or rate limited (${lastError || "time budget reached"}). Progress is saved; resume to continue.`);
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model, temperature: 0, response_format: { type: "json_object" },
          messages: [{ role: "system", content: system }, { role: "user", content: user }]
        }),
        signal: AbortSignal.timeout(Math.max(3000, Math.min(45000, deadline - Date.now() - 2000)))
      });
      if (res.status === 429 || res.status >= 500) {
        lastError = `LLM HTTP ${res.status}`;
        const retryAfter = Number(res.headers.get("retry-after")) || 0;
        await sleep(Math.min(15000, Math.max(retryAfter * 1000, 2000 * 2 ** Math.min(attempt, 3))) + Math.random() * 800);
        continue;
      }
      if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const data = await res.json();
      const text: string = data.choices?.[0]?.message?.content ?? "";
      const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
      return JSON.parse(cleaned);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (/HTTP 4\d\d/.test(lastError) && !/HTTP 429/.test(lastError)) throw new Error(lastError);
      await sleep(1000 * (attempt + 1));
    }
  }
  throw new Error(`LLM request failed: ${lastError}`);
}

export type Fit = { fit: "fit" | "no_fit"; reason: string };

/** Classify items with a prompt. Returns a map from item id to the decision. Missing ids are left out. */
export async function classify(prompt: string, items: Array<{ id: string } & Record<string, unknown>>): Promise<Map<string, Fit>> {
  const system = `${prompt}\n\nReturn JSON only in this shape: {"results":[{"id":"<id from input>","fit":"fit"|"no_fit","reason":"max 15 words"}]}. Include every input id exactly once. Be strict: answer fit only when every criterion in the instructions is met by the data given (headcount range must lie inside the allowed ranges, location must be in the target regions, role must be an allowed or clearly equivalent title). Missing data that you cannot verify means no_fit. The reason must agree with the decision. Never invent facts that are not in the input.`;
  const data = await chatJSON(system, JSON.stringify({ items }));
  const out = new Map<string, Fit>();
  const list: any[] = Array.isArray(data?.results) ? data.results : Array.isArray(data) ? data : [];
  for (const r of list) {
    const id = String(r?.id ?? "");
    const fit = String(r?.fit ?? "").toLowerCase().replace(/[\s-]/g, "_");
    if (!id || (fit !== "fit" && fit !== "no_fit")) continue;
    out.set(id, { fit, reason: String(r?.reason ?? "").slice(0, 300) });
  }
  return out;
}

export function templatePrompts(icp: string) {
  const text = icp.replace(/\s+/g, " ").slice(0, 6000);
  return {
    company: `You decide whether a COMPANY fits the Ideal Customer Profile (ICP) below.\nFit only when the company's industry/segment, headcount range and location match one of the ICP segments, using the company description, industry, employee count and location given. Headcount outside the ICP ranges is no_fit. A company that matches a disqualifying signal is no_fit. If key facts are missing and nothing supports a match, answer no_fit.\n\nICP:\n${text}`,
    title: `You decide whether a person's JOB TITLE matches the decision makers in the ICP below.\nFit when the title is a primary or secondary buyer title or a clear equivalent (for example "Chief Marketing Officer" and "CMO", "Head of Sales" for "Director of Sales"). Different functions (engineering, HR, finance, support) and junior or unrelated roles are no_fit.\n\nICP:\n${text}`
  };
}

export async function generatePrompts(icp: string) {
  const fallback = templatePrompts(icp);
  if (!llmConfigured()) return { ...fallback, source: "template" };
  try {
    const data = await chatJSON(
      "You write classification prompts for a B2B lead qualification pipeline. From the ICP document, write two prompts. company_prompt: instructions for judging whether a company fits the ICP (segments, industries, headcount ranges, target locations, positive, negative and disqualifying signals; list the concrete criteria). title_prompt: instructions for judging whether a job title matches the target decision makers (primary and secondary buyer titles, acceptable equivalents and seniority, what to reject). Each prompt must tell the model to answer fit or no_fit per item. Return JSON only: {\"company_prompt\":\"...\",\"title_prompt\":\"...\"}.",
      `ICP DOCUMENT:\n${icp.slice(0, 14000)}`
    );
    const company = String(data?.company_prompt || "").trim();
    const title = String(data?.title_prompt || "").trim();
    if (company.length > 80 && title.length > 80) return { company, title, source: "ai" };
  } catch { /* fall back to the template below */ }
  return { ...fallback, source: "template" };
}
