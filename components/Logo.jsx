"use client";

import { useState } from "react";

// Renders a company's real favicon on a light tile, falling back to the
// mono initial if the image can't load. `className` is the sizing box class
// (e.g. "job-logo" or "co-logo").
export function Logo({ co, domain, init, className = "job-logo" }) {
  const [ok, setOk] = useState(true);
  const showImg = ok && Boolean(domain);

  return (
    <div className={className + (showImg ? " is-img" : "")}>
      {showImg ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`https://www.google.com/s2/favicons?domain=${domain}&sz=128`}
          alt={`${co} logo`}
          loading="lazy"
          onError={() => setOk(false)}
        />
      ) : (
        init
      )}
    </div>
  );
}
