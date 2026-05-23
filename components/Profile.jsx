"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Topbar } from "./Topbar";
import { ProfileEditor } from "./ProfileEditor";
import { initials } from "@/lib/profile-shape";

const Icon = ({ children, className = "" }) => (
  <svg className={"ui-icon " + className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    {children}
  </svg>
);

const IconCheck = () => (
  <Icon><path d="M4.5 10.4 8.1 14 15.5 6" /></Icon>
);
const IconGithub = () => (
  <Icon className="filled-icon">
    <path d="M10 3.2c-3.6 0-6.5 2.8-6.5 6.3 0 2.8 1.8 5.2 4.4 6 .3.1.5-.1.5-.4v-1.4c-1.8.4-2.2-.7-2.2-.7-.3-.7-.7-.9-.7-.9-.6-.4 0-.4 0-.4.7.1 1 .7 1 .7.6 1 1.6.7 2 .5.1-.4.2-.7.4-.9-1.4-.2-2.9-.7-2.9-3.1 0-.7.3-1.3.7-1.8-.1-.2-.3-.9.1-1.8 0 0 .6-.2 1.9.7.5-.2 1.1-.2 1.7-.2s1.2.1 1.7.2c1.3-.9 1.9-.7 1.9-.7.4.9.2 1.6.1 1.8.4.5.7 1.1.7 1.8 0 2.4-1.5 2.9-2.9 3.1.2.2.4.6.4 1.2v1.9c0 .3.2.5.5.4 2.6-.8 4.4-3.2 4.4-6 0-3.5-2.9-6.3-6.5-6.3Z" />
  </Icon>
);
const IconLinkedIn = () => (
  <Icon><path d="M4.2 8.2v7.1M4.2 5.7v.1M8.1 15.3V8.2M8.1 11.4c0-2 1.1-3.4 3.1-3.4 1.9 0 2.8 1.2 2.8 3.3v4" /></Icon>
);
const IconPortfolio = () => (
  <Icon><path d="M4 6.2h12v9H4v-9ZM7.1 6.2V5.1c0-.8.5-1.2 1.3-1.2h3.2c.8 0 1.3.4 1.3 1.2v1.1M4 10h12" /></Icon>
);
const IconUpload = () => (
  <Icon><path d="M10 14V4.8M6.7 8.1 10 4.8l3.3 3.3M4.6 14.8v.7c0 .8.5 1.2 1.3 1.2h8.2c.8 0 1.3-.4 1.3-1.2v-.7" /></Icon>
);
const IconCode = () => (
  <Icon><path d="M7.2 5.4 3.4 10l3.8 4.6M12.8 5.4l3.8 4.6-3.8 4.6M11.2 4.6 8.8 15.4" /></Icon>
);
const IconWork = () => (
  <Icon><path d="M4 6.4h12v9H4v-9ZM7.4 6.4V5.2c0-.8.5-1.2 1.3-1.2h2.6c.8 0 1.3.4 1.3 1.2v1.2M4 10h12" /></Icon>
);
const IconProject = () => (
  <Icon><path d="M4 5.2h5l1.5 1.7H16v8H4v-9.7ZM4 8h12" /></Icon>
);
const IconSchool = () => (
  <Icon><path d="M3.2 7.4 10 4l6.8 3.4L10 10.8 3.2 7.4ZM6 9.2v3.4c1.1.9 2.4 1.3 4 1.3s2.9-.4 4-1.3V9.2" /></Icon>
);
const IconSignal = () => (
  <Icon><path d="M4.2 13.8h2.2M4.2 10h5M4.2 6.2h8.1M13.8 13.8h2M12.2 10h3.6M14.8 6.2h1" /></Icon>
);

function ToggleList({ values, limit = 18, className = "skill-row", renderItem }) {
  const [expanded, setExpanded] = useState(false);
  const list = Array.isArray(values) ? values : [];
  const visible = expanded ? list : list.slice(0, limit);
  if (list.length === 0) return null;
  return (
    <>
      <div className={className}>
        {visible.map(renderItem)}
      </div>
      {list.length > limit && (
        <button className="inline-more" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show less" : `Show ${list.length - limit} more`}
        </button>
      )}
    </>
  );
}

export function ProfilePage({ profile, loading, onProfileSaved }) {
  // When set, we're reviewing an enriched/edited profile in the editor.
  const [editing, setEditing] = useState(null);

  if (editing) {
    return (
      <>
        <Topbar crumbs={["Workspace", "Profile", "Review"]} actions={null} />
        <div className="page">
          {editing.warnings?.length > 0 && <WarningList warnings={editing.warnings} />}
          <ProfileEditor
            initialProfile={editing.profile}
            title={editing.title}
            subtitle={editing.subtitle}
            cancelLabel="Cancel"
            onCancel={() => setEditing(null)}
            onSaved={(saved) => {
              onProfileSaved?.(saved);
              setEditing(null);
            }}
          />
        </div>
      </>
    );
  }

  if (loading) {
    return (
      <>
        <Topbar crumbs={["Workspace", "Profile"]} actions={null} />
        <div className="page"><p className="page-sub mono">Loading profile…</p></div>
      </>
    );
  }

  if (!profile) {
    return (
      <>
        <Topbar
          crumbs={["Workspace", "Profile"]}
          actions={<Link href="/resume" className="tb-btn primary">Import résumé</Link>}
        />
        <div className="page">
          <div className="page-head">
            <div>
              <h1 className="page-title">No profile yet</h1>
              <p className="page-sub">Import a résumé and we'll build your candidate profile from it.</p>
            </div>
          </div>
          <Link href="/resume" className="empty-state" style={{ display: "block", textDecoration: "none" }}>
            // import a résumé to get started →
          </Link>
        </div>
      </>
    );
  }

  const clearProfile = async () => {
    if (!window.confirm("Clear your saved profile? This deletes data/profile.json and can't be undone.")) return;
    try {
      const res = await fetch("/api/profile", { method: "DELETE" });
      if (res.ok) onProfileSaved?.(null);
    } catch {
      /* ignore — the user can retry */
    }
  };

  const p = profile;
  const heroDomains = p.domains.slice(0, 5);
  const connectedSources = [
    p.githubUsername && "GitHub",
    p.linkedinExported && "LinkedIn",
    p.portfolioUrl && "Portfolio",
  ].filter(Boolean);
  return (
    <>
      <Topbar
        crumbs={["Workspace", "Profile", p.name || "Candidate"]}
        actions={<Link href="/resume" className="tb-btn">Re-import résumé</Link>}
      />
      <div className="page profile-page profile-overhaul" data-screen-label="02 Profile">
        <section className="profile-hero">
          <div className="profile-hero-main">
            <div className="profile-identity">
              <div className="profile-avatar">{initials(p.name)}</div>
              <div className="profile-id">
                <div className="profile-kicker mono">Candidate profile</div>
                <h1 className="profile-name">{p.name || "Unnamed candidate"}</h1>
                <div className="profile-role">{p.title || "Untitled candidate"}</div>
              </div>
            </div>

            {p.summary && <p className="profile-summary">{p.summary}</p>}

            <div className="profile-meta-line">
              <span className="profile-seniority mono">{p.seniority}</span>
              {heroDomains.length > 0 && <span>{heroDomains.join(" / ")}</span>}
            </div>
          </div>

          <div className="profile-hero-side">
            <div className="profile-ready"><IconCheck />Open to matches</div>
            <div className="profile-stat-grid">
              <ProfileStat label="Experience" value={p.experience.length} />
              <ProfileStat label="Skills" value={p.skills.length} />
              <ProfileStat label="Projects" value={p.projects.length} />
              <ProfileStat label="Sources" value={connectedSources.length} />
            </div>
          </div>
        </section>

        <div className="profile-layout">
          <main className="profile-content">
            <section className="profile-section profile-section-split">
              <div className="profile-section-head">
                <span className="profile-section-icon"><IconCode /></span>
                <div>
                  <h2>Expertise</h2>
                  <p>{p.skills.length} skills tracked from resume and connected sources.</p>
                </div>
              </div>
              <ToggleList
                values={p.skills}
                limit={14}
                className="expertise-grid"
                renderItem={(s) => <span className="expertise-item" key={s}>{s}</span>}
              />
            </section>

            {p.strengths.length > 0 && (
              <section className="profile-section evidence-section">
                <div className="profile-section-head">
                  <span className="profile-section-icon"><IconSignal /></span>
                  <div>
                    <h2>Evidence</h2>
                    <p>Calibrated signals from connected work, not just keyword matches.</p>
                  </div>
                </div>
                <div className="evidence-grid">
                  {p.strengths.map((s, i) => (
                    <div className="evidence-card" key={i}>
                      <div className="evidence-card-head">
                        <span>{s.skill}</span>
                        <span className={"evidence-level mono " + s.level}>{s.level}</span>
                      </div>
                      {s.evidence && <p>{s.evidence}</p>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {p.github && p.github.weeks.length > 0 && (
              <section className="profile-section activity-section">
                <div className="profile-section-head">
                  <span className="profile-section-icon"><IconGithub /></span>
                  <div>
                    <h2>GitHub activity</h2>
                    <p>{p.github.contributions != null ? `${p.github.contributions} contributions over the last year.` : "Contribution history from connected GitHub."}</p>
                  </div>
                </div>
                <ContribGraph weeks={p.github.weeks} />
              </section>
            )}

            {p.experience.length > 0 && (
              <section className="profile-section career-section">
                <div className="profile-section-head">
                  <span className="profile-section-icon"><IconWork /></span>
                  <div>
                    <h2>Experience</h2>
                    <p>Roles and impact, ordered from most recent.</p>
                  </div>
                </div>
                <div className="career-list">
                  {p.experience.map((e, i) => (
                    <article key={i} className="career-item">
                      <div className="career-date mono">{e.duration || "No dates"}</div>
                      <div className="career-body">
                        <h3>{e.role || "Role"}</h3>
                        {e.company && <div className="career-company">{e.company}</div>}
                        {e.highlights.length > 0 && (
                          <ul className="career-highlights">
                            {e.highlights.map((h, j) => <li key={j}>{h}</li>)}
                          </ul>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            <div className="profile-secondary-grid">
              {p.projects.length > 0 && (
                <section className="profile-section">
                  <div className="profile-section-head compact">
                    <span className="profile-section-icon"><IconProject /></span>
                    <div>
                      <h2>Projects</h2>
                      <p>{p.projects.length} selected builds.</p>
                    </div>
                  </div>
                  <div className="project-list">
                    {p.projects.map((pr, i) => (
                      <article className="project-item" key={i}>
                        <h3>{pr.name}</h3>
                        <p>{pr.description}</p>
                        {pr.tech.length > 0 && (
                          <div className="project-tech">
                            {pr.tech.slice(0, 5).map((t) => <span key={t}>{t}</span>)}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                </section>
              )}

              {p.education.length > 0 && (
                <section className="profile-section">
                  <div className="profile-section-head compact">
                    <span className="profile-section-icon"><IconSchool /></span>
                    <div>
                      <h2>Education</h2>
                      <p>{p.education.length} credential{p.education.length === 1 ? "" : "s"}.</p>
                    </div>
                  </div>
                  <div className="education-list">
                    {p.education.map((ed, i) => (
                      <article className="education-item" key={i}>
                        <h3>{ed.degree || "Degree"}</h3>
                        <div>{ed.school}</div>
                        {ed.year && <span className="mono">{ed.year}</span>}
                      </article>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </main>

          <aside className="profile-side">
            <ImproveSection
              profile={p}
              onEnriched={(enriched, meta) =>
                setEditing({
                  profile: enriched,
                  title: "Review enriched profile",
                  subtitle: meta.subtitle,
                  warnings: meta.warnings || [],
                })
              }
            />

            {connectedSources.length > 0 && (
              <div className="profile-side-card">
                <h3>Connected sources</h3>
                <div className="source-summary">
                  {connectedSources.map((source) => <span key={source}>{source}</span>)}
                </div>
              </div>
            )}

            {p.domains.length > 0 && (
              <div className="profile-side-card">
                <h3>Domains</h3>
                <ToggleList
                  values={p.domains}
                  limit={8}
                  className="domain-list"
                  renderItem={(d) => <span key={d}>{d}</span>}
                />
              </div>
            )}

            <button className="prof-clear" onClick={clearProfile}>
              Clear profile <span className="mono">(testing)</span>
            </button>
          </aside>
        </div>
      </div>
    </>
  );
}

function ProfileStat({ label, value }) {
  return (
    <div className="profile-stat">
      <span className="profile-stat-value mono">{value}</span>
      <span className="profile-stat-label">{label}</span>
    </div>
  );
}

// ---------- "Improve your profile" right-rail section ----------

function ImproveSection({ profile, onEnriched }) {
  return (
    <div className="aside-card">
      <h3 className="section-title" style={{ margin: "0 0 12px" }}>Improve your profile</h3>
      <div className="src-list">
        <GitHubSource profile={profile} onEnriched={onEnriched} />
        <LinkedInSource profile={profile} onEnriched={onEnriched} />
        <PortfolioSource profile={profile} onEnriched={onEnriched} />
      </div>
    </div>
  );
}

function WarningList({ warnings }) {
  return (
    <div className="rz-warn" style={{ marginBottom: 16 }}>
      {warnings.map((warning, i) => <div key={i}>{warning}</div>)}
    </div>
  );
}

function SourceCard({ name, icon, statusKind, statusLabel, disabled, forceOpen, children }) {
  const [open, setOpen] = useState(false);
  const expanded = forceOpen || open;
  const actionLabel = forceOpen ? "Review" : expanded ? "Close" : statusKind === "on" ? "Manage" : "Add";

  return (
    <div className={"src-card" + (disabled ? " disabled" : "") + (expanded ? " open" : "")}>
      <button
        type="button"
        className="src-trigger"
        disabled={disabled}
        aria-expanded={expanded}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="src-mark">{icon}</span>
        <span className="src-labels">
          <span className="src-name">{name}</span>
          <span className={"src-status " + statusKind}>{statusLabel}</span>
        </span>
        <span className="src-action mono">{actionLabel}</span>
      </button>
      {expanded && <div className="src-body">{children}</div>}
    </div>
  );
}

function GitHubSource({ profile, onEnriched }) {
  const connected = Boolean(profile.githubUsername);
  const [username, setUsername] = useState(profile.githubUsername || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const connect = async (name) => {
    const u = (name || "").trim().replace(/^@/, "");
    if (!u) { setError("Enter a GitHub username."); return; }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: u, profile }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Failed to connect GitHub.");
        return;
      }
      onEnriched(json.profile, { subtitle: `enriched from GitHub @${u} · review and save` });
    } catch {
      setError("Failed to connect GitHub.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SourceCard
      name="GitHub"
      icon={<IconGithub />}
      statusKind={connected ? "on" : "off"}
      statusLabel={connected ? "Connected" : "Not connected"}
      forceOpen={busy || Boolean(error)}
    >
      {connected ? (
        <div className="src-connected">
          <span className="mono">@{profile.githubUsername}</span>
          <button className="rz-add-link" disabled={busy} onClick={() => connect(profile.githubUsername)}>
            {busy ? "Analyzing GitHub…" : "Re-analyze"}
          </button>
        </div>
      ) : (
        <div className="src-form">
          <div className="src-input-row">
            <span className="src-at mono">@</span>
            <input
              className="rz-input"
              placeholder="github-username"
              value={username}
              disabled={busy}
              onChange={(e) => setUsername(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") connect(username); }}
            />
          </div>
          <button className="tb-btn primary src-connect" disabled={busy} onClick={() => connect(username)}>
            {busy ? "Analyzing GitHub…" : <><IconUpload />Connect</>}
          </button>
        </div>
      )}
      {error && <div className="src-error">{error}</div>}
    </SourceCard>
  );
}

function LinkedInSource({ profile, onEnriched }) {
  const connected = Boolean(profile.linkedinExported);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [warnings, setWarnings] = useState([]);
  const [profileText, setProfileText] = useState("");
  const [showPaste, setShowPaste] = useState(!connected);
  const inputRef = useRef(null);

  const finish = (json, subtitle, nextWarnings) => {
    onEnriched(json.profile, {
      subtitle,
      warnings: nextWarnings,
    });
  };

  const analyzeZip = async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setError("Upload the .zip file LinkedIn emailed to you.");
      setWarnings([]);
      return;
    }

    setBusy(true);
    setError("");
    setWarnings([]);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("profile", JSON.stringify(profile));

      const res = await fetch("/api/linkedin", { method: "POST", body: form });
      const json = await res.json().catch(() => ({}));
      const nextWarnings = Array.isArray(json?.warnings) ? json.warnings : [];
      if (!res.ok) {
        setError(json?.error || "Failed to analyze LinkedIn export.");
        setWarnings(nextWarnings);
        return;
      }
      finish(json, `enriched from LinkedIn export ${file.name} · review and save`, nextWarnings);
    } catch {
      setError("Failed to analyze LinkedIn export.");
    } finally {
      setBusy(false);
    }
  };

  const analyzePaste = async () => {
    const text = profileText.trim();
    if (text.length < 80) {
      setError("Paste your expanded LinkedIn profile text before analyzing.");
      setWarnings([]);
      return;
    }

    setBusy(true);
    setError("");
    setWarnings([]);
    try {
      const res = await fetch("/api/linkedin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileText: text, profile }),
      });
      const json = await res.json().catch(() => ({}));
      const nextWarnings = Array.isArray(json?.warnings) ? json.warnings : [];
      if (!res.ok) {
        setError(json?.error || "Failed to analyze pasted LinkedIn profile.");
        setWarnings(nextWarnings);
        return;
      }
      finish(json, "enriched from pasted LinkedIn profile · review and save", nextWarnings);
    } catch {
      setError("Failed to analyze pasted LinkedIn profile.");
    } finally {
      setBusy(false);
    }
  };

  const onFileChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    analyzeZip(file);
  };

  return (
    <SourceCard
      name="LinkedIn"
      icon={<IconLinkedIn />}
      statusKind={connected ? "on" : "off"}
      statusLabel={connected ? "Connected · LinkedIn" : "Not connected"}
      forceOpen={busy || Boolean(error) || warnings.length > 0}
    >
      <input ref={inputRef} type="file" accept=".zip" hidden disabled={busy} onChange={onFileChange} />
      {connected ? (
        <>
          <div className="src-connected">
            <span className="mono">LinkedIn profile</span>
            <div className="src-actions">
              <button className="rz-add-link" disabled={busy} onClick={() => setShowPaste((v) => !v)}>
                {showPaste ? "Hide paste" : "Paste update"}
              </button>
              <button className="rz-add-link" disabled={busy} onClick={() => inputRef.current?.click()}>
                {busy ? "Analyzing LinkedIn…" : "Upload zip"}
              </button>
            </div>
          </div>
          {showPaste && <LinkedInPasteForm busy={busy} profileText={profileText} setProfileText={setProfileText} analyzePaste={analyzePaste} />}
        </>
      ) : (
        <div className="src-form">
          <div className="src-note">
            Best result: open your LinkedIn profile, click Show all in Experience, Education, Skills, and Organizations, then copy the visible profile text here.
          </div>
          <textarea
            className="rz-textarea src-paste"
            rows={5}
            placeholder="Paste expanded LinkedIn profile text…"
            value={profileText}
            disabled={busy}
            onChange={(e) => setProfileText(e.target.value)}
          />
          <button className="tb-btn primary src-connect" disabled={busy} onClick={analyzePaste}>
            {busy ? "Analyzing LinkedIn…" : <><IconUpload />Analyze pasted profile</>}
          </button>
          <div className="src-divider mono">or use the limited data export</div>
          <ol className="src-steps">
            <li>
              Open LinkedIn's <a className="src-link" href="https://www.linkedin.com/mypreferences/d/download-my-data" target="_blank" rel="noreferrer">Download my data</a> page
              <span className="src-muted"> (under <a className="src-link" href="https://www.linkedin.com/mypreferences/d/categories/privacy" target="_blank" rel="noreferrer">Data Privacy</a>)</span>
            </li>
            <li>Select 'Want something in particular? Select the data files you're most interested in'</li>
            <li>Check: Profile. Recommendations is optional, but useful if you have any</li>
            <li>Request archive — LinkedIn emails you a download link in about 10 minutes</li>
          </ol>
          <button className="tb-btn primary src-connect" disabled={busy} onClick={() => inputRef.current?.click()}>
            {busy ? "Analyzing LinkedIn…" : <><IconUpload />Upload the zip file here</>}
          </button>
        </div>
      )}
      {error && <div className="src-error">{error}</div>}
      {warnings.length > 0 && (
        <div className="src-warnings">
          {warnings.map((warning, i) => <div key={i}>{warning}</div>)}
        </div>
      )}
    </SourceCard>
  );
}

function LinkedInPasteForm({ busy, profileText, setProfileText, analyzePaste }) {
  return (
    <div className="src-form">
      <textarea
        className="rz-textarea src-paste"
        rows={5}
        placeholder="Paste expanded LinkedIn profile text…"
        value={profileText}
        disabled={busy}
        onChange={(e) => setProfileText(e.target.value)}
      />
      <button className="tb-btn primary src-connect" disabled={busy} onClick={analyzePaste}>
        {busy ? "Analyzing LinkedIn…" : <><IconUpload />Analyze pasted profile</>}
      </button>
    </div>
  );
}

// "https://jane.dev/work" -> "jane.dev"
function urlDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function PortfolioSource({ profile, onEnriched }) {
  const connected = Boolean(profile.portfolioUrl);
  const [url, setUrl] = useState(profile.portfolioUrl || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const connect = async (value) => {
    let u = (value || "").trim();
    if (!u) { setError("Enter your portfolio URL."); return; }
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    if (!/^https:\/\//i.test(u)) { setError("Use an https:// URL."); return; }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: u, profile }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Failed to analyze portfolio.");
        return;
      }
      onEnriched(json.profile, { subtitle: `enriched from portfolio ${urlDomain(u)} · review and save` });
    } catch {
      setError("Failed to analyze portfolio.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SourceCard
      name="Portfolio"
      icon={<IconPortfolio />}
      statusKind={connected ? "on" : "off"}
      statusLabel={connected ? `Connected · ${urlDomain(profile.portfolioUrl)}` : "Not connected"}
      forceOpen={busy || Boolean(error)}
    >
      {connected ? (
        <div className="src-connected">
          <span className="mono">{urlDomain(profile.portfolioUrl)}</span>
          <button className="rz-add-link" disabled={busy} onClick={() => connect(profile.portfolioUrl)}>
            {busy ? "Analyzing portfolio…" : "Re-analyze"}
          </button>
        </div>
      ) : (
        <div className="src-form">
          <div className="src-input-row">
            <input
              className="rz-input"
              placeholder="https://your-portfolio.com"
              value={url}
              disabled={busy}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") connect(url); }}
            />
          </div>
          <button className="tb-btn primary src-connect" disabled={busy} onClick={() => connect(url)}>
            {busy ? "Analyzing portfolio…" : <><IconUpload />Connect</>}
          </button>
        </div>
      )}
      {error && <div className="src-error">{error}</div>}
    </SourceCard>
  );
}

// ---------- GitHub contribution graph ----------

function contribBucket(count) {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 5) return 2;
  if (count <= 9) return 3;
  return 4;
}

function ContribGraph({ weeks }) {
  return (
    <div className="contrib" role="img" aria-label="GitHub contribution graph for the last year">
      {weeks.map((week, wi) => (
        <div className="contrib-col" key={wi}>
          {week.map((d, di) => (
            <span key={di} className={"contrib-cell c" + contribBucket(d.count)} title={`${d.date}: ${d.count}`} />
          ))}
        </div>
      ))}
    </div>
  );
}

function StrengthMeter({ level }) {
  const filled = level === "strong" ? 3 : level === "growing" ? 2 : 1;
  return (
    <span className={"str-meter " + level}>
      {[0, 1, 2].map((i) => <span key={i} className={"str-seg" + (i < filled ? " on" : "")} />)}
    </span>
  );
}
