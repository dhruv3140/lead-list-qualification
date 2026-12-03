// End-to-end check against a running server: node scripts/e2e.mjs <csv> <icp.pdf> [baseUrl]
import fs from "node:fs";
import Papa from "papaparse";
const [csvPath, pdfPath, base = "http://localhost:3000"] = process.argv.slice(2);
const parsed = Papa.parse(fs.readFileSync(csvPath, "utf8").replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: "greedy" });
const rows = parsed.data;
const form = new FormData();
form.set("name", "E2E " + new Date().toISOString());
form.set("icp", new Blob([fs.readFileSync(pdfPath)], { type: "application/pdf" }), "icp.pdf");
form.set("expectedRows", String(rows.length)); form.set("csvFilename", csvPath.split("/").pop());
let res = await fetch(base + "/api/campaigns", { method: "POST", body: form });
const { id, error } = await res.json(); if (!id) throw new Error(error);
console.log("campaign", id, "rows", rows.length);
for (let i = 0; i < rows.length; i += 500) {
  res = await fetch(`${base}/api/campaigns/${id}/import`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ offset: i, rows: rows.slice(i, i + 500), errors: [] }) });
  if (!res.ok) throw new Error(await res.text());
}
const t0 = Date.now();
let body = {};
let fails = 0;
for (let n = 0; n < 400; n++) {
  res = await fetch(`${base}/api/campaigns/${id}/step`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json(); if (!res.ok) { if (++fails > 8) throw new Error(JSON.stringify(d)); console.log('retry after error:', d.error); await new Promise(r => setTimeout(r, 4000)); continue; }
  console.log(((Date.now() - t0) / 1000).toFixed(1) + "s", d.stage, d.processed ?? "", d.message ?? "");
  if (d.stage === "review") { body = { action: "approve" }; continue; }
  body = {};
  if (d.stage === "completed") { console.log(JSON.stringify(d.summary)); break; }
}
const csv = await (await fetch(`${base}/api/campaigns/${id}/export`)).text();
fs.writeFileSync("/tmp/r/export.csv", csv);
console.log("export lines", csv.trim().split("\n").length - 1, "campaign", id);
