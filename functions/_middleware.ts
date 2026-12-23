// CF Pages middleware : three responsibilities.
//   1. Force canonical host (www, .com -> apex .fr) via 301.
//   2. Server-side bot crawl logger : log HTML GETs from bot UAs to Supabase
//      page_views with is_bot=true (captures GPTBot/ClaudeBot/PerplexityBot
//      which the consent-gated client JS beacon misses).
//   3. Keep crawler directives consistent on 404 responses.
//   4. Inject CSP security header.

import { recordHumanView } from "./_edge-audience.js";
import { verifyOpenAIBot } from "./_oai-verify";
import { bpeAssetPolicy } from "./_bpe-policy.js";
import { getSupabaseSecretKey, supabaseHeaders } from "./_supabase.js";

const BOT_RE =
  /bot|crawl|spider|slurp|lighthouse|headless|curl|wget|python|httpx|scrap|fetch|monitor|preview|vercel|facebookexternalhit|whatsapp|telegram|skypeuripreview|linkedinbot|twitterbot|duckduckbot|yandex|semrush|ahrefs|mj12bot|dotbot|petalbot|seznambot|applebot|ccbot|claudebot|gptbot|google-extended|perplexitybot|youbot|amazonbot|bytespider|duckassistbot|chatgpt-user|oai-searchbot|anthropic|cohere|diffbot|archive|uptime|pingdom|gtmetrix|Nexus 5X Build\/MMB29P/i;

const ASSET_EXT =
  /\.(js|mjs|css|png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|otf|eot|map|json|xml|txt|mp4|webm|mp3|pdf|zip)$/i;

// These utility/partner pages intentionally stay reachable but must not be
// indexed. The response header gives crawlers one unambiguous directive.
const NOINDEX_PATHS = new Set([
  '/pages/efficity',
  '/pages/llms-txt',
]);

interface Env {
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
}

function logBotIfRelevant(
  request: Request,
  response: Response,
  env: Env,
  waitUntil: (p: Promise<unknown>) => void,
): void {
  try {
    if (request.method !== "GET") return;
    const url = new URL(request.url);
    const path = url.pathname;
    if (ASSET_EXT.test(path)) return;
    if (path.startsWith("/api/")) return;
    if (path.startsWith("/_astro/") || path.startsWith("/_worker")) return;

    const ua = request.headers.get("user-agent") || "";
    if (!ua || !BOT_RE.test(ua)) return;

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/html")) return;

    const secretKey = getSupabaseSecretKey(env);
    if (!env.SUPABASE_URL || !secretKey) return;

    const ip = request.headers.get("cf-connecting-ip") || "";
    const base = {
      path: path.slice(0, 500),
      referrer: (request.headers.get("referer") || "").slice(0, 500) || null,
      user_agent: ua.slice(0, 500),
      is_bot: true,
      country: request.headers.get("cf-ipcountry") || null,
      city: request.headers.get("cf-ipcity") || null,
    };

    waitUntil(
      (async () => {
        // Verify OpenAI bots against published IP ranges so spoofed "ChatGPT-User"
        // UAs land as bot_verified=false instead of inflating the live-fetch KPI.
        const { bot, verified } = await verifyOpenAIBot(ua, ip);
        const payload = { ...base, bot_name: bot, bot_verified: verified };
        await fetch(`${env.SUPABASE_URL}/rest/v1/page_views`, {
          method: "POST",
          headers: supabaseHeaders(secretKey, "return=minimal"),
          body: JSON.stringify(payload),
        }).catch(() => null);
      })(),
    );
  } catch {
    // silent
  }
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const url = new URL(context.request.url);

  // (1) 301 canonical host : all variants -> score-immo.fr
  const redirectHosts = new Set([
    'www.score-immo.fr',
    'score-immo.com',
    'www.score-immo.com',
  ]);
  if (redirectHosts.has(url.hostname)) {
    const target = new URL(context.request.url);
    target.hostname = 'score-immo.fr';
    return Response.redirect(target.toString(), 301);
  }

  const bpePolicy = bpeAssetPolicy(url.pathname);
  if (bpePolicy?.expired) return new Response('Equipment snapshot expired', {
    status: 410, headers: { 'Cache-Control':'no-store', 'X-Robots-Tag':'noindex, nofollow' },
  });

  const response = await context.next();
  recordHumanView(context, response, "score-immo", BOT_RE);

  // (2) Bot crawl logger (no-op for assets/non-HTML/non-bot/no-env-vars)
  logBotIfRelevant(context.request, response, context.env, context.waitUntil);

  // (3) Custom 404s and explicit noindex pages receive one response directive.
  const headers = new Headers(response.headers);
  if (bpePolicy) {
    headers.set('x-robots-tag','noindex, nofollow');
    headers.set('cache-control',`public, max-age=${bpePolicy.cacheSeconds}, must-revalidate`);
  }
  const normalizedPath = url.pathname.replace(/\/$/, '') || '/';
  if (response.status === 404 || NOINDEX_PATHS.has(normalizedPath)) {
    headers.set('x-robots-tag', 'noindex, follow');
  }

  // (4) CSP header injection
  if (!headers.has('content-security-policy')) {
    headers.set(
      'content-security-policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://afvtxiklivnmakqixkml.supabase.co https://www.googletagmanager.com https://connect.facebook.net",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' https: data:",
        "connect-src 'self' https://afvtxiklivnmakqixkml.supabase.co https://*.google-analytics.com https://*.analytics.google.com https://*.g.doubleclick.net https://www.googleadservices.com https://www.google.com https://www.google.fr https://ad.doubleclick.net https://www.facebook.com",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self' https://app.score-immo.fr",
      ].join('; ')
    );
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
