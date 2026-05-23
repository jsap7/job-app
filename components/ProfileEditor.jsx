"use client";

import { useState } from "react";
import Link from "next/link";
import {
  SENIORITY,
  EMPTY_EXPERIENCE,
  EMPTY_PROJECT,
  EMPTY_EDUCATION,
  normalizeProfile,
} from "@/lib/profile-shape";

// ---------- small editable primitives ----------

function TagList({ values, onChange, placeholder = "Add…" }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (!v) return;
    onChange([...values, v]);
    setDraft("");
  };
  return (
    <div className="rz-tags">
      {values.map((v, i) => (
        <span className="rz-tag" key={i}>
          <input
            className="rz-tag-input"
            value={v}
            size={Math.max(v.length, 2)}
            onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))}
          />
          <button
            type="button"
            className="rz-tag-x"
            aria-label="Remove"
            onClick={() => onChange(values.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </span>
      ))}
      <input
        className="rz-tag-add"
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); add(); }
        }}
        onBlur={add}
      />
    </div>
  );
}

function BulletList({ values, onChange }) {
  return (
    <div className="rz-bullets">
      {values.map((v, i) => (
        <div className="rz-bullet" key={i}>
          <span className="rz-bullet-dot">•</span>
          <textarea
            className="rz-textarea rz-bullet-text"
            rows={2}
            value={v}
            onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))}
          />
          <button
            type="button"
            className="rz-tag-x"
            aria-label="Remove highlight"
            onClick={() => onChange(values.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </div>
      ))}
      <button type="button" className="rz-add-link" onClick={() => onChange([...values, ""])}>
        + Add highlight
      </button>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label className="rz-field">
      <span className="rz-field-label">{label}</span>
      {children}
    </label>
  );
}

function Section({ title, count, action, children }) {
  return (
    <section className="section">
      <h2 className="section-title">
        {title}
        {count != null && <span className="count mono">{count}</span>}
        {action && <span style={{ marginLeft: "auto" }}>{action}</span>}
      </h2>
      {children}
    </section>
  );
}

// ---------- the editor ----------

export function ProfileEditor({
  initialProfile,
  title = "Review your profile",
  subtitle = "every field is editable",
  cancelLabel = "Start over",
  onCancel,
  onSaved,
  showViewLink = false,
}) {
  const [profile, setProfile] = useState(() => normalizeProfile(initialProfile));
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    setError("");
    setSaving(true);
    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Failed to save profile.");
        return;
      }
      setSaved(true);
      onSaved?.(json.profile || profile);
    } catch {
      setError("Failed to save profile.");
    } finally {
      setSaving(false);
    }
  };

  const setField = (key, value) => setProfile((p) => ({ ...p, [key]: value }));
  const setItem = (key, i, patch) =>
    setProfile((p) => ({ ...p, [key]: p[key].map((it, j) => (j === i ? { ...it, ...patch } : it)) }));
  const addItem = (key, blank) => setProfile((p) => ({ ...p, [key]: [...p[key], { ...blank }] }));
  const removeItem = (key, i) => setProfile((p) => ({ ...p, [key]: p[key].filter((_, j) => j !== i) }));

  const p = profile;
  return (
    <div className="rz-wrap">
      <div className="page-head" style={{ alignItems: "center" }}>
        <div>
          <h1 className="page-title">{title}</h1>
          <p className="page-sub mono">{subtitle}</p>
        </div>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
          {saved && showViewLink && <Link href="/#profile" className="rz-add-link">View profile →</Link>}
          {onCancel && <button className="tb-btn" onClick={onCancel} disabled={saving}>{cancelLabel}</button>}
          <button className="tb-btn primary" onClick={save} disabled={saving}>
            {saving ? "Saving…" : saved ? "Saved ✓" : "Save profile"}
          </button>
        </div>
      </div>

      {error && <div className="rz-error" style={{ marginBottom: 16 }}>{error}</div>}

      {/* Header / identity */}
      <div className="aside-card rz-card">
        <div className="rz-grid-2">
          <Field label="Name">
            <input className="rz-input" value={p.name} onChange={(e) => setField("name", e.target.value)} />
          </Field>
          <Field label="Title">
            <input className="rz-input" value={p.title} onChange={(e) => setField("title", e.target.value)} />
          </Field>
        </div>
        <Field label="Seniority">
          <select className="rz-input rz-select" value={p.seniority} onChange={(e) => setField("seniority", e.target.value)}>
            {SENIORITY.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Summary">
          <textarea className="rz-textarea" rows={3} value={p.summary} onChange={(e) => setField("summary", e.target.value)} />
        </Field>
      </div>

      <Section title="Skills" count={p.skills.length}>
        <TagList values={p.skills} onChange={(v) => setField("skills", v)} placeholder="Add skill" />
      </Section>

      <Section title="Domains" count={p.domains.length}>
        <TagList values={p.domains} onChange={(v) => setField("domains", v)} placeholder="Add domain" />
      </Section>

      <Section
        title="Experience"
        count={p.experience.length}
        action={<button className="rz-add-link" onClick={() => addItem("experience", EMPTY_EXPERIENCE)}>+ Add role</button>}
      >
        {p.experience.map((e, i) => (
          <div className="aside-card rz-card" key={i}>
            <div className="rz-card-head">
              <span className="rz-card-num mono">{String(i + 1).padStart(2, "0")}</span>
              <button className="rz-tag-x" aria-label="Remove role" onClick={() => removeItem("experience", i)}>×</button>
            </div>
            <div className="rz-grid-2">
              <Field label="Role"><input className="rz-input" value={e.role} onChange={(ev) => setItem("experience", i, { role: ev.target.value })} /></Field>
              <Field label="Company"><input className="rz-input" value={e.company} onChange={(ev) => setItem("experience", i, { company: ev.target.value })} /></Field>
            </div>
            <Field label="Duration"><input className="rz-input" value={e.duration} onChange={(ev) => setItem("experience", i, { duration: ev.target.value })} /></Field>
            <Field label="Highlights">
              <BulletList values={e.highlights} onChange={(v) => setItem("experience", i, { highlights: v })} />
            </Field>
          </div>
        ))}
      </Section>

      <Section
        title="Projects"
        count={p.projects.length}
        action={<button className="rz-add-link" onClick={() => addItem("projects", EMPTY_PROJECT)}>+ Add project</button>}
      >
        {p.projects.map((pr, i) => (
          <div className="aside-card rz-card" key={i}>
            <div className="rz-card-head">
              <span className="rz-card-num mono">{String(i + 1).padStart(2, "0")}</span>
              <button className="rz-tag-x" aria-label="Remove project" onClick={() => removeItem("projects", i)}>×</button>
            </div>
            <Field label="Name"><input className="rz-input" value={pr.name} onChange={(ev) => setItem("projects", i, { name: ev.target.value })} /></Field>
            <Field label="Description"><textarea className="rz-textarea" rows={2} value={pr.description} onChange={(ev) => setItem("projects", i, { description: ev.target.value })} /></Field>
            <Field label="Tech"><TagList values={pr.tech} onChange={(v) => setItem("projects", i, { tech: v })} placeholder="Add tech" /></Field>
          </div>
        ))}
      </Section>

      <Section
        title="Education"
        count={p.education.length}
        action={<button className="rz-add-link" onClick={() => addItem("education", EMPTY_EDUCATION)}>+ Add education</button>}
      >
        {p.education.map((ed, i) => (
          <div className="aside-card rz-card" key={i}>
            <div className="rz-card-head">
              <span className="rz-card-num mono">{String(i + 1).padStart(2, "0")}</span>
              <button className="rz-tag-x" aria-label="Remove education" onClick={() => removeItem("education", i)}>×</button>
            </div>
            <Field label="School"><input className="rz-input" value={ed.school} onChange={(ev) => setItem("education", i, { school: ev.target.value })} /></Field>
            <div className="rz-grid-2">
              <Field label="Degree"><input className="rz-input" value={ed.degree} onChange={(ev) => setItem("education", i, { degree: ev.target.value })} /></Field>
              <Field label="Year"><input className="rz-input" value={ed.year} onChange={(ev) => setItem("education", i, { year: ev.target.value })} /></Field>
            </div>
          </div>
        ))}
      </Section>
    </div>
  );
}
