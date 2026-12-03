import { NextResponse } from "next/server";
import { q } from "@/lib/db";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rows = await q(
      `SELECT c.id, c.name, c.stage, c.created_at, c.last_error,
        (SELECT count(*)::int FROM leads l WHERE l.campaign_id = c.id) AS leads,
        (SELECT count(*)::int FROM leads l WHERE l.campaign_id = c.id AND l.status='active' AND l.post_checked) AS qualified
       FROM campaigns c ORDER BY c.created_at DESC LIMIT 200`);
    return NextResponse.json({ campaigns: rows });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load campaigns." }, { status: 500 });
  }
}

async function readIcpPdf(file: File) {
  const buffer = Buffer.from(await file.arrayBuffer());
  // Import the parser file directly: the package index runs a debug routine when loaded under some bundlers.
  const mod: any = await import("pdf-parse/lib/pdf-parse.js");
  const parse = mod.default ?? mod;
  const data = await parse(buffer);
  return String(data.text || "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const name = String(form.get("name") || "").trim();
    const icp = form.get("icp");
    const expectedRows = Number(form.get("expectedRows") || 0);
    const csvFilename = String(form.get("csvFilename") || "");
    if (!name) return NextResponse.json({ error: "Campaign name is required." }, { status: 400 });
    if (!(icp instanceof File) || icp.size === 0) return NextResponse.json({ error: "Upload the ICP PDF." }, { status: 400 });
    if (icp.size > 4_000_000) return NextResponse.json({ error: "ICP PDF is too large (4 MB max)." }, { status: 400 });
    const text = await readIcpPdf(icp);
    if (text.length < 20) return NextResponse.json({ error: "No selectable text found in that PDF. Scanned PDFs are not supported." }, { status: 400 });
    const rows = await q(
      `INSERT INTO campaigns (name, icp_text, icp_filename, csv_filename, expected_rows) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [name, text.slice(0, 40000), icp.name, csvFilename, expectedRows]);
    return NextResponse.json({ id: rows[0].id });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create campaign." }, { status: 500 });
  }
}
