import { NextResponse } from "next/server";
import { q } from "@/lib/db";
import { rerun, summary } from "@/lib/pipeline";

export const maxDuration = 60;
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const [c] = await q(
      `SELECT id, name, stage, icp_text, icp_filename, csv_filename, company_prompt, title_prompt, expected_rows, import_errors, last_error, created_at, updated_at
       FROM campaigns WHERE id=$1::uuid`, [id]);
    if (!c) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    return NextResponse.json({ campaign: c, summary: await summary(id) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load campaign." }, { status: 500 });
  }
}

/** Edit the generated prompts. With rerun=true the fit stages start again with the new prompts. */
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const body = await request.json();
    const company = typeof body.company_prompt === "string" ? body.company_prompt.trim() : null;
    const title = typeof body.title_prompt === "string" ? body.title_prompt.trim() : null;
    await q(`UPDATE campaigns SET company_prompt=COALESCE($2, company_prompt), title_prompt=COALESCE($3, title_prompt), updated_at=NOW() WHERE id=$1::uuid`, [id, company, title]);
    if (body.rerun) await rerun(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save." }, { status: 500 });
  }
}

export async function DELETE(_: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    await q(`DELETE FROM campaigns WHERE id=$1::uuid`, [id]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not delete." }, { status: 500 });
  }
}
