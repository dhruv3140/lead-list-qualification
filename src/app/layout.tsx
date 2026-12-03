import "./globals.css";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata = { title: "Lead List Qualification", description: "Qualify leads against an ICP" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <aside className="side">
            <div className="brand">roister</div>
            <Link className="nav" href="/">Campaigns</Link>
          </aside>
          <main className="main">{children}</main>
        </div>
      </body>
    </html>
  );
}
