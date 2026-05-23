"use client";

import { COMPANIES } from "@/lib/data";
import { Topbar } from "./Topbar";
import { Logo } from "./Logo";

function CoCard({ c }) {
  return (
    <div className="co-card">
      <div className="co-top">
        <Logo co={c.name} domain={c.domain} init={c.init} className="co-logo" />
        <div className="co-id">
          <div className="co-name">{c.name}</div>
          <div className="co-meta mono">{c.hq}</div>
        </div>
        <div className="co-roles">
          <div className="n mono">{c.openRoles}</div>
          <div className="l">open roles</div>
        </div>
      </div>
      <div className="co-tags">
        {c.tags.map(t => <span className="tag" key={t}>{t}</span>)}
      </div>
      <div className="co-foot mono">
        <span>{c.stage}</span>
        <span className="dot">·</span>
        <span>{c.size} employees</span>
      </div>
    </div>
  );
}

export function CompaniesPage() {
  const totalRoles = COMPANIES.reduce((s, c) => s + c.openRoles, 0);
  return (
    <>
      <Topbar
        crumbs={["Workspace", "Companies"]}
        actions={<>
          <button className="tb-btn">Filters</button>
          <button className="tb-btn primary">Follow companies</button>
        </>}
      />
      <div className="page" data-screen-label="03 Companies">
        <div className="page-head">
          <div>
            <h1 className="page-title">Companies</h1>
            <p className="page-sub">
              <span className="mono" style={{color:"var(--text)"}}>{COMPANIES.length}</span> companies ·
              <span className="mono" style={{color:"var(--text)"}}> {totalRoles}</span> open roles matched to your profile
            </p>
          </div>
        </div>
        <div className="co-grid">
          {COMPANIES.map(c => <CoCard key={c.name} c={c} />)}
        </div>
      </div>
    </>
  );
}
