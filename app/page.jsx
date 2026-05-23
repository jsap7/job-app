"use client";

import { useState } from "react";
import { Sidebar } from "@/components/Sidebar";
import { JobsPage } from "@/components/Jobs";
import { ProfilePage } from "@/components/Profile";
import { Topbar } from "@/components/Topbar";

function EmptyPage({ title, msg }) {
  return (
    <>
      <Topbar
        crumbs={["Workspace", title]}
        actions={<button className="tb-btn primary">New</button>}
      />
      <div className="page">
        <h1 className="page-title">{title}</h1>
        <p className="page-sub" style={{marginTop:12, maxWidth: 460}}>{msg}</p>
        <div style={{
          marginTop: 32, padding: "60px 24px", textAlign:"center",
          border: "1px dashed var(--border-strong)", borderRadius: 10,
          color: "var(--text-dim)", fontFamily: "var(--font-geist-mono), monospace", fontSize: 12
        }}>
          // placeholder — not in scope for this exploration
        </div>
      </div>
    </>
  );
}

export default function App() {
  const [page, setPage] = useState("jobs");

  let body;
  if (page === "jobs") body = <JobsPage />;
  else if (page === "profile") body = <ProfilePage />;
  else if (page === "companies") body = <EmptyPage title="Companies" msg="Browse 20 companies hiring people like you — filtered by stack, stage, and team size." />;
  else if (page === "saved") body = <EmptyPage title="Saved" msg="Jobs you've bookmarked for later review." />;
  else if (page === "applied") body = <EmptyPage title="Applied" msg="Track applications, intros, and recruiter conversations." />;
  else if (page === "archived") body = <EmptyPage title="Archived" msg="Roles you've dismissed — kept for ML signal." />;

  return (
    <div className="app">
      <Sidebar page={page} setPage={setPage} />
      <main className="main">{body}</main>
    </div>
  );
}
