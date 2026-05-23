"use client";

import { APPLICATIONS } from "@/lib/data";
import { Topbar } from "./Topbar";
import { Logo } from "./Logo";

export function AppliedPage() {
  return (
    <>
      <Topbar
        crumbs={["Workspace", "Applied"]}
        actions={<button className="tb-btn primary">Log application</button>}
      />
      <div className="page" data-screen-label="05 Applied">
        <div className="page-head">
          <div>
            <h1 className="page-title">Applied</h1>
            <p className="page-sub">
              <span className="mono" style={{color:"var(--text)"}}>{APPLICATIONS.length}</span> active applications · last updated 2h ago
            </p>
          </div>
        </div>
        <div className="applied-list">
          {APPLICATIONS.map(a => (
            <div className="applied-row" key={a.id}>
              <Logo co={a.co} domain={a.domain} init={a.coInit} className="job-logo" />
              <div className="job-main">
                <div className="job-title">{a.role}</div>
                <div className="job-meta">
                  <span className="co">{a.co}</span>
                  <span className="dot">·</span>
                  <span>{a.note}</span>
                </div>
              </div>
              <span className={"stage " + a.stage}>{a.stageLabel}</span>
              <div className="applied-date mono">{a.date}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
