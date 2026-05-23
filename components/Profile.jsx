"use client";

import React, { useState } from "react";
import { PROFILE } from "@/lib/data";
import { Topbar } from "./Topbar";

export function ProfilePage() {
  const p = PROFILE;
  const [tab, setTab] = useState("overview");

  return (
    <>
      <Topbar
        crumbs={["Workspace", "Profile", p.name]}
        actions={<>
          <button className="tb-btn">View as recruiter</button>
          <button className="tb-btn">Share</button>
          <button className="tb-btn primary">Edit profile</button>
        </>}
      />
      <div className="page" data-screen-label="02 Profile">
        <div className="profile-head">
          <div className="profile-avatar">{p.initials}</div>
          <div>
            <h1 className="profile-name">{p.name}</h1>
            <div className="profile-role">{p.role}</div>
            <div className="profile-meta">
              <span>{p.location}</span>
              <span className="dot">·</span>
              <span>{p.remote}</span>
              <span className="dot">·</span>
              {p.links.map((l, i) => (
                <React.Fragment key={i}>
                  <a href={l.href}>{l.label}</a>
                  {i < p.links.length - 1 && <span className="dot">·</span>}
                </React.Fragment>
              ))}
            </div>
          </div>
          <div className="profile-cta">
            <div className="avail"><span className="pulse" />Open to matches</div>
            <div className="mono" style={{fontSize:11, color:"var(--text-dim)"}}>
              profile · 94% complete
            </div>
          </div>
        </div>

        <div className="prof-tabs">
          {["overview","experience","skills","projects","preferences"].map(t => (
            <div key={t}
              className={"prof-tab " + (tab === t ? "on" : "")}
              onClick={() => setTab(t)}>
              {t[0].toUpperCase() + t.slice(1)}
            </div>
          ))}
        </div>

        <div className="profile-body">
          <div>
            <section className="section">
              <h2 className="section-title">About</h2>
              <p className="about">{p.about}</p>
            </section>

            <section className="section">
              <h2 className="section-title">
                Skills
                <span className="count mono">{p.skills.primary.length + p.skills.secondary.length}</span>
              </h2>
              <div className="skill-groups">
                <div>
                  <div className="skill-group-label">// primary</div>
                  <div className="skill-row">
                    {p.skills.primary.map(s => (
                      <span className="skill primary" key={s.name}>
                        {s.name} <span className="yrs">{s.yrs}y</span>
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="skill-group-label">// secondary</div>
                  <div className="skill-row">
                    {p.skills.secondary.map(s => (
                      <span className="skill" key={s.name}>
                        {s.name} <span className="yrs">{s.yrs}y</span>
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="skill-group-label">// domains</div>
                  <div className="skill-row">
                    {p.skills.domains.map(d => (
                      <span className="skill" key={d}>{d}</span>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            <section className="section">
              <h2 className="section-title">
                Experience
                <span className="count mono">{p.experience.length}</span>
              </h2>
              <div className="exp-list">
                {p.experience.map((e, i) => (
                  <div key={i} className={"exp " + (e.current ? "current" : "")}>
                    <div className="exp-head">
                      <span className="exp-role">{e.role}</span>
                      <span className="exp-co">· {e.co}</span>
                      <span className="exp-date">{e.date}</span>
                    </div>
                    <p className="exp-desc">{e.desc}</p>
                    <div className="exp-stack">
                      {e.stack.map(s => <span className="tag" key={s}>{s}</span>)}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="section">
              <h2 className="section-title">
                Projects
                <span className="count mono">{p.projects.length}</span>
              </h2>
              <div className="proj-grid">
                {p.projects.map(pr => (
                  <div className="proj" key={pr.name}>
                    <div className="proj-head">
                      <span className="proj-name">{pr.name}</span>
                      <span className="proj-link mono">↗</span>
                    </div>
                    <p className="proj-desc">{pr.desc}</p>
                    <div className="proj-foot">
                      <span>{pr.lang}</span>
                      <span style={{color:"var(--text-dim)"}}>·</span>
                      <span className="star">★ {pr.stars}</span>
                      <span style={{marginLeft:"auto", color:"var(--text-dim)"}}>{pr.link}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* RIGHT COLUMN */}
          <aside className="prof-aside">
            <div className="aside-card">
              <h3 className="section-title" style={{margin:"0 0 10px"}}>Match preferences</h3>
              <div className="aside-row">
                <span className="k">Role</span>
                <span className="v">Senior backend</span>
              </div>
              <div className="aside-row">
                <span className="k">Comp floor</span>
                <span className="v">$180k</span>
              </div>
              <div className="aside-row">
                <span className="k">Equity</span>
                <span className="v">required</span>
              </div>
              <div className="aside-row">
                <span className="k">Team size</span>
                <span className="v">2 — 30</span>
              </div>
              <div className="aside-row">
                <span className="k">Location</span>
                <span className="v">remote / NYC</span>
              </div>
              <div className="aside-row">
                <span className="k">Stack</span>
                <span className="v">Go, Rust</span>
              </div>
            </div>

            <div className="aside-card">
              <h3 className="section-title" style={{margin:"0 0 14px"}}>Strength signal</h3>
              {[
                { k: "Systems depth", v: 92 },
                { k: "Open-source", v: 78 },
                { k: "Writing & docs", v: 71 },
                { k: "Team leadership", v: 64 },
              ].map(b => (
                <div className="bar-row" key={b.k}>
                  <div className="label">
                    <span>{b.k}</span>
                    <span className="pct">{b.v}</span>
                  </div>
                  <div className="bar"><span style={{width: b.v + "%"}} /></div>
                </div>
              ))}
            </div>

            <div className="aside-card">
              <h3 className="section-title" style={{margin:"0 0 10px"}}>Activity</h3>
              <div className="aside-row">
                <span className="k">Profile views</span>
                <span className="v">128 / 30d</span>
              </div>
              <div className="aside-row">
                <span className="k">Recruiter saves</span>
                <span className="v">14</span>
              </div>
              <div className="aside-row">
                <span className="k">Intros sent</span>
                <span className="v">3</span>
              </div>
              <div className="aside-row">
                <span className="k">Last refresh</span>
                <span className="v">2h ago</span>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}
