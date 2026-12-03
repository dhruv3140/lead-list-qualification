"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Papa from "papaparse";

function DropZone({ label, accept, hint, file, onFile }: { label: string; accept: string; hint: string; file: File | null; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <>
      <label>{label}</label>
      <div className={`drop ${over ? "on" : ""}`} onClick={() => input.current?.click()}
        onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }}>
        {file ? <b>{file.name} ({Math.round(file.size / 1024).toLocaleString()} KB)</b> : <>Drag and drop here, or <b>choose file</b><br />{hint}</>}
        <input ref={input} type="file" accept={accept} hidden onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); }} />
      </div>
    </>
  );
}

const CHUNK = 500;

export default function NewCampaign() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [csv, setCsv] = useState<File | null>(null);
  const [pdf, setPdf] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  function parseCsv(file: File) {
    return new Promise<{ rows: Record<string, unknown>[]; errors: string[] }>((resolve, reject) => {
      const rows: Record<string, unknown>[] = [];
      const errors: string[] = [];
      Papa.parse<Record<string, unknown>>(file, {
        header: true, skipEmptyLines: "greedy", worker: false,
        transformHeader: h => h.replace(/^\uFEFF/, "").trim(),
        step: result => {
          if (result.errors.length) for (const e of result.errors) errors.push(`Row ${((e.row ?? 0) + 2)}: ${e.message}`);
          rows.push(result.data);
        },
        complete: () => resolve({ rows, errors }),
        error: err => reject(err)
      });
    });
  }

  async function create() {
    setError("");
    if (!name.trim() || !csv || !pdf) { setError("Enter a name and choose both files."); return; }
    setBusy(true);
    try {
      setStatus("Reading CSV...");
      const { rows, errors } = await parseCsv(csv);
      if (!rows.length) throw new Error("No lead rows found in that CSV.");
      setStatus("Reading ICP PDF and creating campaign...");
      const form = new FormData();
      form.set("name", name.trim()); form.set("icp", pdf);
      form.set("expectedRows", String(rows.length)); form.set("csvFilename", csv.name);
      const created = await fetch("/api/campaigns", { method: "POST", body: form });
      const info = await created.json();
      if (!created.ok) throw new Error(info.error || "Could not create the campaign.");
      for (let i = 0; i < rows.length; i += CHUNK) {
        setStatus(`Uploading rows ${Math.min(i + CHUNK, rows.length).toLocaleString()} of ${rows.length.toLocaleString()}...`);
        let attempt = 0;
        for (;;) {
          const res = await fetch(`/api/campaigns/${info.id}/import`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ offset: i, rows: rows.slice(i, i + CHUNK), errors: i === 0 ? errors : [] })
          });
          if (res.ok) break;
          if (++attempt >= 3) throw new Error((await res.json().catch(() => ({}))).error || "Upload failed.");
        }
      }
      router.push(`/campaigns/${info.id}?autorun=1`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setBusy(false); setStatus("");
    }
  }

  return (
    <>
      <h1>Create Campaign</h1>
      <div className="card" style={{ maxWidth: 640, marginTop: 16 }}>
        <label style={{ marginTop: 0 }}>Campaign Name</label>
        <input type="text" placeholder="e.g. Honeybadger - Tech Companies" value={name} onChange={e => setName(e.target.value)} />
        <DropZone label="Upload Leads CSV" accept=".csv,text/csv" hint="CSV with a header row (thousands of rows are fine)" file={csv} onFile={setCsv} />
        <DropZone label="Upload ICP (PDF)" accept=".pdf,application/pdf" hint="ICP / targeting definition (text-based PDF)" file={pdf} onFile={setPdf} />
        {error && <div className="err">{error}</div>}
        {status && <p className="muted">{status}</p>}
        <div className="row" style={{ justifyContent: "flex-end", marginTop: 18 }}>
          <button className="btn secondary" disabled={busy} onClick={() => router.push("/")}>Cancel</button>
          <button className="btn" disabled={busy} onClick={create}>{busy ? "Working..." : "Create Campaign"}</button>
        </div>
      </div>
    </>
  );
}
