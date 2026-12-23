import test from "node:test";
import assert from "node:assert/strict";
import { humanViewRow, recordHumanView } from "../functions/_edge-audience.js";

const BOT = /bot|crawl/i;
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36";
const NAV = { "user-agent": CHROME, "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
const html = (status = 200) =>
  new Response(status === 304 ? null : "<p>", { status, headers: status === 304 ? {} : { "content-type": "text/html; charset=utf-8" } });
const row = (headers = {}, path = "/page/", response = html()) =>
  humanViewRow(new Request(`https://example.com${path}`, { headers: { ...NAV, ...headers } }), response, "demo", BOT);

test("a browser view stores only the anonymous fields", () => {
  const r = row(
    { referer: "https://chatgpt.com/c/private-id", "cf-ipcountry": "FR", "cf-connecting-ip": "203.0.113.9", cookie: "sid=1" },
    "/page/?email=a@b.fr&utm_source=ChatGPT.com",
  );
  assert.deepEqual(Object.keys(r).sort(), [
    "country", "created_at", "is_bot", "path", "referrer_domain", "site", "surface", "utm_medium", "utm_source",
  ]);
  assert.equal(r.path, "/page/");
  assert.equal(r.referrer_domain, "chatgpt.com");
  assert.equal(r.utm_source, "chatgpt.com");
  assert.match(r.created_at, /:00:00\.000Z$/);
  assert.doesNotMatch(JSON.stringify(r), /203\.0\.113|private-id|a@b|sid=|Mozilla/);
});

test("bots, prefetches, assets, admin pages and errors are not counted", () => {
  assert.equal(row({ "user-agent": "GPTBot/1.2" }), null);
  assert.equal(row({ "sec-purpose": "prefetch" }), null);
  assert.equal(row({}, "/logo.png"), null);
  assert.equal(row({}, "/admin/stats/"), null);
  assert.equal(row({}, "/page/", html(404)), null);
  const undeclared = new Request("https://example.com/", { headers: { "user-agent": CHROME } });
  assert.equal(humanViewRow(undeclared, html(), "demo", BOT), null);
  assert.ok(row({}, "/page/", html(304)));
});

test("nothing is sent without credentials and a failing collector never throws", async () => {
  const original = globalThis.fetch;
  const calls = [];
  const pending = [];
  globalThis.fetch = async (url) => { calls.push(url); throw new Error("down"); };
  try {
    const context = (env) => ({ env, request: new Request("https://example.com/", { headers: NAV }), waitUntil: (p) => pending.push(p) });
    recordHumanView(context({}), html(), "demo", BOT);
    assert.equal(calls.length, 0);
    recordHumanView(context({ COLLECTOR_SUPABASE_URL: "https://db.example", COLLECTOR_SUPABASE_ANON_KEY: "k" }), html(), "demo", BOT);
    await Promise.all(pending);
    assert.deepEqual(calls, ["https://db.example/rest/v1/page_views"]);
  } finally {
    globalThis.fetch = original;
  }
});
