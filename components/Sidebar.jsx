"use client";

import Link from "next/link";
import { AppLogo } from "@/components/AppLogo";
import { JOBS, COMPANIES, APPLICATIONS, ARCHIVED } from "@/lib/data";
import { initials } from "@/lib/profile-shape";

// ---------- small inline icons (16px, stroked) ----------
const Icon = ({ d, fill }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    {fill ? <path d={d} fill="currentColor" stroke="none" /> : <path d={d} />}
  </svg>
);
const IconJobs = () => <Icon d="M2.5 5.5h11v8h-11v-8zM5.5 5.5V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.5M2.5 9h11" />;
const IconCo = () => <Icon d="M3 13.5V4a1 1 0 0 1 1-1h5.5a1 1 0 0 1 1 1v9.5M10.5 6.5H12a1 1 0 0 1 1 1v6M5.5 6h2M5.5 8.5h2M5.5 11h2" />;
const IconProfile = () => <Icon d="M8 8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 13.5c.5-2 2.5-3 5-3s4.5 1 5 3" />;
const IconSaved = () => <Icon d="M4 3h8v10l-4-2.5L4 13V3z" />;
const IconApplied = () => <Icon d="M2.5 8l3 3 8-8" />;
const IconArchive = () => <Icon d="M2 4h12v3H2V4zM3 7v6h10V7M6.5 9.5h3" />;
const IconSearch = () => <Icon d="M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM10.5 10.5l3 3" />;
const IconImport = () => <Icon d="M8 2.5v7M5 6.5L8 9.5l3-3M3 11.5v1a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-1" />;
const IconTarget = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="8" r="3.5" />
    <line x1="8" y1="1" x2="8" y2="4.5" />
    <line x1="8" y1="11.5" x2="8" y2="15" />
    <line x1="1" y1="8" x2="4.5" y2="8" />
    <line x1="11.5" y1="8" x2="15" y2="8" />
  </svg>
);

export function Sidebar({ page, setPage, profile }) {
  const primary = [
    { id: "jobs", label: "Jobs", Icon: IconJobs, count: JOBS.length, dot: true },
    { id: "match", label: "Match", Icon: IconTarget },
    { id: "companies", label: "Companies", Icon: IconCo, count: COMPANIES.length },
    { id: "profile", label: "Profile", Icon: IconProfile },
  ];
  const lists = [
    { id: "saved", label: "Saved", Icon: IconSaved, count: JOBS.filter(j => j.saved).length },
    { id: "applied", label: "Applied", Icon: IconApplied, count: APPLICATIONS.length },
    { id: "archived", label: "Archived", Icon: IconArchive, count: ARCHIVED.length },
  ];

  return (
    <aside className="sidebar">
      <div className="sb-brand">
        <AppLogo className="sb-logo" size={22} />
        <div className="sb-brand-name">Meerko</div>
        <div className="sb-brand-tag">v0.4</div>
      </div>

      <div className="sb-search">
        <IconSearch />
        <span>Search</span>
        <span className="kbd">⌘K</span>
      </div>

      <div className="sb-section">
        <div className="sb-section-title">Workspace</div>
        <nav className="sb-nav">
          {primary.map(l => (
            <div key={l.id}
              className={"sb-link " + (page === l.id ? "active" : "")}
              onClick={() => setPage(l.id)}>
              <span className="sb-icon"><l.Icon /></span>
              <span>{l.label}</span>
              {l.count != null && <span className="sb-count">{l.count}</span>}
              {l.dot && page !== l.id && <span className="sb-dot" style={{marginLeft: 6}} />}
            </div>
          ))}
          {!profile && (
            <Link href="/resume" className="sb-link">
              <span className="sb-icon"><IconImport /></span>
              <span>Import résumé</span>
            </Link>
          )}
        </nav>
      </div>

      <div className="sb-section">
        <div className="sb-section-title">Lists</div>
        <nav className="sb-nav">
          {lists.map(l => (
            <div key={l.id}
              className={"sb-link " + (page === l.id ? "active" : "")}
              onClick={() => setPage(l.id)}>
              <span className="sb-icon"><l.Icon /></span>
              <span>{l.label}</span>
              <span className="sb-count">{l.count}</span>
            </div>
          ))}
        </nav>
      </div>

      <div className="sb-foot">
        <div
          className="sb-user"
          role="button"
          tabIndex={0}
          onClick={() => setPage("profile")}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPage("profile"); } }}
        >
          <div className="sb-avatar">{initials(profile?.name)}</div>
          <div>
            <div className="sb-user-name">{profile?.name || "Your profile"}</div>
            <div className="sb-user-email">{profile?.title || "Import a résumé"}</div>
          </div>
        </div>
      </div>
    </aside>
  );
}
