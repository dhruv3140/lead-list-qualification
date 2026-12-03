import { neon } from "@neondatabase/serverless";

let client: ReturnType<typeof neon> | null = null;
let ready: Promise<void> | null = null;

export function getSql() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is missing. Add your Neon connection string.");
  if (!client) client = neon(url);
  return client;
}

export type Row = Record<string, any>;

/** Run one parameterised query. Creates the tables on first use. */
export async function q(text: string, params: unknown[] = []): Promise<Row[]> {
  await ensureSchema();
  return (await getSql().query(text, params)) as Row[];
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS campaigns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    icp_text TEXT NOT NULL DEFAULT '',
    icp_filename TEXT NOT NULL DEFAULT '',
    csv_filename TEXT NOT NULL DEFAULT '',
    company_prompt TEXT,
    title_prompt TEXT,
    stage TEXT NOT NULL DEFAULT 'importing',
    expected_rows INTEGER NOT NULL DEFAULT 0,
    import_errors JSONB NOT NULL DEFAULT '[]'::jsonb,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS leads (
    id BIGSERIAL PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    row_idx INTEGER NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '',
    full_name TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    company_name TEXT NOT NULL DEFAULT '',
    website TEXT NOT NULL DEFAULT '',
    company_domain TEXT NOT NULL DEFAULT '',
    employees TEXT NOT NULL DEFAULT '',
    industry TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    extra JSONB NOT NULL DEFAULT '{}'::jsonb,
    ckey TEXT NOT NULL DEFAULT '',
    tkey TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    drop_reason TEXT NOT NULL DEFAULT '',
    company_fit TEXT,
    company_reason TEXT NOT NULL DEFAULT '',
    title_fit TEXT,
    title_reason TEXT NOT NULL DEFAULT '',
    post_checked BOOLEAN NOT NULL DEFAULT FALSE,
    clean_first TEXT NOT NULL DEFAULT '',
    clean_last TEXT NOT NULL DEFAULT '',
    clean_full TEXT NOT NULL DEFAULT '',
    clean_company TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS leads_campaign_row_idx ON leads(campaign_id, row_idx)`,
  `CREATE INDEX IF NOT EXISTS leads_campaign_status_idx ON leads(campaign_id, status)`,
  `CREATE INDEX IF NOT EXISTS leads_campaign_ckey_idx ON leads(campaign_id, ckey)`,
  `CREATE INDEX IF NOT EXISTS leads_campaign_tkey_idx ON leads(campaign_id, tkey)`
];

export function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      const sql = getSql();
      await sql.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`).catch(() => undefined);
      for (const stmt of SCHEMA) await sql.query(stmt);
    })().catch(error => { ready = null; throw error; });
  }
  return ready;
}
