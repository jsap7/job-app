/* global React */
const { useState: useStateJobs, useMemo } = React;

function Topbar({ crumbs, actions }) {
  return (
    <div className="topbar">
      <div className="crumbs">
        {crumbs.map((c, i) => (
          <React.Fragment key={i}>
            <span className={i === crumbs.length - 1 ? "here" : ""}>{c}</span>
            {i < crumbs.length - 1 && <span className="sep">/</span>}
          </React.Fragment>
        ))}
      </div>
      <div className="tb-actions">{actions}</div>
    </div>
  );
}

function StatStrip() {
  const all = window.JOBS;
  const total = all.length;
  const best = all.filter(j => j.match >= 85).length;
  const avg = Math.round(all.reduce((s, j) => s + j.match, 0) / total);
  const stats = [
    { label: "New matches today", val: String(total), delta: "+8", deltaClass: "" },
    { label: "Above 85% fit", val: String(best), delta: "+3", deltaClass: "" },
    { label: "Applications open", val: "03", delta: "0", deltaClass: "flat" },
    { label: "Avg. match score", val: String(avg), delta: "+4", deltaClass: "" },
  ];
  return (
    <div className="stat-strip">
      {stats.map((s, i) => (
        <div className="stat" key={i}>
          <div className="stat-label">{s.label}</div>
          <div>
            <span className="stat-val">{s.val}</span>
            <span className={"stat-delta " + s.deltaClass}>{s.delta}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function Filters({ filter, setFilter }) {
  const all = window.JOBS;
  const fs = [
    { id: "all", label: "All", count: all.length },
    { id: "best", label: "Best fit", count: all.filter(j => j.match >= 85).length },
    { id: "new", label: "New", count: all.filter(j => j.isNew).length },
    { id: "remote", label: "Remote", count: all.filter(j => /remote/i.test(j.location)).length },
    { id: "rust", label: "Rust", count: all.filter(j => j.tags.includes("Rust")).length },
    { id: "go", label: "Go", count: all.filter(j => j.tags.includes("Go")).length },
  ];
  return (
    <div className="filters">
      {fs.map(f => (
        <button key={f.id}
          className={"chip " + (filter === f.id ? "on" : "")}
          onClick={() => setFilter(f.id)}>
          {f.label} <span className="count">{f.count}</span>
        </button>
      ))}
      <div className="sep" />
      <button className="chip">+ Add filter</button>
      <div className="sort">
        Sorted by <span className="key">match</span>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M2.5 4l2.5 2.5L7.5 4" />
        </svg>
      </div>
    </div>
  );
}

function JobRow({ job }) {
  const tier = job.match >= 85 ? "" : job.match >= 75 ? "mid" : "lo";
  return (
    <div className="job">
      <div className="job-logo">{job.coInit}</div>
      <div className="job-main">
        <div className="job-title">
          {job.title}
          {job.isNew && <span className="job-meta"><span className="new mono">NEW</span></span>}
        </div>
        <div className="job-meta">
          <span className="co">{job.co}</span>
          <span className="dot">·</span>
          <span>{job.location}</span>
          <span className="dot">·</span>
          <span>{job.salary} <span style={{color:"var(--text-dim)"}}>{job.comp}</span></span>
          <span className="dot">·</span>
          <span style={{color:"var(--text-dim)"}}>{job.posted}</span>
        </div>
      </div>
      <div className="job-tags">
        {job.tags.map(t => <span className="tag" key={t}>{t}</span>)}
      </div>
      <div className={"match " + tier}>
        <div className="match-bar"><span style={{width: job.match + "%"}} /></div>
        <div className="match-pct">{job.match}</div>
      </div>
    </div>
  );
}

function JobsPage() {
  const [filter, setFilter] = useStateJobs("all");
  const filtered = useMemo(() => {
    const all = window.JOBS;
    if (filter === "best") return all.filter(j => j.match >= 85);
    if (filter === "new") return all.filter(j => j.isNew);
    if (filter === "remote") return all.filter(j => /remote/i.test(j.location));
    if (filter === "rust") return all.filter(j => j.tags.includes("Rust"));
    if (filter === "go") return all.filter(j => j.tags.includes("Go"));
    return all;
  }, [filter]);

  return (
    <>
      <Topbar
        crumbs={["Workspace", "Jobs", "Matched"]}
        actions={<>
          <button className="tb-btn">⌘ Search</button>
          <button className="tb-btn">Export</button>
          <button className="tb-btn primary">Refresh feed</button>
        </>}
      />
      <div className="page" data-screen-label="01 Jobs feed">
        <div className="page-head">
          <div>
            <h1 className="page-title">Matched for you</h1>
            <p className="page-sub">
              <span className="mono" style={{color:"var(--text)"}}>{window.JOBS.length}</span> roles surfaced from
              <span className="mono" style={{color:"var(--text)"}}> 412</span> postings · refreshed
              <span className="mono" style={{color:"var(--text)"}}> 6 min</span> ago
            </p>
          </div>
        </div>

        <StatStrip />
        <Filters filter={filter} setFilter={setFilter} />

        <div className="job-list">
          {filtered.map(j => <JobRow key={j.id} job={j} />)}
        </div>
      </div>
    </>
  );
}

window.JobsPage = JobsPage;
window.Topbar = Topbar;
