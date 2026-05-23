"use client";

import { ARCHIVED } from "@/lib/data";
import { Topbar } from "./Topbar";
import { Logo } from "./Logo";

export function ArchivedPage() {
  return (
    <>
      <Topbar
        crumbs={["Workspace", "Archived"]}
        actions={<button className="tb-btn">Clear archive</button>}
      />
      <div className="page" data-screen-label="06 Archived">
        <div className="page-head">
          <div>
            <h1 className="page-title">Archived</h1>
            <p className="page-sub">
              <span className="mono" style={{color:"var(--text)"}}>{ARCHIVED.length}</span> roles you've dismissed — kept for match signal
            </p>
          </div>
        </div>
        <div className="job-list">
          {ARCHIVED.map(a => (
            <div className="job archived" key={a.id}>
              <Logo co={a.co} domain={a.domain} init={a.coInit} className="job-logo" />
              <div className="job-main">
                <div className="job-title">{a.role}</div>
                <div className="job-meta">
                  <span className="co">{a.co}</span>
                  <span className="dot">·</span>
                  <span className="reason">{a.reason}</span>
                </div>
              </div>
              <button className="tb-btn">Restore</button>
              <div className="match lo">
                <div className="match-bar"><span style={{width: a.match + "%"}} /></div>
                <div className="match-pct">{a.match}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
