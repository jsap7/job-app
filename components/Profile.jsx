"use client";

import { useState } from "react";
import Link from "next/link";
import { Topbar } from "./Topbar";
import { ProfileEditor } from "./ProfileEditor";
import { initials } from "@/lib/profile-shape";

export function ProfilePage({ profile, loading, onProfileSaved }) {
  // When set, we're reviewing an enriched/edited profile in the editor.
  const [editing, setEditing] = useState(null);

  if (editing) {
    return (
      <>
        <Topbar crumbs={["Workspace", "Profile", "Review"]} actions={null} />
        <div className="page">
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
  return (
    <>
      <Topbar
        crumbs={["Workspace", "Profile", p.name || "Candidate"]}
        actions={<Link href="/resume" className="tb-btn">Re-import résumé</Link>}
      />
      <div className="page" data-screen-label="02 Profile">
        <div className="profile-head">
          <div className="profile-avatar">{initials(p.name)}</div>
          <div>
            <h1 className="profile-name">{p.name || "Unnamed candidate"}</h1>
            <div className="profile-role">{p.title}</div>
            <div className="profile-meta">
              <span className="seniority-pill mono">{p.seniority}</span>
              {p.domains.length > 0 && (
                <>
                  <span className="dot">·</span>
                  <span>{p.domains.join(" · ")}</span>
                </>
              )}
            </div>
          </div>
          <div className="profile-cta">
            <div className="avail"><span className="pulse" />Open to matches</div>
          </div>
        </div>

        <div className="profile-body">
          <div>
            {p.summary && (
              <section className="section">
                <h2 className="section-title">About</h2>
                <p className="about">{p.summary}</p>
              </section>
            )}

            {p.github && p.github.weeks.length > 0 && (
              <section className="section">
                <h2 className="section-title">
                  GitHub activity
                  {p.github.contributions != null && (
                    <span className="count mono">{p.github.contributions} contributions / yr</span>
                  )}
                </h2>
                <ContribGraph weeks={p.github.weeks} />
              </section>
            )}

            {p.skills.length > 0 && (
              <section className="section">
                <h2 className="section-title">
                  Skills <span className="count mono">{p.skills.length}</span>
                </h2>
                <div className="skill-row">
                  {p.skills.map((s) => <span className="skill" key={s}>{s}</span>)}
                </div>
              </section>
            )}

            {p.strengths.length > 0 && (
              <section className="section">
                <h2 className="section-title">
                  Verified strengths <span className="count mono">{p.strengths.length}</span>
                </h2>
                <p className="str-note">
                  Calibrated from GitHub — weighted by your authored commits, recency, and reach, not just repo presence.
                </p>
                <div className="str-list">
                  {p.strengths.map((s, i) => (
                    <div className="str-row" key={i}>
                      <div className="str-head">
                        <span className="str-skill">{s.skill}</span>
                        <StrengthMeter level={s.level} />
                        <span className={"str-level " + s.level}>{s.level}</span>
                      </div>
                      {s.evidence && <p className="str-ev">{s.evidence}</p>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {p.experience.length > 0 && (
              <section className="section">
                <h2 className="section-title">
                  Experience <span className="count mono">{p.experience.length}</span>
                </h2>
                <div className="exp-list">
                  {p.experience.map((e, i) => (
                    <div key={i} className={"exp " + (i === 0 ? "current" : "")}>
                      <div className="exp-head">
                        <span className="exp-role">{e.role}</span>
                        {e.company && <span className="exp-co">· {e.company}</span>}
                        <span className="exp-date">{e.duration}</span>
                      </div>
                      {e.highlights.length > 0 && (
                        <ul className="exp-highlights">
                          {e.highlights.map((h, j) => <li key={j}>{h}</li>)}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {p.projects.length > 0 && (
              <section className="section">
                <h2 className="section-title">
                  Projects <span className="count mono">{p.projects.length}</span>
                </h2>
                <div className="proj-grid">
                  {p.projects.map((pr, i) => (
                    <div className="proj" key={i}>
                      <div className="proj-head">
                        <span className="proj-name">{pr.name}</span>
                      </div>
                      <p className="proj-desc">{pr.description}</p>
                      {pr.tech.length > 0 && (
                        <div className="exp-stack">
                          {pr.tech.map((t) => <span className="tag" key={t}>{t}</span>)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {p.education.length > 0 && (
              <section className="section">
                <h2 className="section-title">
                  Education <span className="count mono">{p.education.length}</span>
                </h2>
                <div className="edu-list">
                  {p.education.map((ed, i) => (
                    <div className="edu-item" key={i}>
                      <div>
                        <div className="edu-degree">{ed.degree}</div>
                        <div className="edu-school">{ed.school}</div>
                      </div>
                      <div className="edu-year mono">{ed.year}</div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* RIGHT COLUMN */}
          <aside className="prof-aside">
            <ImproveSection
              profile={p}
              onEnriched={(enriched, username) =>
                setEditing({
                  profile: enriched,
                  title: "Review enriched profile",
                  subtitle: `enriched from GitHub @${username} · review and save`,
                })
              }
            />

            <div className="aside-card">
              <h3 className="section-title" style={{ margin: "0 0 10px" }}>Profile</h3>
              <div className="aside-row"><span className="k">Seniority</span><span className="v">{p.seniority}</span></div>
              <div className="aside-row"><span className="k">Skills</span><span className="v">{p.skills.length}</span></div>
              <div className="aside-row"><span className="k">Experience</span><span className="v">{p.experience.length}</span></div>
              <div className="aside-row"><span className="k">Projects</span><span className="v">{p.projects.length}</span></div>
              <div className="aside-row"><span className="k">Education</span><span className="v">{p.education.length}</span></div>
            </div>

            {p.github && (
              <div className="aside-card">
                <h3 className="section-title" style={{ margin: "0 0 10px" }}>GitHub · @{p.github.username}</h3>
                <div className="aside-row"><span className="k">Followers</span><span className="v">{p.github.followers}</span></div>
                <div className="aside-row"><span className="k">Public repos</span><span className="v">{p.github.publicRepos}</span></div>
                <div className="aside-row"><span className="k">Total stars</span><span className="v">{p.github.totalStars}</span></div>
                {p.github.contributions != null && (
                  <div className="aside-row"><span className="k">Contributions / yr</span><span className="v">{p.github.contributions}</span></div>
                )}
                {p.github.topLanguages.length > 0 && (
                  <div className="skill-row" style={{ marginTop: 12 }}>
                    {p.github.topLanguages.map((l) => (
                      <span className="skill" key={l.name}>{l.name} <span className="yrs">{l.repos}</span></span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {p.domains.length > 0 && (
              <div className="aside-card">
                <h3 className="section-title" style={{ margin: "0 0 12px" }}>Domains</h3>
                <div className="skill-row">
                  {p.domains.map((d) => <span className="skill" key={d}>{d}</span>)}
                </div>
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

// ---------- "Improve your profile" right-rail section ----------

function ImproveSection({ profile, onEnriched }) {
  return (
    <div className="aside-card">
      <h3 className="section-title" style={{ margin: "0 0 12px" }}>Improve your profile</h3>
      <div className="src-list">
        <GitHubSource profile={profile} onEnriched={onEnriched} />
        <SourceCard name="LinkedIn" statusKind="soon" statusLabel="Coming soon" disabled />
        <SourceCard name="Portfolio" statusKind="soon" statusLabel="Coming soon" disabled />
      </div>
    </div>
  );
}

function SourceCard({ name, statusKind, statusLabel, disabled, children }) {
  return (
    <div className={"src-card" + (disabled ? " disabled" : "")}>
      <div className="src-head">
        <span className="src-name">{name}</span>
        <span className={"src-status " + statusKind}>{statusLabel}</span>
      </div>
      {children}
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
      onEnriched(json.profile, u);
    } catch {
      setError("Failed to connect GitHub.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SourceCard
      name="GitHub"
      statusKind={connected ? "on" : "off"}
      statusLabel={connected ? "Connected" : "Not connected"}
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
            {busy ? "Analyzing GitHub…" : "Connect"}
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
