"use client";

import { useState, useRef, useCallback } from "react";
import { extractPdfText } from "@/lib/pdf";

const SENIORITY = ["junior", "mid", "senior"];

const EMPTY_EXPERIENCE = { company: "", role: "", duration: "", highlights: [] };
const EMPTY_PROJECT = { name: "", description: "", tech: [] };
const EMPTY_EDUCATION = { school: "", degree: "", year: "" };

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

// ---------- upload flow ----------

export function ResumeUploader() {
  const [stage, setStage] = useState("upload"); // upload | working | ready | error
  const [statusText, setStatusText] = useState("");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [saved, setSaved] = useState(false);
  const [profile, setProfile] = useState(null);
  const inputRef = useRef(null);

  const handleFile = useCallback(async (file) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      setStage("error");
      setError("Please upload a PDF file.");
      return;
    }
    setFileName(file.name);
    setError("");
    setSaved(false);
    setStage("working");
    try {
      setStatusText("Reading PDF…");
      const text = await extractPdfText(file);
      if (!text || text.length < 30) {
        setStage("error");
        setError("Couldn't extract text — this looks like a scanned/image PDF. Try a text-based PDF.");
        return;
      }
      setStatusText("Analyzing with Claude…");
      const res = await fetch("/api/parse-resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resumeText: text }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStage("error");
        setError(json?.error || "Failed to analyze the resume.");
        return;
      }
      setProfile(normalizeProfile(json.profile));
      setStage("ready");
    } catch (e) {
      setStage("error");
      setError("Something went wrong reading or analyzing the file.");
    }
  }, []);

  const reset = () => {
    setStage("upload");
    setProfile(null);
    setError("");
    setFileName("");
    setSaved(false);
  };

  const save = () => {
    try {
      localStorage.setItem("ply.profile", JSON.stringify(profile));
      setSaved(true);
    } catch {
      setSaved(true);
    }
  };

  // ---- profile mutation helpers ----
  const setField = (key, value) => setProfile((p) => ({ ...p, [key]: value }));
  const setItem = (key, i, patch) =>
    setProfile((p) => ({ ...p, [key]: p[key].map((it, j) => (j === i ? { ...it, ...patch } : it)) }));
  const addItem = (key, blank) => setProfile((p) => ({ ...p, [key]: [...p[key], { ...blank }] }));
  const removeItem = (key, i) => setProfile((p) => ({ ...p, [key]: p[key].filter((_, j) => j !== i) }));

  if (stage === "upload" || stage === "error") {
    return (
      <div className="rz-wrap">
        <div className="page-head">
          <div>
            <h1 className="page-title">Build your profile from a résumé</h1>
            <p className="page-sub">
              Upload a PDF résumé. We extract the text in your browser, then Claude turns it into a structured,
              editable candidate profile.
            </p>
          </div>
        </div>

        <div
          className={"rz-drop " + (dragging ? "drag" : "")}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFile(e.dataTransfer.files?.[0]);
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf"
            hidden
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
          <div className="rz-drop-icon mono">PDF</div>
          <div className="rz-drop-title">Drop your résumé here, or click to browse</div>
          <div className="rz-drop-sub mono">text-based PDF · processed locally before upload</div>
        </div>

        {stage === "error" && <div className="rz-error">{error}</div>}
      </div>
    );
  }

  if (stage === "working") {
    return (
      <div className="rz-wrap">
        <div className="rz-working">
          <div className="rz-spinner" />
          <div className="rz-working-text">{statusText}</div>
          <div className="rz-working-file mono">{fileName}</div>
        </div>
      </div>
    );
  }

  // stage === "ready"
  const p = profile;
  return (
    <div className="rz-wrap">
      <div className="page-head" style={{ alignItems: "center" }}>
        <div>
          <h1 className="page-title">Review your profile</h1>
          <p className="page-sub mono">parsed from {fileName} · every field is editable</p>
        </div>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
          <button className="tb-btn" onClick={reset}>Start over</button>
          <button className="tb-btn primary" onClick={save}>{saved ? "Saved ✓" : "Save profile"}</button>
        </div>
      </div>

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

// Defensive: ensure every field/shape exists so the editor never hits undefined.
function normalizeProfile(raw) {
  const r = raw || {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  const str = (v) => (typeof v === "string" ? v : "");
  return {
    name: str(r.name),
    title: str(r.title),
    summary: str(r.summary),
    seniority: SENIORITY.includes(r.seniority) ? r.seniority : "mid",
    skills: arr(r.skills).map(str),
    domains: arr(r.domains).map(str),
    experience: arr(r.experience).map((e) => ({
      company: str(e?.company),
      role: str(e?.role),
      duration: str(e?.duration),
      highlights: arr(e?.highlights).map(str),
    })),
    projects: arr(r.projects).map((pr) => ({
      name: str(pr?.name),
      description: str(pr?.description),
      tech: arr(pr?.tech).map(str),
    })),
    education: arr(r.education).map((ed) => ({
      school: str(ed?.school),
      degree: str(ed?.degree),
      year: str(ed?.year),
    })),
  };
}
