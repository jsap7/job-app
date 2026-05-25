"use client";

import { useState, useEffect } from "react";
import { Sidebar } from "@/components/Sidebar";
import { JobsPage } from "@/components/Jobs";
import { ProfilePage } from "@/components/Profile";
import { CompaniesPage } from "@/components/Companies";
import { SavedPage } from "@/components/Saved";
import { AppliedPage } from "@/components/Applied";
import { ArchivedPage } from "@/components/Archived";
import { MatchPage } from "@/components/Match";

const PAGES = {
  jobs: JobsPage,
  companies: CompaniesPage,
  saved: SavedPage,
  applied: AppliedPage,
  archived: ArchivedPage,
};

const VALID = new Set(["jobs", "profile", "companies", "saved", "applied", "archived", "match"]);

export default function App() {
  const [page, setPage] = useState("jobs");
  const [profile, setProfile] = useState(null);
  const [loadingProfile, setLoadingProfile] = useState(true);

  // Open a specific tab via hash (e.g. /#profile after saving a résumé).
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (VALID.has(hash)) setPage(hash);
  }, []);

  // Load the saved profile from the filesystem store.
  useEffect(() => {
    let alive = true;
    fetch("/api/profile")
      .then((r) => r.json())
      .then((d) => { if (alive) setProfile(d.profile ?? null); })
      .catch(() => { if (alive) setProfile(null); })
      .finally(() => { if (alive) setLoadingProfile(false); });
    return () => { alive = false; };
  }, []);

  let body;
  if (page === "profile") {
    body = <ProfilePage profile={profile} loading={loadingProfile} onProfileSaved={setProfile} />;
  } else if (page === "match") {
    body = <MatchPage profile={profile} loading={loadingProfile} onTabChange={setPage} />;
  } else {
    const Body = PAGES[page] ?? JobsPage;
    body = <Body />;
  }

  return (
    <div className="app">
      <Sidebar page={page} setPage={setPage} profile={profile} />
      <main className="main">{body}</main>
    </div>
  );
}
