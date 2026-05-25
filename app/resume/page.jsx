import Link from "next/link";
import { ResumeUploader } from "@/components/ResumeUploader";

export const metadata = {
  title: "Meerko — import résumé",
};

export default function ResumePage() {
  return (
    <div className="rz-shell">
      <div className="topbar">
        <div className="crumbs">
          <Link href="/" className="rz-back">← Back</Link>
          <span className="sep">/</span>
          <span className="here">Import résumé</span>
        </div>
      </div>
      <div className="page">
        <ResumeUploader />
      </div>
    </div>
  );
}
