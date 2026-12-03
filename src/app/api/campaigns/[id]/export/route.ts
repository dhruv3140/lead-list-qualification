import { q } from "@/lib/db";

export const maxDuration = 60;
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

const esc = (v: unknown) => {
  let s = String(v ?? "");
  if (/^[=+\-@]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Streams the final qualified list in pages of 2,000 rows, so memory stays flat for large exports. */
export async function GET(_: Request, { params }: Ctx) {
  const { id } = await params;
  const [c] = await q(`SELECT name FROM campaigns WHERE id=$1::uuid`, [id]);
  if (!c) return new Response("Campaign not found", { status: 404 });
  const header = ["email", "first_name", "last_name", "full_name", "title", "company", "company_domain", "employees", "industry", "country", "company_fit_reason", "title_fit_reason", "linkedin"];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        controller.enqueue(encoder.encode("\uFEFF" + header.join(",") + "\n"));
        let last = 0;
        for (;;) {
          const rows = await q(
            `SELECT id, email, clean_first, clean_last, clean_full, title, clean_company, company_domain, employees, industry, country,
               company_reason, title_reason, extra->>'linkedin' AS linkedin
             FROM leads WHERE campaign_id=$1::uuid AND status='active' AND post_checked AND id > $2 ORDER BY id LIMIT 2000`, [id, last]);
          if (!rows.length) break;
          last = rows[rows.length - 1].id;
          controller.enqueue(encoder.encode(rows.map(r => [r.email, r.clean_first, r.clean_last, r.clean_full, r.title, r.clean_company, r.company_domain, r.employees, r.industry, r.country, r.company_reason, r.title_reason, r.linkedin].map(esc).join(",")).join("\n") + "\n"));
        }
        controller.close();
      } catch (error) { controller.error(error); }
    }
  });
  const file = c.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() + "-qualified-leads.csv";
  return new Response(stream, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${file}"` } });
}
