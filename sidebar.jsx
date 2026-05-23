/* global React */
const { useState } = React;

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
const IconCmd = () => <Icon d="M4.5 6a1.5 1.5 0 1 1 1.5 1.5H4.5V6zM10 6a1.5 1.5 0 1 0-1.5 1.5H10V6zM10 10a1.5 1.5 0 1 1-1.5-1.5H10V10zM6 8.5h4M6 8.5v-1M10 8.5v-1M6 8.5v1M10 8.5v1" />;
const IconSearch = () => <Icon d="M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM10.5 10.5l3 3" />;

const ICONS = { IconJobs, IconCo, IconProfile, IconSaved, IconApplied, IconArchive, IconSearch };

// ---------- Sidebar ----------
function Sidebar({ page, setPage }) {
  const primary = [
    { id: "jobs", label: "Jobs", Icon: IconJobs, count: window.JOBS.length, dot: true },
    { id: "companies", label: "Companies", Icon: IconCo, count: 20 },
    { id: "profile", label: "Profile", Icon: IconProfile },
  ];
  const lists = [
    { id: "saved", label: "Saved", Icon: IconSaved, count: 8 },
    { id: "applied", label: "Applied", Icon: IconApplied, count: 3 },
    { id: "archived", label: "Archived", Icon: IconArchive, count: 11 },
  ];

  return (
    <aside className="sidebar">
      <div className="sb-brand">
        <div className="sb-logo">p</div>
        <div className="sb-brand-name">ply</div>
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
        <div className="sb-user">
          <div className="sb-avatar">MH</div>
          <div>
            <div className="sb-user-name">Mara Holloway</div>
            <div className="sb-user-email">mara@hey.com</div>
          </div>
        </div>
      </div>
    </aside>
  );
}

window.Sidebar = Sidebar;
window.PlyIcons = ICONS;
