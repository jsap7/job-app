"use client";

import { useState, useRef, useCallback } from "react";
import { extractPdfText } from "@/lib/pdf";
import { normalizeProfile } from "@/lib/profile-shape";
import { ProfileEditor } from "./ProfileEditor";

export function ResumeUploader() {
  const [stage, setStage] = useState("upload"); // upload | working | ready | error
  const [statusText, setStatusText] = useState("");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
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
    } catch {
      setStage("error");
      setError("Something went wrong reading or analyzing the file.");
    }
  }, []);

  const reset = () => {
    setStage("upload");
    setProfile(null);
    setError("");
    setFileName("");
  };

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
  return (
    <ProfileEditor
      initialProfile={profile}
      title="Review your profile"
      subtitle={`parsed from ${fileName} · every field is editable`}
      cancelLabel="Start over"
      onCancel={reset}
      onSaved={() => {}}
      showViewLink
    />
  );
}
