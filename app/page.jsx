"use client";

import { useState } from "react";
import { Sidebar } from "@/components/Sidebar";
import { JobsPage } from "@/components/Jobs";
import { ProfilePage } from "@/components/Profile";
import { CompaniesPage } from "@/components/Companies";
import { SavedPage } from "@/components/Saved";
import { AppliedPage } from "@/components/Applied";
import { ArchivedPage } from "@/components/Archived";

const PAGES = {
  jobs: JobsPage,
  profile: ProfilePage,
  companies: CompaniesPage,
  saved: SavedPage,
  applied: AppliedPage,
  archived: ArchivedPage,
};

export default function App() {
  const [page, setPage] = useState("jobs");
  const Body = PAGES[page] ?? JobsPage;

  return (
    <div className="app">
      <Sidebar page={page} setPage={setPage} />
      <main className="main"><Body /></main>
    </div>
  );
}
