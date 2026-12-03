"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { statusOf } from "@/lib/ui";

type Campaign = { id: string; name: string; stage: string; created_at: string; leads: number; qualified: number; last_error: string };

export default function Dashboard() {
  const [items, setItems] = useState<Campaign[] | null>(null);
  const [error, setError] = useState("");

  async function load() {
    const res = await fetch("/api/campaigns", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) setError(data.error || "Could not load campaigns."); else setItems(data.campaigns);
  }
  useEffect(() => { load(); }, []);

  async function remove(id: string) {
    if (!confirm("Delete this campaign and all of its leads?")) return;
    await fetch(`/api/campaigns/${id}`, { method: "DELETE" });
    load();
  }

  return (
    <>
      <div className="row between" style={{ marginBottom: 16 }}>
        <h1>Campaigns</h1>
        <Link className="btn" href="/new">+ Create Campaign</Link>
      </div>
      {error && <div className="err">{error}</div>}
      <div className="card">
        {items === null && !error && <p className="muted">Loading...</p>}
        {items?.length === 0 && <p className="muted">No campaigns yet. Create one to upload a leads CSV and an ICP PDF.</p>}
        {!!items?.length && (
          <table>
            <thead><tr><th>Campaign Name</th><th>Leads</th><th>Qualified</th><th>Status</th><th>Created</th><th /></tr></thead>
            <tbody>
              {items.map(c => {
                const s = statusOf(c.stage);
                return (
                  <tr key={c.id}>
                    <td><Link href={`/campaigns/${c.id}`}><b>{c.name}</b></Link></td>
                    <td>{c.leads.toLocaleString()}</td>
                    <td>{c.stage === "completed" ? c.qualified.toLocaleString() : "-"}</td>
                    <td><span className={`pill ${s.cls}`}>{s.label}</span></td>
                    <td>{new Date(c.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</td>
                    <td><button className="btn secondary" onClick={() => remove(c.id)}>Delete</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
