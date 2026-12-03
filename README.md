# Lead List Qualification

A Next.js + TypeScript web app that qualifies a leads CSV against an Ideal Customer Profile (ICP) PDF. It cleans the list, generates editable AI prompts from the ICP, runs company fit and title fit, applies data checks, stores the final list in PostgreSQL (Neon) and exports it as CSV.

Stack: TypeScript, Next.js 15 (React 19, App Router), Node.js route handlers, PostgreSQL on Neon, any OpenAI-compatible chat model API.

## Pipeline

1. **Create a campaign**: name, leads CSV, ICP PDF. The PDF text is extracted on the server. The CSV is parsed in the browser and uploaded in chunks of 500 rows.
2. **Preprocessing**: remove blank emails, malformed emails and duplicate emails (first occurrence wins). Rows that fail to parse are recorded as import warnings and processing continues.
3. **Prompt generation**: a company-fit prompt and a title-fit prompt are generated from the ICP. Both are editable in the **Prompts** tab. The run pauses here until you approve the prompts.
4. **Company fit**: the model returns `fit` or `no_fit` for each company (industry, headcount, location, description against the ICP). Only fit companies move forward.
5. **Title fit**: the model classifies job titles as `fit` or `no_fit` with the title prompt. Only fit leads move forward.
6. **Post-fit checks**: drop personal mailbox providers (gmail.com, yahoo.com, ...), unless the company domain is the provider itself. Drop email domains that do not belong to the company (different TLDs are allowed, so `pat@acme.io` matches `acme.com`). Clean names (strip Dr/Prof/Mr/Mrs/Ms/Miss/Sir and emoji, keep the first word when something was stripped) and company names (strip Ltd, Pte Ltd, Inc, LLC, LLP, taglines, parentheticals).
7. **Final list**: leads that pass everything are saved as qualified. View them with the prompts in the app, filter and search, and **Export CSV**.

The Overview tab shows the stepper, progress bar and the full breakdown: imported, blank, malformed, duplicate, remaining after preprocessing, company fit/no fit, title fit/no fit, personal email, domain mismatch, final qualified.

## Architecture

```
Browser (React)                    Next.js route handlers (Node)                 Neon PostgreSQL
 parse CSV (PapaParse, streaming)   POST /api/campaigns          (PDF -> text)    campaigns (stage, prompts, errors)
 upload 500-row chunks  ----------> POST /api/campaigns/:id/import (bulk insert)  leads (one row per lead + results)
 loop: POST .../step    ----------> POST /api/campaigns/:id/step   (one bounded    indexes on (campaign, status/ckey/tkey)
 poll summary                        unit of work, then returns)  --------------> 
 Leads tab, Export      ----------> GET .../leads, GET .../export (streamed CSV)  <-- OpenAI-compatible LLM API
```

- **State lives in the database.** `campaigns.stage` records where the pipeline is (`importing, preprocess, prompts, review, company, title, post, completed`). Each lead row stores its own status, drop reason and fit decisions.
- **The browser drives the loop.** It calls `/step` repeatedly. Each call does under 30 seconds of work and returns, so no request runs longer than a serverless function allows.
- **Stop and resume, crash recovery.** Pause stops the loop after the current batch. Closing the tab or a failed call does the same. Press Resume and the next `/step` call selects only leads with no decision yet, so it continues from the last finished batch. Import chunks are idempotent (`UNIQUE(campaign_id, row_idx)` with `ON CONFLICT DO NOTHING`).
- **Editing prompts later**: "Save and re-run fit checks" clears the fit decisions and re-runs company fit, title fit and the post-checks. Preprocessing drops are kept.

## How it handles large datasets

- The CSV is parsed as a stream in the browser and sent in 500-row chunks (well under the 4.5 MB serverless body limit). Inserts are one `INSERT ... SELECT FROM jsonb_to_recordset(...)` per chunk.
- Preprocessing (blank, duplicate) is set-based SQL with a window function, not row-by-row code.
- **Company fit runs on unique companies and title fit on unique titles.** A 30,000-row list usually has a few thousand companies and a few hundred distinct titles, so the number of model calls drops by 5 to 50 times. The decision is written back to every lead of that company with one `UPDATE ... FROM jsonb_to_recordset`.
- Model calls are batched (10 companies or 40 titles per call), run 4 in parallel, retry with backoff on 429/5xx, and return only a short reason.
- Post-checks run in pages of 2,000 rows with bulk updates.
- Rows are never held in memory server-side, the Leads tab is paginated (50 per page, server-side filters), and the export streams the final list in pages of 2,000 rows.

## Run locally

Requires Node.js 20+, a free Neon database and an API key for a chat model.

```bash
npm install
cp .env.example .env.local      # then fill in the values
npm run dev                     # http://localhost:3000
```

Environment variables (see `.env.example`):

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | Neon connection string (`postgresql://...?sslmode=require`) |
| `LLM_API_KEY` | API key for the chat model |
| `LLM_BASE_URL` | OpenAI-compatible base URL (OpenAI, Gemini, Groq, OpenRouter) |
| `LLM_MODEL` | model name, for example `gpt-4o-mini` or `gemini-2.0-flash` |

The tables are created automatically on the first request (`database/schema.sql` has the same SQL if you prefer to run it by hand).

Run the unit tests for the cleaning and domain rules with `npm test` (Node 22.6+).

## Deploy to Vercel

1. Push this repository to GitHub and import it in Vercel.
2. Add `DATABASE_URL`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` as environment variables.
3. Deploy. Route handlers use `maxDuration = 60`.

## Notes and limits

- Domain matching compares the brand label of the email domain with the company website domain. It also accepts a shared prefix of 5+ characters (`certifiedpower.com` vs `certifiedpowersolutions.com`). Link pages such as `linktr.ee/brand` use the brand in the path. When a lead has no company website there is nothing to compare, so it is not dropped for a mismatch.
- Scanned (image-only) ICP PDFs are not supported. There is no authentication; add it before using real customer data.
- AI decisions are only as good as the model and the prompts. Edit the prompts and re-run to tune them.
