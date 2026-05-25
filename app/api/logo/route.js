import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CACHE_DIR = path.join(process.cwd(), "data", "logo-cache-v2");
const OVERRIDES_PATH = path.join(process.cwd(), "data", "logo-overrides.json");
const CACHE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
const FETCH_TIMEOUT_MS = 2800;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_CANDIDATES = 26;
const USER_AGENT = "meerko-logo-proxy/2.0";

const IMAGE_ACCEPT = "image/avif,image/webp,image/png,image/jpeg,image/svg+xml,image/*,*/*;q=0.8";
const HTML_ACCEPT = "text/html,application/xhtml+xml,*/*;q=0.7";
const JSON_ACCEPT = "application/manifest+json,application/json,text/json,*/*;q=0.7";

function normalizeDomain(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return null;

  try {
    const parsed = new URL(raw.includes("://") ? raw : `https://${raw}`);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (!host.includes(".") || host.length > 253) return null;
    if (!/^[a-z0-9.-]+$/.test(host)) return null;
    if (host === "localhost" || host.endsWith(".local")) return null;
    return host;
  } catch {
    return null;
  }
}

function cachePathForDomain(domain) {
  const safeName = domain.replace(/[^a-z0-9.-]+/g, "_");
  return path.join(CACHE_DIR, `${safeName}.img`);
}

function metaPathForDomain(domain) {
  return `${cachePathForDomain(domain)}.json`;
}

function attrsFor(tag) {
  const attrs = {};
  const attrPattern = /([a-zA-Z_:.-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+)/g;
  let match;

  while ((match = attrPattern.exec(tag))) {
    const key = match[1].toLowerCase();
    const raw = match[2];
    attrs[key] = raw.replace(/^["']|["']$/g, "").trim();
  }

  return attrs;
}

function resolveUrl(raw, baseUrl) {
  if (!raw || /^data:/i.test(raw)) return null;

  try {
    const url = new URL(raw, baseUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function declaredSizeFromSizes(value) {
  const sizes = String(value || "").toLowerCase();
  if (sizes.includes("any")) return 512;

  return sizes.split(/\s+/).reduce((best, item) => {
    const match = item.match(/(\d+)\s*x\s*(\d+)/i);
    if (!match) return best;
    return Math.max(best, Number(match[1]), Number(match[2]));
  }, 0);
}

function contentTypeFromUrl(url) {
  const pathname = (() => {
    try {
      return new URL(url).pathname.toLowerCase();
    } catch {
      return "";
    }
  })();

  if (pathname.endsWith(".svg")) return "image/svg+xml";
  if (pathname.endsWith(".png")) return "image/png";
  if (pathname.endsWith(".jpg") || pathname.endsWith(".jpeg")) return "image/jpeg";
  if (pathname.endsWith(".webp")) return "image/webp";
  if (pathname.endsWith(".gif")) return "image/gif";
  if (pathname.endsWith(".ico")) return "image/x-icon";
  return null;
}

function addCandidate(candidates, seen, candidate) {
  const url = candidate?.url;
  if (!url || seen.has(url)) return;
  seen.add(url);
  candidates.push(candidate);
}

function directCandidates(domain) {
  const base = `https://${domain}`;
  const paths = [
    ["/logo.svg", 7200, 512],
    ["/logo.png", 6800, 512],
    ["/favicon.svg", 6600, 512],
    ["/apple-touch-icon.png", 6400, 180],
    ["/apple-touch-icon-precomposed.png", 6300, 180],
    ["/android-chrome-512x512.png", 6200, 512],
    ["/android-chrome-192x192.png", 6100, 192],
    ["/icon.svg", 6000, 512],
    ["/icon.png", 5600, 192],
    ["/favicon-196x196.png", 5000, 196],
    ["/favicon-96x96.png", 4600, 96],
    ["/favicon-32x32.png", 3600, 32],
    ["/favicon.ico", 3200, 32],
  ];

  return paths.map(([pathname, priority, declaredSize]) => ({
    url: `${base}${pathname}`,
    source: "direct",
    priority,
    declaredSize,
  }));
}

function providerCandidates(domain) {
  return [
    {
      url: `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${encodeURIComponent(domain)}&size=256`,
      source: "google-v2",
      priority: 4200,
      declaredSize: 256,
    },
    {
      url: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=256`,
      source: "google-s2",
      priority: 3900,
      declaredSize: 256,
    },
    {
      url: `https://icons.duckduckgo.com/ip3/${encodeURIComponent(domain)}.ico`,
      source: "duckduckgo",
      priority: 3000,
      declaredSize: 64,
    },
  ];
}

function discoverHtmlCandidates(html, pageUrl, candidates, seen, manifestUrls) {
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    const attrs = attrsFor(tag);
    const rel = String(attrs.rel || "").toLowerCase();
    const href = resolveUrl(attrs.href, pageUrl);
    if (!href) continue;

    if (rel.includes("manifest")) {
      manifestUrls.add(href);
      continue;
    }

    if (!rel.includes("icon")) continue;

    const declaredSize = declaredSizeFromSizes(attrs.sizes);
    const type = String(attrs.type || "").toLowerCase();
    const isSvg = type.includes("svg") || href.toLowerCase().includes(".svg");
    const isApple = rel.includes("apple-touch-icon");
    const isMask = rel.includes("mask-icon");

    addCandidate(candidates, seen, {
      url: href,
      source: isMask ? "mask-icon" : isApple ? "apple-touch-icon" : "html-icon",
      priority: isSvg || isMask ? 8200 : isApple ? 7600 : 7000,
      declaredSize: isSvg ? 512 : declaredSize,
    });
  }

  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const attrs = attrsFor(tag);
    const key = String(attrs.property || attrs.name || attrs.itemprop || "").toLowerCase();
    if (key !== "logo" && key !== "og:logo" && key !== "twitter:logo") continue;

    const url = resolveUrl(attrs.content, pageUrl);
    addCandidate(candidates, seen, {
      url,
      source: "meta-logo",
      priority: 8600,
      declaredSize: 512,
    });
  }
}

function findLogoValues(value, found = []) {
  if (!value || found.length > 8) return found;

  if (typeof value === "string") return found;
  if (Array.isArray(value)) {
    for (const item of value) findLogoValues(item, found);
    return found;
  }
  if (typeof value !== "object") return found;

  for (const [key, nested] of Object.entries(value)) {
    if (key.toLowerCase() === "logo") {
      if (typeof nested === "string") found.push(nested);
      else if (nested && typeof nested === "object") {
        if (typeof nested.url === "string") found.push(nested.url);
        if (typeof nested.contentUrl === "string") found.push(nested.contentUrl);
      }
    } else {
      findLogoValues(nested, found);
    }
  }

  return found;
}

function discoverJsonLdCandidates(html, pageUrl, candidates, seen) {
  const scriptPattern = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;

  while ((match = scriptPattern.exec(html))) {
    try {
      const json = JSON.parse(match[1].trim());
      for (const raw of findLogoValues(json)) {
        addCandidate(candidates, seen, {
          url: resolveUrl(raw, pageUrl),
          source: "json-ld-logo",
          priority: 9000,
          declaredSize: 512,
        });
      }
    } catch {
      // Ignore malformed structured data.
    }
  }
}

function discoverOpenGraphCandidates(html, pageUrl, candidates, seen) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const attrs = attrsFor(tag);
    const key = String(attrs.property || attrs.name || "").toLowerCase();
    if (key !== "og:image" && key !== "twitter:image") continue;

    const url = resolveUrl(attrs.content, pageUrl);
    if (!url || !/logo|icon|brand/i.test(url)) continue;
    addCandidate(candidates, seen, {
      url,
      source: "open-graph-logo",
      priority: 5200,
      declaredSize: 512,
    });
  }
}

async function fetchWithTimeout(url, accept) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    return await fetch(url, {
      cache: "no-store",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        Accept: accept,
        "User-Agent": USER_AGENT,
      },
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchText(url, accept) {
  const response = await fetchWithTimeout(url, accept);
  if (!response.ok) return null;

  const contentLength = Number(response.headers.get("content-length") || 0);
  if (contentLength > MAX_IMAGE_BYTES) return null;

  return response.text();
}

async function discoverManifestCandidates(manifestUrl, candidates, seen) {
  try {
    const raw = await fetchText(manifestUrl, JSON_ACCEPT);
    if (!raw) return;

    const manifest = JSON.parse(raw);
    const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
    icons
      .map((icon) => {
        const declaredSize = declaredSizeFromSizes(icon.sizes);
        return {
          url: resolveUrl(icon.src, manifestUrl),
          source: "manifest-icon",
          priority: String(icon.type || "").includes("svg") ? 8300 : 7400,
          declaredSize: declaredSize || 192,
        };
      })
      .sort((a, b) => (b.declaredSize || 0) - (a.declaredSize || 0))
      .forEach((candidate) => addCandidate(candidates, seen, candidate));
  } catch {
    // Manifest discovery is best effort.
  }
}

async function discoverSiteCandidates(domain, candidates, seen) {
  const manifestUrls = new Set();
  const pages = [`https://${domain}/`];

  for (const pageUrl of pages) {
    try {
      const html = await fetchText(pageUrl, HTML_ACCEPT);
      if (!html) continue;

      discoverHtmlCandidates(html, pageUrl, candidates, seen, manifestUrls);
      discoverJsonLdCandidates(html, pageUrl, candidates, seen);
      discoverOpenGraphCandidates(html, pageUrl, candidates, seen);
      break;
    } catch {
      // Try the next homepage form.
    }
  }

  await Promise.all([...manifestUrls].slice(0, 3).map((manifestUrl) => discoverManifestCandidates(manifestUrl, candidates, seen)));
}

async function overrideCandidates(domain) {
  try {
    const overrides = JSON.parse(await fs.readFile(OVERRIDES_PATH, "utf8"));
    const entry = overrides[domain];
    const url = typeof entry === "string" ? entry : entry?.url;
    return url ? [{ url, source: "override", priority: 20000, declaredSize: 1024 }] : [];
  } catch {
    return [];
  }
}

function pngDimensions(bytes) {
  if (bytes.length < 24) return null;
  if (!bytes.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function gifDimensions(bytes) {
  if (bytes.length < 10) return null;
  const header = bytes.slice(0, 6).toString("ascii");
  if (header !== "GIF87a" && header !== "GIF89a") return null;
  return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
}

function icoDimensions(bytes) {
  if (bytes.length < 6) return null;
  if (bytes.readUInt16LE(0) !== 0 || ![1, 2].includes(bytes.readUInt16LE(2))) return null;

  const count = Math.min(bytes.readUInt16LE(4), 20);
  let best = 0;
  for (let index = 0; index < count; index += 1) {
    const offset = 6 + index * 16;
    if (bytes.length < offset + 16) break;
    const width = bytes[offset] || 256;
    const height = bytes[offset + 1] || 256;
    best = Math.max(best, width, height);
  }

  return best ? { width: best, height: best } : null;
}

function jpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }

    const marker = bytes[offset + 1];
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2) return null;

    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb)) {
      return {
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      };
    }

    offset += 2 + length;
  }

  return null;
}

function webpDimensions(bytes) {
  if (bytes.length < 30) return null;
  if (bytes.slice(0, 4).toString("ascii") !== "RIFF" || bytes.slice(8, 12).toString("ascii") !== "WEBP") return null;

  const chunk = bytes.slice(12, 16).toString("ascii");
  if (chunk === "VP8X") {
    return {
      width: 1 + bytes.readUIntLE(24, 3),
      height: 1 + bytes.readUIntLE(27, 3),
    };
  }

  return null;
}

function svgDetails(bytes) {
  const text = bytes.slice(0, 4096).toString("utf8");
  if (!/<svg[\s>]/i.test(text)) return null;

  const viewBox = text.match(/viewBox=["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  if (viewBox) {
    return { vector: true, width: Number(viewBox[1]), height: Number(viewBox[2]) };
  }

  const width = text.match(/\bwidth=["']([\d.]+)/i);
  const height = text.match(/\bheight=["']([\d.]+)/i);
  return {
    vector: true,
    width: width ? Number(width[1]) : null,
    height: height ? Number(height[1]) : null,
  };
}

function imageDetails(bytes, contentType, url) {
  const type = String(contentType || contentTypeFromUrl(url) || "").split(";")[0].toLowerCase();
  const svg = type.includes("svg") || svgDetails(bytes);
  if (svg) return { isImage: true, contentType: "image/svg+xml", ...svgDetails(bytes), vector: true };

  const dimensions =
    pngDimensions(bytes) ||
    jpegDimensions(bytes) ||
    webpDimensions(bytes) ||
    gifDimensions(bytes) ||
    icoDimensions(bytes);

  if (dimensions) {
    return { isImage: true, contentType: type || contentTypeFromUrl(url) || "image/png", ...dimensions, vector: false };
  }

  if (type.startsWith("image/")) {
    return { isImage: true, contentType: type, width: null, height: null, vector: false };
  }

  return { isImage: false };
}

function scoreLogo(candidate, details, byteLength) {
  const width = Number(details.width || 0);
  const height = Number(details.height || 0);
  const maxDim = Math.max(width, height, candidate.declaredSize || 0);
  const minDim = Math.min(width || maxDim, height || maxDim);
  const ratio = minDim ? maxDim / minDim : 1;

  let score = candidate.priority || 0;
  score += Math.min(candidate.declaredSize || 0, 512) * 2;
  score += details.vector ? 4200 : Math.min(maxDim || 0, 512) * 6;
  score += Math.min(byteLength / 1024, 300);

  if (ratio <= 1.35) score += 180;
  else if (ratio >= 4) score -= 420;
  else if (ratio >= 2.5) score -= 160;

  if (candidate.source === "open-graph-logo") score -= 900;

  return score;
}

async function fetchCandidate(candidate) {
  try {
    const response = await fetchWithTimeout(candidate.url, IMAGE_ACCEPT);
    if (!response.ok) return null;

    const contentLength = Number(response.headers.get("content-length") || 0);
    if (contentLength > MAX_IMAGE_BYTES) return null;

    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null;

    const details = imageDetails(bytes, response.headers.get("content-type"), candidate.url);
    if (!details.isImage) return null;

    return {
      bytes,
      contentType: details.contentType || response.headers.get("content-type") || contentTypeFromUrl(candidate.url) || "image/png",
      details,
      score: scoreLogo(candidate, details, bytes.length),
      source: candidate.source,
      sourceUrl: candidate.url,
    };
  } catch {
    return null;
  }
}

async function bestLogoForDomain(domain) {
  const seen = new Set();
  const candidates = [];

  for (const candidate of await overrideCandidates(domain)) addCandidate(candidates, seen, candidate);
  await discoverSiteCandidates(domain, candidates, seen);
  for (const candidate of directCandidates(domain)) addCandidate(candidates, seen, candidate);
  for (const candidate of providerCandidates(domain)) addCandidate(candidates, seen, candidate);

  candidates.sort((a, b) => {
    const declaredDelta = (b.declaredSize || 0) - (a.declaredSize || 0);
    return (b.priority || 0) - (a.priority || 0) || declaredDelta;
  });

  const ranked = candidates.slice(0, MAX_CANDIDATES);
  let best = null;

  for (const batch of [ranked.slice(0, 10), ranked.slice(10)]) {
    if (batch.length === 0) continue;

    const logos = (await Promise.all(batch.map(fetchCandidate))).filter(Boolean);
    for (const logo of logos) {
      if (!best || logo.score > best.score) best = logo;
    }

    if (best?.score >= 9000) break;
  }

  return best;
}

async function readCachedLogo(domain) {
  try {
    const [bytes, metaRaw] = await Promise.all([
      fs.readFile(cachePathForDomain(domain)),
      fs.readFile(metaPathForDomain(domain), "utf8"),
    ]);
    const meta = JSON.parse(metaRaw);
    return {
      bytes,
      contentType: meta.contentType || "image/png",
    };
  } catch {
    return null;
  }
}

async function writeCachedLogo(domain, logo) {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await Promise.all([
    fs.writeFile(cachePathForDomain(domain), logo.bytes),
    fs.writeFile(
      metaPathForDomain(domain),
      `${JSON.stringify({
        contentType: logo.contentType,
        source: logo.source,
        sourceUrl: logo.sourceUrl,
        score: Math.round(logo.score),
        width: logo.details.width || null,
        height: logo.details.height || null,
        vector: Boolean(logo.details.vector),
        cachedAt: new Date().toISOString(),
      }, null, 2)}\n`,
    ),
  ]);
}

function imageResponse(bytes, contentType) {
  return new NextResponse(bytes, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": `public, max-age=${CACHE_MAX_AGE_SECONDS}, immutable`,
    },
  });
}

export async function GET(req) {
  const domain = normalizeDomain(new URL(req.url).searchParams.get("domain"));
  if (!domain) {
    return NextResponse.json({ error: "Missing domain." }, { status: 400 });
  }

  const cached = await readCachedLogo(domain);
  if (cached) {
    return imageResponse(cached.bytes, cached.contentType);
  }

  const logo = await bestLogoForDomain(domain);
  if (!logo) {
    return NextResponse.json({ error: "Logo not found." }, { status: 404 });
  }

  await writeCachedLogo(domain, logo);
  return imageResponse(logo.bytes, logo.contentType);
}
