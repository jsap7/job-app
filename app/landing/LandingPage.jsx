"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import styles from "./landing.module.css";

const COMPANIES = [
  ["Stripe", "stripe.com"],
  ["Anthropic", "anthropic.com"],
  ["Notion", "notion.so"],
  ["Figma", "figma.com"],
  ["Ramp", "ramp.com"],
  ["Datadog", "datadog.com"],
  ["OpenAI", "openai.com"],
  ["Palantir", "palantir.com"],
  ["Robinhood", "robinhood.com"],
  ["Duolingo", "duolingo.com"],
  ["Rivian", "rivian.com"],
  ["SpaceX", "spacex.com"],
  ["MongoDB", "mongodb.com"],
  ["Cloudflare", "cloudflare.com"],
  ["Reddit", "reddit.com"],
  ["Coinbase", "coinbase.com"],
  ["Brex", "brex.com"],
  ["Plaid", "plaid.com"],
  ["Linear", "linear.app"],
  ["Vercel", "vercel.com"],
].map(([name, domain]) => ({ name, domain }));

function Icon({ children }) {
  return (
    <svg className={styles.icon} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      {children}
    </svg>
  );
}

const IconResume = () => (
  <Icon>
    <path d="M6 3.8h5.2L14 6.6v9.6H6V3.8Z" />
    <path d="M11.2 3.8v2.8H14M7.8 9.1h4.4M7.8 11.3h4.4M7.8 13.5h2.9" />
  </Icon>
);

const IconGithub = () => (
  <Icon>
    <path d="M10 3.2c-3.5 0-6.4 2.8-6.4 6.2 0 2.7 1.8 5.1 4.3 5.9.3.1.5-.1.5-.4v-1.3c-1.8.4-2.1-.7-2.1-.7-.3-.7-.7-.9-.7-.9-.6-.4 0-.4 0-.4.6 0 1 .7 1 .7.6 1 1.6.7 2 .5.1-.4.2-.7.4-.9-1.4-.2-2.8-.7-2.8-3.1 0-.7.2-1.3.7-1.7-.1-.2-.3-.9.1-1.8 0 0 .6-.2 1.9.7a6 6 0 0 1 3.2 0c1.3-.9 1.9-.7 1.9-.7.4.9.2 1.6.1 1.8.4.5.7 1.1.7 1.7 0 2.4-1.5 2.9-2.9 3.1.2.2.4.6.4 1.2v1.8c0 .3.2.5.5.4 2.5-.8 4.3-3.1 4.3-5.9 0-3.4-2.9-6.2-6.4-6.2Z" />
  </Icon>
);

const IconPortfolio = () => (
  <Icon>
    <path d="M4.2 6.3h11.6v8.6H4.2V6.3ZM7.3 6.3V5.2c0-.8.5-1.2 1.3-1.2h2.8c.8 0 1.3.4 1.3 1.2v1.1M4.2 9.8h11.6" />
  </Icon>
);

const IconLinkedIn = () => (
  <Icon>
    <path d="M5 8.2v7M5 5.2v.1M8.8 15.2v-7M8.8 11.3c0-2 1.1-3.3 3-3.3 1.8 0 2.7 1.2 2.7 3.2v4" />
  </Icon>
);

const IconFit = () => (
  <Icon>
    <path d="M4 10.2 7.3 13.4 16 5.6" />
  </Icon>
);

function WaitlistForm({ variant = "" }) {
  const [email, setEmail] = useState("");
  const [joined, setJoined] = useState(false);

  const submit = (event) => {
    event.preventDefault();
    const normalized = email.trim();
    if (!normalized) return;

    console.log("Meerko waitlist email:", normalized);
    setJoined(true);
    setEmail("");
  };

  return (
    <form className={`${styles.waitlistForm} ${variant ? styles[variant] : ""}`} onSubmit={submit}>
      <label className={styles.emailLabel}>
        <span>Email</span>
        <input
          type="email"
          required
          placeholder="you@domain.com"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            if (joined) setJoined(false);
          }}
        />
      </label>
      <button type="submit">{joined ? "Joined" : "Join waitlist"}</button>
      {joined && <p className={styles.formSuccess}>You're on the list</p>}
    </form>
  );
}

function CompanyLogo({ company }) {
  const [failed, setFailed] = useState(false);
  const initials = company.name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("");

  return (
    <div className={`${styles.logoTile} ${failed ? styles.logoFallback : ""}`}>
      {!failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/logo?domain=${encodeURIComponent(company.domain)}`}
          alt={`${company.name} logo`}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{initials || company.name}</span>
      )}
      <small>{company.name}</small>
    </div>
  );
}

function ConnectorPill({ children, label }) {
  return (
    <span className={styles.connectorPill}>
      {children}
      {label}
    </span>
  );
}

export default function LandingPage() {
  const logoLoop = useMemo(() => [...COMPANIES, ...COMPANIES], []);

  return (
    <main className={styles.landing}>
      <div className={styles.texture} aria-hidden="true" />

      <nav className={styles.nav} aria-label="Meerko landing navigation">
        <Link className={styles.brand} href="/landing" aria-label="Meerko landing">
          <span className={styles.brandMark}>M</span>
          <span>Meerko</span>
        </Link>
        <div className={styles.navActions}>
          <Link href="/">Sign in</Link>
          <a className={styles.navCta} href="#waitlist">Join waitlist</a>
        </div>
      </nav>

      <section className={`${styles.section} ${styles.hero}`} aria-labelledby="hero-title">
        <div className={styles.heroCopy}>
          <p className={`${styles.kicker} ${styles.reveal}`}>AI job matching for engineers and builders</p>
          <h1 className={styles.reveal} id="hero-title">The jobs worth your time. Nothing else.</h1>
          <p className={`${styles.heroSub} ${styles.reveal}`}>
            Meerko ingests your resume, GitHub, portfolio, and LinkedIn, builds a deep Claude-powered candidate profile, then shows only roles you are actually qualified for.
          </p>
          <div className={styles.reveal}>
            <WaitlistForm />
          </div>
        </div>

        <div className={`${styles.heroVisual} ${styles.reveal}`} aria-label="Example Meerko match card">
          <div className={styles.gridPlane} aria-hidden="true" />
          <article className={styles.matchCard}>
            <div className={styles.matchTop}>
              <div>
                <span className={styles.cardEyebrow}>Role surfaced</span>
                <h2>Founding Product Engineer</h2>
              </div>
              <div className={styles.matchScore}>
                <strong>94</strong>
                <span>fit</span>
              </div>
            </div>
            <div className={styles.companyLine}>
              <CompanyLogo company={{ name: "Linear", domain: "linear.app" }} />
              <div>
                <strong>Linear</strong>
                <span>Product systems · remote-friendly</span>
              </div>
            </div>
            <div className={styles.signalList}>
              <span><IconFit />Strong React and API evidence</span>
              <span><IconFit />Shipped collaborative tools</span>
              <span><IconFit />Portfolio matches product craft</span>
            </div>
          </article>
          <div className={styles.matchRail}>
            <span>Profile depth</span>
            <strong>Resume + GitHub + Portfolio + LinkedIn</strong>
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.problem}`} aria-labelledby="problem-title">
        <div className={`${styles.problemCopy} ${styles.reveal}`}>
          <p className={styles.kicker}>The problem</p>
          <h2 id="problem-title">A feed is not a fit.</h2>
          <p>Most tools dump the search on you. Thousands of listings, almost none calibrated to your actual work.</p>
        </div>
        <div className={`${styles.feedMock} ${styles.reveal}`}>
          <div className={styles.feedHeader}>
            <span>6,370 jobs for you</span>
            <small>sorted by relevance</small>
          </div>
          <article className={styles.badJob}>
            <div className={styles.badLogo}>S</div>
            <div>
              <h3>Supply Chain Engineer</h3>
              <p>SpaceX · Starbase, TX · aerospace procurement</p>
            </div>
            <strong>2/10</strong>
          </article>
          <div className={styles.feedNoise}>
            <span />
            <span />
            <span />
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.stepsSection}`} aria-labelledby="steps-title">
        <div className={`${styles.sectionIntro} ${styles.reveal}`}>
          <p className={styles.kicker}>How it works</p>
          <h2 id="steps-title">Fit first. Listings second.</h2>
        </div>
        <div className={styles.steps}>
          <article className={`${styles.step} ${styles.reveal}`}>
            <span className={styles.stepNum}>01</span>
            <h3>Connect</h3>
            <div className={styles.connectorGrid} aria-label="Supported profile sources">
              <ConnectorPill label="Resume"><IconResume /></ConnectorPill>
              <ConnectorPill label="GitHub"><IconGithub /></ConnectorPill>
              <ConnectorPill label="Portfolio"><IconPortfolio /></ConnectorPill>
              <ConnectorPill label="LinkedIn"><IconLinkedIn /></ConnectorPill>
            </div>
          </article>
          <article className={`${styles.step} ${styles.reveal}`}>
            <span className={styles.stepNum}>02</span>
            <h3>Understand</h3>
            <p>Not keywords. What you've actually built.</p>
          </article>
          <article className={`${styles.step} ${styles.reveal}`}>
            <span className={styles.stepNum}>03</span>
            <h3>Match</h3>
            <p>220+ hand-picked companies, scored against your real evidence.</p>
          </article>
          <article className={`${styles.step} ${styles.reveal}`}>
            <span className={styles.stepNum}>04</span>
            <h3>Show</h3>
            <p>Only what fits. Nothing else.</p>
          </article>
        </div>
      </section>

      <section className={styles.logoSection} aria-labelledby="logos-title">
        <div className={`${styles.logoHead} ${styles.reveal}`}>
          <p className={styles.kicker}>Company graph</p>
          <h2 id="logos-title">220+ companies. Hand-picked.</h2>
        </div>
        <div className={styles.logoMarquee} aria-label="Selected companies">
          <div className={styles.logoTrack}>
            {logoLoop.map((company, index) => (
              <CompanyLogo company={company} key={`${company.domain}-${index}`} />
            ))}
          </div>
        </div>
      </section>

      <section className={styles.finalCta} id="waitlist" aria-labelledby="final-title">
        <div className={`${styles.finalCopy} ${styles.reveal}`}>
          <p className={styles.kicker}>Meerko waitlist</p>
          <h2 id="final-title">Stop scrolling LinkedIn.</h2>
          <p>Let Meerko figure out the fit before another irrelevant listing gets your attention.</p>
        </div>
        <div className={`${styles.finalFormWrap} ${styles.reveal}`}>
          <WaitlistForm variant="final" />
        </div>
      </section>
    </main>
  );
}
