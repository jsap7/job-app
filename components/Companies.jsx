"use client";

import { useEffect, useMemo, useState } from "react";
import { Topbar } from "./Topbar";

const STAGES = ["startup", "private", "public"];
const LOCATION_FILTERS = [
  { value: "remote", label: "Remote" },
  { value: "in-office", label: "In-office" },
];

function initials(name) {
  return String(name || "Co")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "CO";
}

function companyTags(company) {
  const tags = [company.sector, ...(Array.isArray(company.domains) ? company.domains : [])]
    .filter(Boolean);
  return [...new Set(tags)];
}

function locationMode(company) {
  const hq = String(company.hq || "").toLowerCase();
  if (!hq) return "unknown";
  return /remote|distributed|virtual/.test(hq) ? "remote" : "in-office";
}

function stageLabel(stage) {
  return STAGES.includes(stage) ? stage : "unknown";
}

function CompanyLogo({ company }) {
  const [ok, setOk] = useState(Boolean(company.logo));

  useEffect(() => {
    setOk(Boolean(company.logo));
  }, [company.logo]);

  return (
    <div className={"co-logo" + (ok ? " is-img" : "")}>
      {ok ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={company.logo}
          alt={`${company.name} logo`}
          loading="lazy"
          onError={() => setOk(false)}
        />
      ) : (
        initials(company.name)
      )}
    </div>
  );
}

function CompanyCard({ company }) {
  const tags = companyTags(company);
  const visibleTags = tags.slice(0, 4);
  const extraTags = tags.length - visibleTags.length;
  const stage = stageLabel(company.stage);

  return (
    <article className="co-card">
      <div className="co-top">
        <CompanyLogo company={company} />
        <div className="co-id">
          <div className="co-name">{company.name}</div>
          <div className="co-meta mono">{company.hq || "HQ not listed"}</div>
        </div>
        <div className="co-roles">
          <div className="n mono">0</div>
          <div className="l">open roles</div>
        </div>
      </div>

      <div className="co-tags">
        {visibleTags.map((tag) => (
          <span className="tag" key={tag}>{tag}</span>
        ))}
        {extraTags > 0 && <span className="tag co-tag-more">+{extraTags}</span>}
      </div>

      <div className="co-foot mono">
        <span className={"company-stage " + stage}>{stage}</span>
        <span>Founded {company.founded || "unknown"}</span>
      </div>
    </article>
  );
}

function FilterBar({
  search,
  sector,
  stage,
  location,
  sectors,
  resultCount,
  totalCount,
  onSearch,
  onSector,
  onStage,
  onLocation,
  onClear,
}) {
  const hasFilters = Boolean(search || sector || stage || location);

  return (
    <div className="company-filters">
      <label className="company-control company-search">
        <span className="mono">Search</span>
        <input
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder="Company name"
        />
      </label>

      <label className="company-control">
        <span className="mono">Sector</span>
        <select value={sector} onChange={(event) => onSector(event.target.value)}>
          <option value="">All sectors</option>
          {sectors.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
      </label>

      <label className="company-control">
        <span className="mono">Stage</span>
        <select value={stage} onChange={(event) => onStage(event.target.value)}>
          <option value="">All stages</option>
          {STAGES.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
      </label>

      <label className="company-control">
        <span className="mono">Location</span>
        <select value={location} onChange={(event) => onLocation(event.target.value)}>
          <option value="">All locations</option>
          {LOCATION_FILTERS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
      </label>

      <div className="company-filter-result mono">
        {resultCount} / {totalCount}
      </div>

      {hasFilters && (
        <button className="tb-btn company-clear" onClick={onClear}>Clear</button>
      )}
    </div>
  );
}

function LoadingGrid() {
  return (
    <div className="co-grid">
      {Array.from({ length: 6 }).map((_, index) => (
        <div className="co-card co-skeleton" key={index}>
          <div className="co-top">
            <div className="co-logo" />
            <div className="co-skeleton-lines">
              <span />
              <span />
            </div>
          </div>
          <div className="co-skeleton-tags">
            <span />
            <span />
            <span />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CompaniesPage() {
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sector, setSector] = useState("");
  const [stage, setStage] = useState("");
  const [location, setLocation] = useState("");

  useEffect(() => {
    let alive = true;

    fetch("/api/companies", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load companies.");
        return response.json();
      })
      .then((data) => {
        if (!alive) return;
        setCompanies(Array.isArray(data) ? data : []);
        setError("");
      })
      .catch(() => {
        if (!alive) return;
        setCompanies([]);
        setError("Could not load company database.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, []);

  const sectors = useMemo(() => {
    return [...new Set(companies.map((company) => company.sector).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
  }, [companies]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();

    return companies.filter((company) => {
      if (query && !String(company.name || "").toLowerCase().includes(query)) return false;
      if (sector && company.sector !== sector) return false;
      if (stage && company.stage !== stage) return false;
      if (location && locationMode(company) !== location) return false;
      return true;
    });
  }, [companies, location, search, sector, stage]);

  function clearFilters() {
    setSearch("");
    setSector("");
    setStage("");
    setLocation("");
  }

  return (
    <>
      <Topbar
        crumbs={["Workspace", "Companies"]}
        actions={<button className="tb-btn primary">Follow companies</button>}
      />
      <div className="page company-page" data-screen-label="03 Companies">
        <div className="page-head company-head">
          <div>
            <h1 className="page-title">Companies</h1>
            <p className="page-sub">
              <span className="mono" style={{ color: "var(--text)" }}>{companies.length}</span> companies in the database ·
              <span className="mono" style={{ color: "var(--text)" }}> 0</span> open roles connected
            </p>
          </div>
        </div>

        <FilterBar
          search={search}
          sector={sector}
          stage={stage}
          location={location}
          sectors={sectors}
          resultCount={filtered.length}
          totalCount={companies.length}
          onSearch={setSearch}
          onSector={setSector}
          onStage={setStage}
          onLocation={setLocation}
          onClear={clearFilters}
        />

        {loading ? (
          <LoadingGrid />
        ) : error ? (
          <div className="empty-state mono">{error}</div>
        ) : companies.length === 0 ? (
          <div className="empty-state mono">Company database is being built</div>
        ) : filtered.length === 0 ? (
          <div className="empty-state mono">No companies match those filters</div>
        ) : (
          <div className="co-grid">
            {filtered.map((company) => (
              <CompanyCard key={company.id || company.name} company={company} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
