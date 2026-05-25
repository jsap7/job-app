"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Topbar } from "./Topbar";

const INITIAL_TRIGGER = {
  role: "user",
  content:
    "Please greet me and open our conversation by acknowledging my background and asking what kind of role I'm looking for next.",
};

// ── SSE stream reader ─────────────────────────────────────────────────────────

async function readSSE(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop() ?? "";
      for (const part of parts) {
        const line = part.trim();
        if (line.startsWith("data: ")) {
          try {
            onEvent(JSON.parse(line.slice(6)));
          } catch {}
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// ── Chat components ───────────────────────────────────────────────────────────

function TypingIndicator() {
  return (
    <div className="match-msg assistant">
      <div className="match-typing">
        <span className="match-typing-dot" />
        <span className="match-typing-dot" />
        <span className="match-typing-dot" />
      </div>
    </div>
  );
}

// ── Scope editor ──────────────────────────────────────────────────────────────

const SENIORITY_OPTIONS = ["Entry", "Junior", "Mid", "Senior"];
const REMOTE_OPTIONS = [
  { value: null, label: "Open to anything" },
  { value: true, label: "Remote only" },
  { value: false, label: "On-site / hybrid" },
];

function ScopeEditor({ scope, onSave, onCancel }) {
  const [roles, setRoles] = useState(scope.roles || []);
  const [roleInput, setRoleInput] = useState("");
  const [sectors, setSectors] = useState(scope.sectors || []);
  const [seniority, setSeniority] = useState(
    (scope.seniority || []).map((s) => s.toLowerCase()),
  );
  const [remote, setRemote] = useState(scope.remote ?? null);
  const [notes, setNotes] = useState(scope.notes || "");
  const [availableSectors, setAvailableSectors] = useState([]);

  useEffect(() => {
    fetch("/api/match/scope")
      .then((r) => r.json())
      .then((d) => setAvailableSectors(d.sectors || []))
      .catch(() => {});
  }, []);

  function addRole(e) {
    e.preventDefault();
    const v = roleInput.trim().toLowerCase();
    if (v && !roles.includes(v)) setRoles([...roles, v]);
    setRoleInput("");
  }

  function toggleSector(name) {
    setSectors((prev) =>
      prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name],
    );
  }

  function toggleSeniority(level) {
    const l = level.toLowerCase();
    setSeniority((prev) => (prev.includes(l) ? prev.filter((s) => s !== l) : [...prev, l]));
  }

  return (
    <div className="page match-editor-wrap">
      <div className="page-head">
        <div>
          <h1 className="page-title">Edit scope</h1>
          <p className="page-sub">Adjust your search preferences</p>
        </div>
      </div>

      <div className="match-editor-form">
        <div className="match-editor-field">
          <label className="match-editor-label">Roles</label>
          {roles.length > 0 && (
            <div className="match-editor-tags">
              {roles.map((r) => (
                <span key={r} className="match-editor-tag">
                  {r}
                  <button
                    className="match-editor-tag-x"
                    onClick={() => setRoles(roles.filter((x) => x !== r))}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <form onSubmit={addRole} className="match-editor-row">
            <input
              className="match-input"
              value={roleInput}
              onChange={(e) => setRoleInput(e.target.value)}
              placeholder="e.g. software engineer"
            />
            <button type="submit" className="tb-btn" style={{ flexShrink: 0 }}>
              Add
            </button>
          </form>
        </div>

        <div className="match-editor-field">
          <label className="match-editor-label">Seniority</label>
          <div className="match-chips">
            {SENIORITY_OPTIONS.map((level) => (
              <button
                key={level}
                className={`match-chip${seniority.includes(level.toLowerCase()) ? " selected" : ""}`}
                onClick={() => toggleSeniority(level)}
              >
                {level}
              </button>
            ))}
          </div>
        </div>

        {availableSectors.length > 0 && (
          <div className="match-editor-field">
            <label className="match-editor-label">Sectors</label>
            <div className="match-chips">
              {availableSectors.map((s) => (
                <button
                  key={s}
                  className={`match-chip${sectors.includes(s) ? " selected" : ""}`}
                  onClick={() => toggleSector(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="match-editor-field">
          <label className="match-editor-label">Remote preference</label>
          <div className="match-chips">
            {REMOTE_OPTIONS.map((opt) => (
              <button
                key={String(opt.value)}
                className={`match-chip${remote === opt.value ? " selected" : ""}`}
                onClick={() => setRemote(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="match-editor-field">
          <label className="match-editor-label">Notes</label>
          <textarea
            className="match-editor-textarea"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Anything else about your preferences…"
            rows={3}
          />
        </div>
      </div>

      <div className="match-scope-actions">
        <button className="tb-btn" onClick={onCancel}>
          Cancel
        </button>
        <button
          className="tb-btn primary"
          onClick={() => onSave({ ...scope, roles, sectors, seniority, remote, notes })}
        >
          Save changes →
        </button>
      </div>
    </div>
  );
}

// ── Scope confirmation ────────────────────────────────────────────────────────

function ScopeRow({ label, value }) {
  if (!value) return null;
  return (
    <div className="match-scope-row">
      <div className="match-scope-label">{label}</div>
      <div className="match-scope-val">{value}</div>
    </div>
  );
}

function formatRemote(remote) {
  if (remote === null || remote === undefined) return "Open to anything";
  if (remote === true) return "Remote only";
  if (remote === false) return "On-site / hybrid";
  return String(remote);
}

function cap(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function ScopeConfirmation({ scope, onEdit, onFindJobs, searching }) {
  const companyLine =
    scope.openToAnyCompany && (!scope.targetCompanies || scope.targetCompanies.length === 0)
      ? "Any of our 170+ companies"
      : scope.targetCompanies?.join(", ");

  return (
    <div className="page match-scope-wrap">
      <div className="page-head">
        <div>
          <h1 className="page-title">Your search scope</h1>
          <p className="page-sub">Review your preferences — then find matching roles</p>
        </div>
      </div>

      <div className="match-scope-card">
        <ScopeRow label="Roles" value={scope.roles?.join(", ")} />
        <ScopeRow label="Sectors" value={scope.sectors?.join(" · ")} />
        {scope.excludedSectors?.length > 0 && (
          <ScopeRow label="Excluding" value={scope.excludedSectors.join(" · ")} />
        )}
        <ScopeRow label="Seniority" value={scope.seniority?.map(cap).join(", ")} />
        <ScopeRow label="Remote" value={formatRemote(scope.remote)} />
        <ScopeRow label="Companies" value={companyLine} />
        {scope.notes && <ScopeRow label="Notes" value={scope.notes} />}
      </div>

      <div className="match-scope-actions">
        <button className="tb-btn" onClick={onEdit} disabled={searching}>
          Edit scope
        </button>
        <button className="tb-btn primary" onClick={onFindJobs} disabled={searching}>
          {searching ? (
            <>
              <span className="match-spinner" />
              Searching…
            </>
          ) : (
            "Find my jobs →"
          )}
        </button>
      </div>
    </div>
  );
}

// ── Results preview ───────────────────────────────────────────────────────────

function ResultsPreview({ scope, results, onBack, onStartScreening, onRefine, searching }) {
  const [showAllSectors, setShowAllSectors] = useState(false);
  const [showAllCompanies, setShowAllCompanies] = useState(false);
  const [excludedSectors, setExcludedSectors] = useState(
    () => new Set(scope?.excludedSectors || []),
  );
  const [excludedCompanies, setExcludedCompanies] = useState(
    () => new Set(scope?.excludedCompanies || []),
  );

  const SECTOR_LIMIT = 5;
  const COMPANY_LIMIT = 8;

  const sectors = results.bySector || [];
  const companies = results.byCompany || [];
  const visibleSectors = showAllSectors ? sectors : sectors.slice(0, SECTOR_LIMIT);
  const visibleCompanies = showAllCompanies ? companies : companies.slice(0, COMPANY_LIMIT);

  const isDirty =
    excludedSectors.size !== (scope?.excludedSectors?.length ?? 0) ||
    [...(scope?.excludedSectors || [])].some((s) => !excludedSectors.has(s)) ||
    excludedCompanies.size !== (scope?.excludedCompanies?.length ?? 0) ||
    [...(scope?.excludedCompanies || [])].some((id) => !excludedCompanies.has(id));

  function toggleSector(name) {
    setExcludedSectors((prev) => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  }

  function toggleCompany(id) {
    setExcludedCompanies((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function handleApply() {
    onRefine({
      ...scope,
      excludedSectors: [...excludedSectors],
      excludedCompanies: [...excludedCompanies],
    });
  }

  if (results.warning === "empty") {
    return (
      <div className="page match-results-wrap">
        <div className="page-head">
          <div>
            <h1 className="page-title">No matches found</h1>
            <p className="page-sub">Your scope returned 0 jobs</p>
          </div>
        </div>
        <div className="match-results-empty">
          <div className="match-results-empty-msg">No jobs match your current scope</div>
          <button className="tb-btn" onClick={onBack}>
            ← Adjust scope
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page match-results-wrap">
      <div className="page-head">
        <div>
          <h1 className="page-title">Found {results.total.toLocaleString()} candidate jobs</h1>
          <p className="page-sub">
            Across {results.companyCount?.toLocaleString() ?? companies.length} companies
          </p>
        </div>
      </div>

      {results.warning === "broad" && (
        <div className="match-results-warn">
          Your search is broad — {results.total.toLocaleString()} jobs may take a while to score.
          Consider narrowing your sector or company filters.
        </div>
      )}

      <div className="match-results-grid">
        <div className="match-results-card">
          <div className="match-results-col-head">
            Sectors
            <span className="match-results-col-hint">click to exclude</span>
          </div>
          {visibleSectors.map((s) => (
            <div
              key={s.sector}
              className={`match-results-row toggleable${excludedSectors.has(s.sector) ? " excluded" : ""}`}
              onClick={() => toggleSector(s.sector)}
            >
              <span className="match-results-name">{s.sector}</span>
              <span className="match-results-count">
                {excludedSectors.has(s.sector) ? "excluded" : s.count.toLocaleString()}
              </span>
            </div>
          ))}
          {!showAllSectors && sectors.length > SECTOR_LIMIT && (
            <button className="match-results-more" onClick={() => setShowAllSectors(true)}>
              + {sectors.length - SECTOR_LIMIT} more
            </button>
          )}
        </div>

        <div className="match-results-card">
          <div className="match-results-col-head">
            Top companies
            <span className="match-results-col-hint">click to exclude</span>
          </div>
          {visibleCompanies.map((c) => (
            <div
              key={c.id}
              className={`match-results-row toggleable${excludedCompanies.has(c.id) ? " excluded" : ""}`}
              onClick={() => toggleCompany(c.id)}
            >
              <span className="match-results-name">{c.name}</span>
              <span className="match-results-count">
                {excludedCompanies.has(c.id) ? "excluded" : c.count.toLocaleString()}
              </span>
            </div>
          ))}
          {!showAllCompanies && companies.length > COMPANY_LIMIT && (
            <button className="match-results-more" onClick={() => setShowAllCompanies(true)}>
              + {companies.length - COMPANY_LIMIT} more
            </button>
          )}
        </div>
      </div>

      <div className="match-results-actions">
        <button className="tb-btn" onClick={onBack}>
          ← Adjust scope
        </button>
        {isDirty ? (
          <button className="tb-btn primary" onClick={handleApply} disabled={searching}>
            {searching ? (
              <>
                <span className="match-spinner" />
                Updating…
              </>
            ) : (
              "Update results →"
            )}
          </button>
        ) : (
          <button className="tb-btn primary" onClick={onStartScreening}>
            Fetch descriptions →
          </button>
        )}
      </div>
    </div>
  );
}

// ── Phase 3a: screening progress ──────────────────────────────────────────────

function ScreeningProgress({ jobIds, scope, profile, onComplete, onError }) {
  const [batchIndex, setBatchIndex] = useState(0);
  const [totalBatches, setTotalBatches] = useState(0);
  const [keptCount, setKeptCount] = useState(0);
  const [skippedCount, setSkippedCount] = useState(0);
  const [feed, setFeed] = useState([]);
  const feedRef = useRef(null);

  useEffect(() => {
    const ac = new AbortController();

    async function run() {
      const res = await fetch("/api/match/screen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobIds, scope, profile }),
        signal: ac.signal,
      });

      if (!res.ok) {
        onError("Screening failed — try again");
        return;
      }

      await readSSE(res, (event) => {
        if (event.type === "batch_done") {
          setBatchIndex(event.batchIndex);
          setTotalBatches(event.totalBatches);
          setKeptCount(event.kept.length);
          setSkippedCount(event.skipped.length);
          if (event.batchDecisions?.length) {
            setFeed((prev) => [...prev, ...event.batchDecisions].slice(-80));
          }
        } else if (event.type === "done") {
          onComplete(event.kept, event.skipped);
        }
      });
    }

    run().catch((err) => {
      if (err.name !== "AbortError") onError("Something went wrong");
    });

    return () => ac.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-scroll feed to bottom as new decisions arrive
  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [feed]);

  const pct = totalBatches > 0 ? (batchIndex / totalBatches) * 100 : 0;
  const running = batchIndex < totalBatches || totalBatches === 0;

  return (
    <div className="page match-screening-wrap">
      <div className="match-screening-top">
        <div>
          <h1 className="page-title">Screening job titles…</h1>
          <p className="page-sub">{jobIds.length.toLocaleString()} titles · {totalBatches || "?"} batches</p>
        </div>
        <div className="match-screening-batch">
          {batchIndex} <span>/ {totalBatches || "?"}</span>
        </div>
      </div>

      <div className="match-phase-bar-wrap" style={{ margin: "16px 0 20px" }}>
        <div className="match-phase-bar">
          <div
            className={`match-phase-bar-fill${running ? " running" : ""}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="match-screening-stats">
        <div className="match-screening-stat">
          <span className="match-screening-num keep">{keptCount.toLocaleString()}</span>
          <span className="match-screening-label">kept</span>
        </div>
        <div className="match-screening-divider" />
        <div className="match-screening-stat">
          <span className="match-screening-num skip">{skippedCount.toLocaleString()}</span>
          <span className="match-screening-label">skipped</span>
        </div>
      </div>

      {feed.length > 0 && (
        <div className="match-screening-feed" ref={feedRef}>
          {feed.map((item, i) => {
            const isNew = i >= feed.length - 50;
            return (
              <div
                key={`${item.id}-${i}`}
                className={`match-screening-row ${item.decision}${isNew ? " new" : ""}`}
              >
                <span className="match-screening-icon">
                  {item.decision === "keep" ? "✓" : "✗"}
                </span>
                <span className="match-screening-title">{item.title}</span>
                <span className="match-screening-company">{item.company}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Phase 3a: checkpoint ──────────────────────────────────────────────────────

function CheckpointView({ kept, skipped, onBack, onApprove }) {
  const allJobs = [...kept, ...skipped];

  const [decisions, setDecisions] = useState(() => {
    const d = {};
    kept.forEach((j) => { d[j.id] = "keep"; });
    skipped.forEach((j) => { d[j.id] = "skip"; });
    return d;
  });

  const [showAllKept, setShowAllKept] = useState(false);
  const [showAllSkipped, setShowAllSkipped] = useState(false);

  const LIMIT = 8;

  const keptList = allJobs.filter((j) => decisions[j.id] === "keep");
  const skippedList = allJobs.filter((j) => decisions[j.id] === "skip");

  const visibleKept = showAllKept ? keptList : keptList.slice(0, LIMIT);
  const visibleSkipped = showAllSkipped ? skippedList : skippedList.slice(0, LIMIT);

  function toggle(id) {
    setDecisions((prev) => ({
      ...prev,
      [id]: prev[id] === "keep" ? "skip" : "keep",
    }));
  }

  return (
    <div className="page match-checkpoint-wrap">
      <div className="page-head">
        <div>
          <h1 className="page-title">Title screening complete</h1>
          <p className="page-sub">
            {allJobs.length.toLocaleString()} screened →{" "}
            <strong>{keptList.length}</strong> kept ·{" "}
            <strong>{skippedList.length}</strong> skipped
          </p>
        </div>
      </div>

      <div className="match-checkpoint-grid">
        <div className="match-checkpoint-col">
          <div className="match-checkpoint-col-head">Kept ({keptList.length})</div>
          {visibleKept.map((j) => (
            <div key={j.id} className="match-checkpoint-row">
              <input
                type="checkbox"
                className="match-checkpoint-cb"
                checked
                onChange={() => toggle(j.id)}
              />
              <div className="match-checkpoint-info">
                <div className="match-checkpoint-title">{j.title}</div>
                <div className="match-checkpoint-meta">{j.company}</div>
                {j.reason && <div className="match-checkpoint-reason">{j.reason}</div>}
              </div>
            </div>
          ))}
          {!showAllKept && keptList.length > LIMIT && (
            <button className="match-results-more" onClick={() => setShowAllKept(true)}>
              + {keptList.length - LIMIT} more
            </button>
          )}
        </div>

        <div className="match-checkpoint-col">
          <div className="match-checkpoint-col-head">Skipped ({skippedList.length})</div>
          {visibleSkipped.map((j) => (
            <div key={j.id} className="match-checkpoint-row">
              <button
                className="match-checkpoint-add-back"
                onClick={() => toggle(j.id)}
                title="Add back"
              >
                +
              </button>
              <div className="match-checkpoint-info">
                <div className="match-checkpoint-title muted">{j.title}</div>
                <div className="match-checkpoint-meta">{j.company}</div>
                {j.reason && <div className="match-checkpoint-reason">{j.reason}</div>}
              </div>
            </div>
          ))}
          {!showAllSkipped && skippedList.length > LIMIT && (
            <button className="match-results-more" onClick={() => setShowAllSkipped(true)}>
              + {skippedList.length - LIMIT} more
            </button>
          )}
        </div>
      </div>

      <div className="match-results-actions">
        <button className="tb-btn" onClick={onBack}>
          ← Back
        </button>
        <button
          className="tb-btn primary"
          onClick={() => onApprove(allJobs.filter((j) => decisions[j.id] === "keep"))}
          disabled={keptList.length === 0}
        >
          Fetch descriptions for {keptList.length} jobs →
        </button>
      </div>
    </div>
  );
}

// ── Phase 3b: fetching progress ───────────────────────────────────────────────

function FetchingProgress({ jobs, onComplete, onError }) {
  const total = jobs.length;
  const [index, setIndex] = useState(0);
  const [withDescription, setWithDescription] = useState(0);
  const [done, setDone] = useState(false);
  const startTimeRef = useRef(Date.now());

  const [byCompany, setByCompany] = useState(() => {
    const map = {};
    for (const job of jobs) {
      if (!map[job.company]) map[job.company] = { total: 0, done: 0 };
      map[job.company].total++;
    }
    return map;
  });

  useEffect(() => {
    const ac = new AbortController();

    async function run() {
      const res = await fetch("/api/match/fetch-descriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobIds: jobs.map((j) => j.id) }),
        signal: ac.signal,
      });

      if (!res.ok) {
        onError("Fetch failed — try again");
        return;
      }

      await readSSE(res, (event) => {
        if (event.type === "progress") {
          setIndex(event.index);
          if (event.hasDescription) setWithDescription((n) => n + 1);
          setByCompany((prev) => {
            const co = event.company;
            if (!prev[co]) return prev;
            return { ...prev, [co]: { ...prev[co], done: prev[co].done + 1 } };
          });
        } else if (event.type === "done") {
          setDone(true);
          onComplete({ withDescription: event.withDescription, withoutDescription: event.withoutDescription });
        }
      });
    }

    run().catch((err) => {
      if (err.name !== "AbortError") onError("Something went wrong");
    });

    return () => ac.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pct = total > 0 ? (index / total) * 100 : 0;
  const elapsed = Date.now() - startTimeRef.current;
  const avgMs = index > 0 ? elapsed / index : 0;
  const etaSec = Math.ceil((avgMs * (total - index)) / 1000);

  const sortedCompanies = Object.entries(byCompany).sort(([, a], [, b]) => {
    const rank = (c) => (c.done >= c.total ? 0 : c.done > 0 ? 1 : 2);
    return rank(a) - rank(b);
  });

  return (
    <div className="page match-phase-wrap">
      <h1 className="page-title">Fetching job descriptions</h1>
      <p className="page-sub">
        {index} / {total} processed
        {withDescription > 0 ? ` · ${withDescription} with description` : ""}
      </p>

      <div className="match-phase-bar-wrap">
        <div className="match-phase-bar">
          <div className={`match-phase-bar-fill${!done ? " running" : ""}`} style={{ width: `${pct}%` }} />
        </div>
        <span className="match-phase-bar-label">{Math.round(pct)}%</span>
      </div>

      {index > 0 && !done && (
        <p className="match-phase-eta">
          Est. remaining:{" "}
          {etaSec < 60 ? `~${etaSec}s` : `~${Math.ceil(etaSec / 60)}m`}
        </p>
      )}

      <div className="match-company-list">
        {sortedCompanies.map(([company, state]) => {
          const isDone = state.done >= state.total;
          const isFetching = !isDone && state.done > 0;
          return (
            <div key={company} className="match-company-row">
              <span className="match-company-name">{company}</span>
              <span className={`match-company-status ${isDone ? "done" : isFetching ? "active" : "waiting"}`}>
                {isDone ? `✓ ${state.done}/${state.total}` : isFetching ? `⟳ ${state.done}/${state.total}` : "waiting"}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Phase 3b → 4: transition ──────────────────────────────────────────────────

function FetchComplete({ fetchStats, approvedJobs, onStartScoring, onBack }) {
  const { withDescription = 0, withoutDescription = 0 } = fetchStats;
  const total = withDescription + withoutDescription;
  return (
    <div className="page match-phase-wrap">
      <h1 className="page-title">Ready to score</h1>
      <p className="page-sub">
        {total.toLocaleString()} jobs ready · {withDescription.toLocaleString()} with full description
        {withoutDescription > 0 ? `, ${withoutDescription.toLocaleString()} title-only` : ""}
      </p>
      {withoutDescription > 0 && (
        <p className="match-phase-note" style={{ marginTop: 8 }}>
          Jobs without descriptions will be scored on title, department, and company only, and flagged in results.
        </p>
      )}
      <div className="match-scope-actions" style={{ marginTop: 24 }}>
        <button className="tb-btn" onClick={onBack}>← Back</button>
        <button className="tb-btn primary" onClick={onStartScoring}>Score {total} jobs →</button>
      </div>
    </div>
  );
}

// ── Phase 4: scoring ──────────────────────────────────────────────────────────

function ScoringProgress({ jobs, scope, profile, onComplete, onError }) {
  const total = jobs.length;
  const totalBatches = Math.ceil(total / 15);
  const [batchIndex, setBatchIndex] = useState(0);
  const [results, setResults] = useState([]);

  useEffect(() => {
    const ac = new AbortController();

    async function run() {
      const res = await fetch("/api/match/score", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobIds: jobs.map((j) => j.id), scope, profile }),
        signal: ac.signal,
      });

      if (!res.ok) {
        onError("Scoring failed — try again");
        return;
      }

      await readSSE(res, (event) => {
        if (event.type === "batch_done") {
          setBatchIndex(event.batchIndex);
          setResults(event.results);
        } else if (event.type === "done") {
          onComplete(event.results);
        }
      });
    }

    run().catch((err) => {
      if (err.name !== "AbortError") onError("Something went wrong");
    });

    return () => ac.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pct = totalBatches > 0 ? (batchIndex / totalBatches) * 100 : 0;

  // Show top results as they arrive, sorted by score
  const topSoFar = [...results].sort((a, b) => b.score - a.score).slice(0, 5);

  return (
    <div className="page match-phase-wrap">
      <h1 className="page-title">Scoring jobs</h1>
      <p className="page-sub">Batch {batchIndex} / {totalBatches}</p>

      <div className="match-phase-bar-wrap">
        <div className="match-phase-bar">
          <div className={`match-phase-bar-fill running`} style={{ width: `${pct}%` }} />
        </div>
        <span className="match-phase-bar-label">{Math.round(pct)}%</span>
      </div>

      {topSoFar.length > 0 && (
        <div className="match-scoring-preview">
          <p className="match-scoring-preview-head">Top matches so far</p>
          {topSoFar.map((r) => (
            <div key={r.id} className="match-scoring-preview-row">
              <span className={`match-score-badge ${r.score >= 80 ? "great" : r.score >= 60 ? "good" : "ok"}`}>
                {r.score}
              </span>
              <span className="match-scoring-preview-title">{r.title}</span>
              <span className="match-scoring-preview-company">{r.company}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Phase 4: results ──────────────────────────────────────────────────────────

function ScoreBar({ score }) {
  const cls = score >= 80 ? "great" : score >= 60 ? "good" : score >= 40 ? "ok" : "low";
  return (
    <div className="match-score-bar-wrap">
      <div className="match-score-bar">
        <div className={`match-score-bar-fill ${cls}`} style={{ width: `${score}%` }} />
      </div>
      <span className={`match-score-num ${cls}`}>{score}</span>
    </div>
  );
}

function ScoringResults({ results, onBack, onClear }) {
  const [expanded, setExpanded] = useState(null);
  const [filter, setFilter] = useState("all");

  // Save on mount — catches results from a completed scoring run that predates auto-save
  useEffect(() => {
    if (results.length === 0) return;
    fetch("/api/match/results", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ results }),
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sorted = [...results].sort((a, b) => b.score - a.score);
  const filtered = filter === "all" ? sorted
    : filter === "great" ? sorted.filter((r) => r.score >= 80)
    : filter === "good" ? sorted.filter((r) => r.score >= 60 && r.score < 80)
    : sorted.filter((r) => r.score < 60);

  const withoutDesc = results.filter((r) => r.scored_without_description).length;

  return (
    <div className="page match-scoring-results">
      <div className="match-score-header">
        <div>
          <h1 className="page-title">Match results</h1>
          <p className="page-sub">
            {results.length} jobs scored
            {withoutDesc > 0 ? ` · ${withoutDesc} title-only` : ""}
          </p>
        </div>
        <span className="match-saved-pill">✓ Saved</span>
      </div>

      <div className="match-score-filters">
        {[["all", "All"], ["great", "80+"], ["good", "60–79"], ["low", "<60"]].map(([v, label]) => (
          <button
            key={v}
            className={`match-score-filter${filter === v ? " active" : ""}`}
            onClick={() => setFilter(v)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="match-score-list">
        {filtered.map((r) => (
          <div
            key={r.id}
            className={`match-score-row${expanded === r.id ? " expanded" : ""}`}
            onClick={() => setExpanded(expanded === r.id ? null : r.id)}
          >
            <div className="match-score-row-main">
              <ScoreBar score={r.score} />
              <div className="match-score-row-info">
                <span className="match-score-title">{r.title}</span>
                <span className="match-score-company">{r.company}</span>
                {r.scored_without_description && (
                  <span className="match-score-no-desc" title="Scored on title and company only">title-only</span>
                )}
              </div>
              <a
                href={r.url}
                target="_blank"
                rel="noopener noreferrer"
                className="match-score-link"
                onClick={(e) => e.stopPropagation()}
              >
                Apply ↗
              </a>
            </div>

            {expanded === r.id && (
              <div className="match-score-detail">
                <p className="match-score-summary">{r.summary}</p>
                {r.pros.length > 0 && (
                  <ul className="match-score-pros">
                    {r.pros.map((p, i) => <li key={i}>{p}</li>)}
                  </ul>
                )}
                {r.cons.length > 0 && (
                  <ul className="match-score-cons">
                    {r.cons.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                )}
                {r.scored_without_description && (
                  <p className="match-score-no-desc-note">
                    ⚠ Scored on title, department, and company only — description was not available.
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="match-scope-actions" style={{ marginTop: 24 }}>
        <button className="tb-btn" onClick={onBack}>← New search</button>
        {onClear && (
          <button className="tb-btn" style={{ color: "var(--bad)" }} onClick={onClear}>
            Clear results
          </button>
        )}
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

const PHASE_CRUMBS = {
  results: ["Workspace", "Match", "Results"],
  screening: ["Workspace", "Match", "Screening"],
  checkpoint: ["Workspace", "Match", "Checkpoint"],
  fetching: ["Workspace", "Match", "Fetching"],
  complete: ["Workspace", "Match", "Ready to Score"],
  scoring: ["Workspace", "Match", "Scoring"],
  scored: ["Workspace", "Match", "Results"],
};

export function MatchPage({ profile, loading, onTabChange }) {
  const [apiMessages, setApiMessages] = useState([]);
  const [uiMessages, setUiMessages] = useState([]);
  const [input, setInput] = useState("");
  const [typing, setTyping] = useState(false);
  const [scope, setScope] = useState(null);
  const [editingScope, setEditingScope] = useState(false);
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [chatStarted, setChatStarted] = useState(false);
  const [pendingSelection, setPendingSelection] = useState(new Set());

  // Phase state
  const [phase, setPhase] = useState("results");
  const [screeningKept, setScreeningKept] = useState([]);
  const [screeningSkipped, setScreeningSkipped] = useState([]);
  const [approvedJobs, setApprovedJobs] = useState([]);
  const [fetchStats, setFetchStats] = useState(null);
  const [scoringResults, setScoringResults] = useState([]);

  // Load saved results on mount so they survive navigation
  useEffect(() => {
    fetch("/api/match/results")
      .then((r) => r.json())
      .then(({ results }) => {
        if (results && results.length > 0) {
          setScoringResults(results);
          setPhase("scored");
        }
      })
      .catch(() => {});
  }, []);

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [uiMessages, typing]);

  const callAPI = useCallback(
    async (messages) => {
      const res = await fetch("/api/match/scope", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages, profile }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "API error");
      }
      return res.json();
    },
    [profile],
  );

  useEffect(() => {
    if (!profile || chatStarted) return;
    setChatStarted(true);
    setTyping(true);
    setError("");

    const initialMessages = [INITIAL_TRIGGER];
    callAPI(initialMessages)
      .then((data) => {
        if (data.done && data.scope) {
          setScope(data.scope);
        } else {
          const assistantMsg = {
            role: "assistant",
            content: data.message,
            choices: data.choices || [],
            multiSelect: data.multiSelect || false,
          };
          setApiMessages([...initialMessages, { role: "assistant", content: data.message }]);
          setUiMessages([assistantMsg]);
        }
      })
      .catch((err) => setError(err.message || "Something went wrong."))
      .finally(() => {
        setTyping(false);
        inputRef.current?.focus();
      });
  }, [profile, chatStarted, callAPI]);

  async function sendMessage(text) {
    const trimmed = text?.trim();
    if (!trimmed || typing) return;
    setInput("");
    setPendingSelection(new Set());

    const userApiMsg = { role: "user", content: trimmed };
    const nextApiMessages = [...apiMessages, userApiMsg];
    setApiMessages(nextApiMessages);
    setUiMessages((prev) => [...prev, { role: "user", content: trimmed }]);
    setTyping(true);
    setError("");

    try {
      const data = await callAPI(nextApiMessages);
      if (data.done && data.scope) {
        setScope(data.scope);
      } else {
        const assistantMsg = {
          role: "assistant",
          content: data.message,
          choices: data.choices || [],
          multiSelect: data.multiSelect || false,
        };
        setApiMessages((prev) => [...prev, { role: "assistant", content: data.message }]);
        setUiMessages((prev) => [...prev, assistantMsg]);
      }
    } catch (err) {
      setError(err.message || "Something went wrong.");
    } finally {
      setTyping(false);
      inputRef.current?.focus();
    }
  }

  function handleChipClick(choice) {
    if (choice === "Other" || choice === "Other / I'll type it") {
      inputRef.current?.focus();
      return;
    }
    sendMessage(choice);
  }

  function togglePending(choice) {
    setPendingSelection((prev) => {
      const next = new Set(prev);
      next.has(choice) ? next.delete(choice) : next.add(choice);
      return next;
    });
  }

  function handleMultiContinue() {
    if (pendingSelection.size === 0) return;
    sendMessage([...pendingSelection].join(", "));
  }

  function handleStartOver() {
    setScope(null);
    setResults(null);
    setPhase("results");
    setScreeningKept([]);
    setScreeningSkipped([]);
    setApprovedJobs([]);
    setFetchResult(null);
    setUiMessages([]);
    setApiMessages([]);
    setChatStarted(false);
    setEditingScope(false);
    setError("");
    setInput("");
    setPendingSelection(new Set());
  }

  async function handleFindJobs(scopeOverride) {
    setSearching(true);
    const payload = scopeOverride ?? scope;
    try {
      const res = await fetch("/api/match/candidates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Search failed");
      const data = await res.json();
      setResults(data);
      setPhase("results");
    } catch {
      setToast("Search failed — try again");
      setTimeout(() => setToast(""), 3000);
    } finally {
      setSearching(false);
    }
  }

  async function handleRefine(newScope) {
    setScope(newScope);
    await handleFindJobs(newScope);
  }

  function handleStartScreening() {
    setPhase("screening");
  }

  function handleScreeningComplete(kept, skipped) {
    setScreeningKept(kept);
    setScreeningSkipped(skipped);
    setPhase("checkpoint");
  }

  function handleApprove(jobs) {
    setApprovedJobs(jobs);
    setPhase("fetching");
  }

  function handleFetchComplete(stats) {
    setFetchStats(stats);
    setPhase("complete");
  }

  function handleStartScoring() {
    setPhase("scoring");
  }

  function handleScoringComplete(results) {
    setScoringResults(results);
    setPhase("scored");
    // Auto-save to DB so results survive navigation
    fetch("/api/match/results", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ results, scope }),
    }).catch(() => {});
  }

  function handlePhaseError(msg) {
    setPhase("results");
    setToast(msg);
    setTimeout(() => setToast(""), 4000);
  }

  // ── Render ──

  if (loading) {
    return (
      <>
        <Topbar crumbs={["Workspace", "Match"]} />
        <div className="page">
          <p className="page-sub mono">Loading…</p>
        </div>
      </>
    );
  }

  if (!profile) {
    return (
      <>
        <Topbar crumbs={["Workspace", "Match"]} />
        <div className="page">
          <div className="match-locked">
            <div className="match-locked-icon">
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="4.5" y="9" width="11" height="8.5" rx="1.5" />
                <path d="M7 9V6.5a3 3 0 0 1 6 0V9" />
              </svg>
            </div>
            <div className="match-locked-title">Build your profile first</div>
            <div className="match-locked-sub">
              Match needs your candidate profile to scope your search.
            </div>
            <button className="tb-btn primary" onClick={() => onTabChange("profile")}>
              Go to Profile →
            </button>
          </div>
        </div>
      </>
    );
  }

  if (scope && editingScope) {
    return (
      <>
        <Topbar crumbs={["Workspace", "Match", "Edit Scope"]} />
        <ScopeEditor
          scope={scope}
          onSave={(newScope) => {
            setScope(newScope);
            setEditingScope(false);
          }}
          onCancel={() => setEditingScope(false)}
        />
      </>
    );
  }

  if (phase === "scored" && scoringResults.length > 0) {
    return (
      <>
        <Topbar crumbs={PHASE_CRUMBS.scored} />
        <ScoringResults
          results={scoringResults}
          onBack={() => setPhase("results")}
          onClear={() => {
            fetch("/api/match/results", { method: "DELETE" }).catch(() => {});
            setScoringResults([]);
            setPhase("results");
          }}
        />
        {toast && <div className="match-toast">{toast}</div>}
      </>
    );
  }

  if (scope && results) {
    let content;

    if (phase === "screening") {
      content = (
        <ScreeningProgress
          jobIds={results.jobIds}
          scope={scope}
          profile={profile}
          onComplete={handleScreeningComplete}
          onError={handlePhaseError}
        />
      );
    } else if (phase === "checkpoint") {
      content = (
        <CheckpointView
          kept={screeningKept}
          skipped={screeningSkipped}
          onBack={() => setPhase("results")}
          onApprove={handleApprove}
        />
      );
    } else if (phase === "fetching") {
      content = (
        <FetchingProgress
          jobs={approvedJobs}
          onComplete={handleFetchComplete}
          onError={handlePhaseError}
        />
      );
    } else if (phase === "complete") {
      content = (
        <FetchComplete
          fetchStats={fetchStats}
          approvedJobs={approvedJobs}
          onStartScoring={handleStartScoring}
          onBack={() => setPhase("results")}
        />
      );
    } else if (phase === "scoring") {
      content = (
        <ScoringProgress
          jobs={approvedJobs}
          scope={scope}
          profile={profile}
          onComplete={handleScoringComplete}
          onError={handlePhaseError}
        />
      );
    } else {
      content = (
        <ResultsPreview
          scope={scope}
          results={results}
          onBack={() => { setResults(null); setPhase("results"); }}
          onStartScreening={handleStartScreening}
          onRefine={handleRefine}
          searching={searching}
        />
      );
    }

    return (
      <>
        <Topbar crumbs={PHASE_CRUMBS[phase] ?? PHASE_CRUMBS.results} />
        {content}
        {toast && <div className="match-toast">{toast}</div>}
      </>
    );
  }

  if (scope) {
    return (
      <>
        <Topbar crumbs={["Workspace", "Match", "Scope"]} />
        <ScopeConfirmation
          scope={scope}
          onEdit={() => setEditingScope(true)}
          onFindJobs={() => handleFindJobs()}
          searching={searching}
        />
        {toast && <div className="match-toast">{toast}</div>}
      </>
    );
  }

  // Chat view
  const lastMsg = uiMessages[uiMessages.length - 1];
  const showChoices = !typing && lastMsg?.role === "assistant" && lastMsg?.choices?.length > 0;
  const isMultiSelect = lastMsg?.multiSelect;

  return (
    <>
      <Topbar crumbs={["Workspace", "Match"]} />
      <div className="match-shell">
        <div className="match-header">
          <div className="match-header-title">Let&apos;s find your next role</div>
          <div className="match-header-sub">Answer a few questions to scope your search</div>
        </div>

        <div className="match-messages">
          {uiMessages.map((msg, i) => (
            <div key={i} className={`match-msg ${msg.role}`}>
              <div className="match-bubble">{msg.content}</div>
            </div>
          ))}
          {typing && <TypingIndicator />}
          {showChoices && (
            <div className="match-choices">
              {lastMsg.choices.map((choice) => (
                <button
                  key={choice}
                  className={`match-chip${isMultiSelect && pendingSelection.has(choice) ? " selected" : ""}`}
                  onClick={() =>
                    isMultiSelect ? togglePending(choice) : handleChipClick(choice)
                  }
                >
                  {choice}
                </button>
              ))}
              {isMultiSelect && pendingSelection.size > 0 && (
                <button
                  className="tb-btn primary match-chip-continue"
                  onClick={handleMultiContinue}
                >
                  Continue →
                </button>
              )}
            </div>
          )}
          {error && (
            <div className="match-error">
              {error}
              <button
                className="rz-add-link"
                onClick={() => setError("")}
                style={{ marginLeft: 10 }}
              >
                Dismiss
              </button>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="match-input-area">
          <input
            ref={inputRef}
            className="match-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendMessage(input);
              }
            }}
            placeholder={typing ? "Waiting for response…" : "Or type a custom answer…"}
            disabled={typing}
          />
          <button
            className="tb-btn primary"
            onClick={() => sendMessage(input)}
            disabled={typing || !input.trim()}
            style={{ height: 40, padding: "0 18px", flexShrink: 0 }}
          >
            Send
          </button>
        </div>
      </div>
      {toast && <div className="match-toast">{toast}</div>}
    </>
  );
}
