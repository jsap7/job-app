"use client";

import { useEffect, useState } from "react";

function logoUrl(domain) {
  return `/api/logo?domain=${encodeURIComponent(domain)}`;
}

// Renders a company's real favicon on a light tile, falling back to the
// mono initial if the image can't load. `className` is the sizing box class
// (e.g. "job-logo" or "co-logo").
export function Logo({ co, domain, init, className = "job-logo" }) {
  const [ok, setOk] = useState(true);
  const showImg = ok && Boolean(domain);

  useEffect(() => {
    setOk(true);
  }, [domain]);

  return (
    <div className={className + (showImg ? " is-img" : "")}>
      {showImg ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl(domain)}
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
