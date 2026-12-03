import { NextResponse } from "next/server";
import { q } from "@/lib/db";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const u = new URL(request.url);
    const page = Math.max(1, Number(u.searchParams.get("page") || 1));
    const size = 50;
    const where = ["campaign_id=$1::uuid"];
    const args: unknown[] = [id];
    const cf = u.searchParams.get("company_fit");
    const tf = u.searchParams.get("title_fit");
    const st = u.searchParams.get("status");
    const search = (u.searchParams.get("q") || "").trim();
    if (cf === "fit" || cf === "no_fit") { args.push(cf); where.push(`company_fit=$${args.length}`); }
    if (cf === "none") where.push(`company_fit IS NULL`);
    if (tf === "fit" || tf === "no_fit") { args.push(tf); where.push(`title_fit=$${args.length}`); }
    if (tf === "none") where.push(`title_fit IS NULL`);
    if (st === "qualified") where.push(`status='active' AND post_checked`);
    if (st === "dropped") where.push(`status='dropped'`);
    if (search) { args.push(`%${search.toLowerCase()}%`); where.push(`(lower(email) LIKE $${args.length} OR lower(company_name) LIKE $${args.length} OR lower(full_name) LIKE $${args.length})`); }
    const w = where.join(" AND ");
    const [{ n }] = await q(`SELECT count(*)::int AS n FROM leads WHERE ${w}`, args);
    const rows = await q(
      `SELECT id, email, first_name, last_name, title, company_name, clean_first, clean_last, clean_company, company_fit, title_fit,
         company_reason, title_reason, status, post_checked, drop_reason
       FROM leads WHERE ${w} ORDER BY row_idx LIMIT ${size} OFFSET ${(page - 1) * size}`, args);
    return NextResponse.json({ leads: rows, total: n, page, pages: Math.max(1, Math.ceil(n / size)) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load leads." }, { status: 500 });
  }
}
