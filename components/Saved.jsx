"use client";

import { JOBS } from "@/lib/data";
import { Topbar } from "./Topbar";
import { JobRow } from "./Jobs";

export function SavedPage() {
  const saved = JOBS.filter(j => j.saved);
  return (
    <>
      <Topbar
        crumbs={["Workspace", "Saved"]}
        actions={<>
          <button className="tb-btn">Export</button>
          <button className="tb-btn primary">Apply to all</button>
        </>}
      />
      <div className="page" data-screen-label="04 Saved">
        <div className="page-head">
          <div>
            <h1 className="page-title">Saved</h1>
            <p className="page-sub">
              <span className="mono" style={{color:"var(--text)"}}>{saved.length}</span> roles bookmarked for later review
            </p>
          </div>
        </div>
        {saved.length > 0 ? (
          <div className="job-list">
            {saved.map(j => <JobRow key={j.id} job={j} />)}
          </div>
        ) : (
          <div className="empty-state mono">// nothing saved yet</div>
        )}
      </div>
    </>
  );
}
