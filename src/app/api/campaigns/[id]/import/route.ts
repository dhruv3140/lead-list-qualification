import { NextResponse } from "next/server";
import { q } from "@/lib/db";
import { importRows } from "@/lib/pipeline";

export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

/** Receives CSV rows in chunks of a few hundred. Chunks are idempotent (same row index is ignored), so retries are safe. */
export async function POST(request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const { offset, rows, errors } = await request.json() as { offset: number; rows: Record<string, unknown>[]; errors?: string[] };
    if (!Array.isArray(rows) || rows.length > 1000) return NextResponse.json({ error: "Send 1-1000 rows per request." }, { status: 400 });
    if (rows.length) await importRows(id, Number(offset) || 0, rows);
    if (errors?.length) {
      await q(`UPDATE campaigns SET import_errors = (import_errors || $2::jsonb) WHERE id=$1::uuid`, [id, JSON.stringify(errors.slice(0, 200))]);
    }
    return NextResponse.json({ ok: true, imported: rows.length });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Import failed." }, { status: 500 });
  }
}
