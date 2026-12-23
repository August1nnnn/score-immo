// Anonymous audience count (page_views, surface='edge-anon').
// Nothing is read from or written to the visitor's device. One row per page view holds ONLY:
// site, path (no query string), referrer HOST, utm_source/utm_medium, country, hour.
// Never IP, user-agent, full referrer, city, session or any identifier.
//
// Only real browser navigations count: every current browser sends Sec-Fetch-Mode/Dest,
// most undeclared bots do not. Consented client-side rows describe the same visits,
// so analyses must never add the two surfaces together.
const ASSET_EXT = /\.[a-z0-9]{2,5}$/i;
const SKIP_PATH = /^\/(api|admin|_astro|_worker|cdn-cgi)(\/|$)/i;

export function humanViewRow(request, response, site, botPattern) {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  if (SKIP_PATH.test(url.pathname) || ASSET_EXT.test(url.pathname)) return null;

  const h = request.headers;
  const userAgent = h.get("user-agent") || "";
  if (!userAgent || botPattern.test(userAgent)) return null;
  if (h.get("sec-fetch-mode") !== "navigate" || h.get("sec-fetch-dest") !== "document") return null;
  if (/prefetch|prerender/i.test(h.get("sec-purpose") || h.get("purpose") || "")) return null;

  // 304 = browser revalidating a cached page, a real view that often has no content-type.
  const isHtml = (response.headers.get("content-type") || "").includes("text/html");
  if (response.status !== 304 && !(response.status >= 200 && response.status < 300 && isHtml)) return null;

  let referrerDomain = null;
  try {
    referrerDomain = new URL(h.get("referer")).hostname.toLowerCase().slice(0, 253) || null;
  } catch {
    // no referrer, or not a URL
  }
  const clean = (value) => (value || "").toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 64) || null;
  const hour = new Date();
  hour.setUTCMinutes(0, 0, 0);

  return {
    site,
    path: url.pathname.slice(0, 500),
    referrer_domain: referrerDomain,
    utm_source: clean(url.searchParams.get("utm_source")),
    utm_medium: clean(url.searchParams.get("utm_medium")),
    is_bot: false,
    surface: "edge-anon",
    country: h.get("cf-ipcountry") || null,
    created_at: hour.toISOString(),
  };
}

export function recordHumanView(context, response, site, botPattern) {
  try {
    const { env } = context;
    const base = env.COLLECTOR_SUPABASE_URL;
    const key = env.COLLECTOR_SUPABASE_ANON_KEY;
    if (!base || !key) return;
    const row = humanViewRow(context.request, response, site, botPattern);
    if (!row) return;
    context.waitUntil(
      fetch(`${base}/rest/v1/page_views`, {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify(row),
      }).catch(() => {}),
    );
  } catch {
    // never break the page
  }
}
