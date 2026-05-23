"use client";

import Link from "next/link";
import { Topbar } from "./Topbar";
import { initials } from "@/lib/profile-shape";

export function ProfilePage({ profile, loading }) {
  if (loading) {
    return (
      <>
        <Topbar crumbs={["Workspace", "Profile"]} actions={null} />
        <div className="page">
          <p className="page-sub mono">Loading profile…</p>
        </div>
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

  const p = profile;
  return (
    <>
      <Topbar
        crumbs={["Workspace", "Profile", p.name || "Candidate"]}
        actions={<Link href="/resume" className="tb-btn primary">Re-import résumé</Link>}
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

          {/* RIGHT COLUMN — real, derived from the profile */}
          <aside className="prof-aside">
            <div className="aside-card">
              <h3 className="section-title" style={{ margin: "0 0 10px" }}>Profile</h3>
              <div className="aside-row"><span className="k">Seniority</span><span className="v">{p.seniority}</span></div>
              <div className="aside-row"><span className="k">Skills</span><span className="v">{p.skills.length}</span></div>
              <div className="aside-row"><span className="k">Experience</span><span className="v">{p.experience.length}</span></div>
              <div className="aside-row"><span className="k">Projects</span><span className="v">{p.projects.length}</span></div>
              <div className="aside-row"><span className="k">Education</span><span className="v">{p.education.length}</span></div>
            </div>

            {p.domains.length > 0 && (
              <div className="aside-card">
                <h3 className="section-title" style={{ margin: "0 0 12px" }}>Domains</h3>
                <div className="skill-row">
                  {p.domains.map((d) => <span className="skill" key={d}>{d}</span>)}
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </>
  );
}
