"use client";

import { useEffect, useRef, useState } from "react";
import { Topbar } from "./Topbar";

const LIMIT = 50;

// ── helpers ───────────────────────────────────────────────────────────────────

function initials(name) {
  return (
    String(name || "Co")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0])
      .join("")
      .toUpperCase() || "CO"
  );
}

function fmt(n) {
  return new Intl.NumberFormat("en-US").format(n);
}

function formatTs(value) {
  if (!value) return "Not synced";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Unknown";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

function sourceOf(job) {
  const s = `${job.source || ""} ${job.url || ""}`.toLowerCase();
  if (s.includes("greenhouse")) return "greenhouse";
  if (s.includes("ashby")) return "ashby";
  if (s.includes("lever")) return "lever";
  if (s.includes("workday")) return "workday";
  return "custom";
}

function buildLogoUrl(company) {
  if (company?.logo) return company.logo;
  if (company?.domain)
    return `https://companyenrich.com/api/logo?domain=${company.domain}`;
  return null;
}

// ── sub-components ────────────────────────────────────────────────────────────

function JobLogo({ company, size = 38 }) {
  const url = buildLogoUrl(company);
  const [ok, setOk] = useState(Boolean(url));

  useEffect(() => {
    setOk(Boolean(buildLogoUrl(company)));
  }, [company]);

  const style = { width: size, height: size };

  return (
    <div className={"job-logo" + (ok ? " is-img" : "")} style={style}>
      {ok ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={company?.name ?? ""}
          loading="lazy"
          onError={() => setOk(false)}
        />
      ) : (
        initials(company?.name)
      )}
    </div>
  );
}

function LocationIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 12 14"
      fill="none"
      style={{ flexShrink: 0, marginTop: 1 }}
    >
      <path
        d="M6 1C3.79 1 2 2.79 2 5c0 3.5 4 8 4 8s4-4.5 4-8c0-2.21-1.79-4-4-4z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <circle cx="6" cy="5" r="1.4" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

function BookmarkIcon({ filled }) {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
      <path
        d="M2.5 2a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v11.5l-5-3-5 3V2z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
        fill={filled ? "currentColor" : "none"}
      />
    </svg>
  );
}

// ── StatStrip ─────────────────────────────────────────────────────────────────

function StatStrip({ stats }) {
  if (!stats) return null;
  const items = [
    { label: "Total jobs", val: fmt(stats.total) },
    { label: "Companies", val: fmt(stats.companies) },
    { label: "Relevant", val: fmt(stats.relevant) },
    { label: "Last fetched", val: formatTs(stats.lastFetchedAt), wide: true },
  ];
  return (
    <div className="stat-strip" style={{ gridTemplateColumns: "repeat(4, 1fr)", marginBottom: 20 }}>
      {items.map((s) => (
        <div className="stat" key={s.label}>
          <div className="stat-label">{s.label}</div>
          <div className={"stat-val" + (s.wide ? " stat-time" : "")}>{s.val}</div>
        </div>
      ))}
    </div>
  );
}

// ── FilterBar ─────────────────────────────────────────────────────────────────

function FilterBar({ filters, sectors, loaded, loading, onChange, onClear }) {
  const [searchDraft, setSearchDraft] = useState(filters.search);
  const debounceRef = useRef(null);

  // sync when cleared externally
  useEffect(() => {
    setSearchDraft(filters.search);
  }, [filters.search]);

  function handleSearch(val) {
    setSearchDraft(val);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => onChange("search", val), 300);
  }

  const hasFilters =
    Boolean(filters.search) ||
    !filters.relevant ||
    Boolean(filters.sector) ||
    filters.remote;

  return (
    <div className="jobs-filters">
      <label className="job-control">
        <span className="mono">Search</span>
        <input
          value={searchDraft}
          onChange={(e) => handleSearch(e.target.value)}
          placeholder="Job title…"
        />
      </label>

      <label className="job-control">
        <span className="mono">Sector</span>
        <select
          value={filters.sector}
          onChange={(e) => onChange("sector", e.target.value)}
        >
          <option value="">All sectors</option>
          {sectors.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </label>

      <button
        type="button"
        className={"chip " + (filters.relevant ? "on" : "")}
        onClick={() => onChange("relevant", !filters.relevant)}
        style={{ height: 34 }}
      >
        <span
          style={{
            width: 6, height: 6,
            borderRadius: "50%",
            background: filters.relevant ? "var(--accent)" : "var(--text-dim)",
            display: "inline-block",
            flexShrink: 0,
          }}
        />
        Matched only
      </button>

      <button
        type="button"
        className={"chip remote-toggle " + (filters.remote ? "on" : "")}
        onClick={() => onChange("remote", !filters.remote)}
        style={{ height: 34 }}
      >
        Remote
      </button>

      <div className="job-filter-result mono">
        {loading ? "…" : `Showing ${fmt(loaded)}`}
      </div>

      {hasFilters && (
        <button type="button" className="tb-btn job-clear" onClick={onClear}>
          Clear
        </button>
      )}
    </div>
  );
}

// ── SkeletonCard ──────────────────────────────────────────────────────────────

function SkeletonCard() {
  const sk = (w, h, r = 4) => (
    <div
      className="skeleton-shimmer"
      style={{ width: w, height: h, borderRadius: r, flexShrink: 0 }}
    />
  );
  return (
    <div className="job-skeleton">
      {sk(38, 38, 7)}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {sk("52%", 14)}
        {sk("34%", 11)}
        {sk("46%", 11)}
      </div>
      {sk(68, 20)}
      {sk(78, 30, 6)}
    </div>
  );
}

// ── JobCard ───────────────────────────────────────────────────────────────────

function JobCard({ job, onOpen, saved, onSave }) {
  const name = job.company?.name || job.companyId || "Unknown";
  const src = sourceOf(job);
  const isRemote = job.remote === true;

  function handleClick(e) {
    if (e.target.closest("a") || e.target.closest(".bookmark-btn")) return;
    onOpen(job);
  }

  return (
    <div
      className="job"
      onClick={handleClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onOpen(job);
      }}
    >
      <JobLogo company={job.company} />

      <div className="job-main">
        <div className="job-title">
          {job.title || "Untitled role"}
          {isRemote && <span className="remote-badge">Remote</span>}
          {job.seniority && (
            <span className="tag" style={{ textTransform: "capitalize" }}>
              {job.seniority}
            </span>
          )}
        </div>
        <div className="job-company-line">
          <span className="co">{name}</span>
          {job.company?.sector && <span>{job.company.sector}</span>}
        </div>
        <div className="job-meta">
          <LocationIcon />
          <span>{job.location || "Location not listed"}</span>
          {job.department && (
            <>
              <span className="dot">·</span>
              <span>{job.department}</span>
            </>
          )}
        </div>
      </div>

      <div className="job-tags">
        <span className={"source-badge source-" + src}>{src}</span>
        <button
          type="button"
          className={"bookmark-btn" + (saved ? " saved" : "")}
          aria-label={saved ? "Unsave job" : "Save job"}
          onClick={(e) => { e.stopPropagation(); onSave(job.id); }}
        >
          <BookmarkIcon filled={saved} />
        </button>
      </div>

      {job.url ? (
        <a
          className="job-open"
          href={job.url}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
        >
          View role →
        </a>
      ) : (
        <span className="job-open disabled">No link</span>
      )}
    </div>
  );
}

// ── JobDrawer ─────────────────────────────────────────────────────────────────

function JobDrawer({ job, onClose, saved, onSave }) {
  const src = sourceOf(job);
  const isRemote = job.remote === true;

  // lock body scroll + Escape to close
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e) { if (e.key === "Escape") onClose(); }
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const fields = [
    { label: "Company",    val: job.company?.name || job.companyId },
    { label: "Location",   val: job.location },
    { label: "Remote",     val: isRemote ? "Yes" : null },
    { label: "Department", val: job.department },
    { label: "Seniority",  val: job.seniority },
    { label: "Source",     val: src },
  ].filter((f) => f.val);

  return (
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true">
        <div className="drawer-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
            <JobLogo company={job.company} size={34} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, color: "var(--text)", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {job.company?.name || job.companyId}
              </div>
              {job.company?.sector && (
                <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
                  {job.company.sector}
                </div>
              )}
            </div>
            <button className="drawer-close" onClick={onClose} style={{ marginLeft: "auto" }}>
              ×
            </button>
          </div>
          <h2 className="drawer-title">{job.title || "Untitled role"}</h2>
          {isRemote && (
            <span className="remote-badge" style={{ display: "inline-flex", marginTop: 8 }}>
              Remote
            </span>
          )}
        </div>

        <div className="drawer-body">
          <div className="drawer-fields">
            {fields.map((f) => (
              <div className="drawer-field" key={f.label}>
                <span className="drawer-field-label">{f.label}</span>
                <span className="drawer-field-val" style={{ textTransform: f.label === "Seniority" ? "capitalize" : "none" }}>
                  {f.val}
                </span>
              </div>
            ))}
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {job.url && (
              <a
                href={job.url}
                target="_blank"
                rel="noreferrer"
                className="tb-btn primary"
                style={{ textDecoration: "none" }}
              >
                Open role →
              </a>
            )}
            <button
              type="button"
              className="tb-btn"
              onClick={() => onSave(job.id)}
              style={
                saved
                  ? {
                      background: "var(--accent-dim)",
                      color: "var(--accent-strong)",
                      borderColor: "rgba(120,192,224,0.4)",
                    }
                  : {}
              }
            >
              {saved ? "Saved ✓" : "Save job"}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

// ── JobsPage ──────────────────────────────────────────────────────────────────

export function JobsPage() {
  const [stats, setStats] = useState(null);
  const [sectors, setSectors] = useState([]);
  const [filters, setFilters] = useState({
    search: "",
    relevant: true,
    sector: "",
    remote: false,
  });
  const [jobs, setJobs] = useState([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [drawerJob, setDrawerJob] = useState(null);
  const [saved, setSaved] = useState(new Set());

  // load global stats once
  useEffect(() => {
    fetch("/api/jobs/stats")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        setStats(data);
        setSectors(Array.isArray(data.sectors) ? data.sectors : []);
      })
      .catch(() => {});
  }, []);

  // build query string from current filters
  function buildQS(currentOffset) {
    const p = new URLSearchParams();
    if (filters.search.trim()) p.set("search", filters.search.trim());
    if (filters.relevant) p.set("relevant", "true");
    if (filters.sector) p.set("sector", filters.sector);
    if (filters.remote) p.set("remote", "remote");
    p.set("limit", String(LIMIT));
    p.set("offset", String(currentOffset));
    return p.toString();
  }

  // reload from page 0 whenever filters change
  useEffect(() => {
    const ctrl = new AbortController();
    let alive = true;

    setLoading(true);
    setError("");

    fetch(`/api/jobs?${buildQS(0)}`, { signal: ctrl.signal, cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error("fetch failed");
        return r.json();
      })
      .then((data) => {
        if (!alive) return;
        const rows = Array.isArray(data) ? data : [];
        setJobs(rows);
        setOffset(rows.length);
        setHasMore(rows.length === LIMIT);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive || ctrl.signal.aborted) return;
        setError("Couldn't load jobs");
        setLoading(false);
      });

    return () => {
      alive = false;
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  async function loadMore() {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const r = await fetch(`/api/jobs?${buildQS(offset)}`, { cache: "no-store" });
      if (!r.ok) throw new Error("fetch failed");
      const data = await r.json();
      const rows = Array.isArray(data) ? data : [];
      setJobs((prev) => [...prev, ...rows]);
      setOffset((prev) => prev + rows.length);
      setHasMore(rows.length === LIMIT);
    } catch {
      // silent
    } finally {
      setLoadingMore(false);
    }
  }

  function setFilter(key, val) {
    setFilters((f) => ({ ...f, [key]: val }));
  }

  function clearFilters() {
    setFilters({ search: "", relevant: true, sector: "", remote: false });
  }

  function toggleSave(jobId) {
    setSaved((prev) => {
      const next = new Set(prev);
      if (next.has(jobId)) {
        next.delete(jobId);
      } else {
        next.add(jobId);
        fetch("/api/user-jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId, status: "saved" }),
        }).catch(() => {});
      }
      return next;
    });
  }

  // total count for "Showing X of Y"
  const filterTotal =
    !filters.search && !filters.sector && !filters.remote && stats
      ? filters.relevant
        ? stats.relevant
        : stats.total
      : null;

  return (
    <>
      <Topbar crumbs={["Workspace", "Jobs"]} />
      <div className="page" data-screen-label="01 Jobs feed">
        <div className="page-head">
          <div>
            <h1 className="page-title">Jobs</h1>
            {stats ? (
              <p className="page-sub">
                <span className="mono" style={{ color: "var(--text)" }}>
                  {fmt(stats.total)}
                </span>{" "}
                jobs ·{" "}
                <span className="mono" style={{ color: "var(--text)" }}>
                  {fmt(stats.companies)}
                </span>{" "}
                companies ·{" "}
                <span className="mono" style={{ color: "var(--text)" }}>
                  {fmt(stats.relevant)}
                </span>{" "}
                relevant · last fetched{" "}
                <span className="mono" style={{ color: "var(--text)" }}>
                  {formatTs(stats.lastFetchedAt)}
                </span>
              </p>
            ) : (
              <p className="page-sub" style={{ color: "var(--text-dim)" }}>
                Loading stats…
              </p>
            )}
          </div>
        </div>

        <StatStrip stats={stats} />

        <FilterBar
          filters={filters}
          sectors={sectors}
          loaded={jobs.length}
          loading={loading}
          onChange={setFilter}
          onClear={clearFilters}
        />

        <div className="job-list">
          {loading ? (
            Array.from({ length: 5 }).map((_, i) => <SkeletonCard key={i} />)
          ) : error ? (
            <div className="empty-state">
              <div style={{ fontSize: 14, color: "var(--text-muted)", marginBottom: 14 }}>
                {error}
              </div>
              <button
                className="tb-btn"
                onClick={() => setFilters((f) => ({ ...f }))}
              >
                Retry
              </button>
            </div>
          ) : jobs.length === 0 ? (
            <div className="empty-state">
              <div style={{ fontSize: 14, color: "var(--text-muted)", marginBottom: 14 }}>
                No jobs match your filters
              </div>
              <button className="tb-btn" onClick={clearFilters}>
                Clear filters
              </button>
            </div>
          ) : (
            jobs.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                onOpen={setDrawerJob}
                saved={saved.has(job.id)}
                onSave={toggleSave}
              />
            ))
          )}
        </div>

        {!loading && hasMore && jobs.length > 0 && (
          <>
            <button
              type="button"
              className="load-more"
              onClick={loadMore}
              disabled={loadingMore}
            >
              {loadingMore ? "Loading…" : "Load more jobs"}
            </button>
            <div className="showing-count">
              Showing {fmt(jobs.length)}
              {filterTotal ? ` of ${fmt(filterTotal)}` : ""}
            </div>
          </>
        )}

        {!loading && !hasMore && jobs.length > 0 && (
          <div className="showing-count" style={{ marginTop: 16 }}>
            Showing all {fmt(jobs.length)} matching jobs
          </div>
        )}
      </div>

      {drawerJob && (
        <JobDrawer
          job={drawerJob}
          onClose={() => setDrawerJob(null)}
          saved={saved.has(drawerJob.id)}
          onSave={toggleSave}
        />
      )}
    </>
  );
}
