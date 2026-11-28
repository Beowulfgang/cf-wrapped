import { build, TONES, type Tone, type Wrapped } from "./build.ts";
import { collect, TokenError } from "./collect.ts";
import { demoRaw } from "./demo.ts";

interface Env {
  ASSETS: Fetcher;
  WRAPS: KVNamespace;
  CREATE_LIMITER?: RateLimit;
  /** Anonymous event counts (see `count`). Optional so local dev and forks work without it. */
  STATS?: AnalyticsEngineDataset;
  /** Public id of the Cloudflare OAuth client (PKCE, no secret). Empty disables "Log in with Cloudflare". */
  OAUTH_CLIENT_ID?: string;
  /** "true" shows the login button to everyone. Keep "false" until the OAuth client is public, or other people get an error from Cloudflare. */
  LOGIN_ENABLED?: string;
  /** Set to "1" in .dev.vars to print Cloudflare API error messages locally. Never set in production. */
  DEBUG_ERRORS?: string;
}

interface Stored {
  wrapped: Wrapped;
  /** SHA-256 of the delete key. The key itself only ever lives in the creator's browser. */
  deleteHash: string;
}

const TTL_SECONDS = 400 * 86_400;
const ID_RE = /^[A-Za-z0-9]{12}$/;
const OAUTH_AUTHORIZE = "https://dash.cloudflare.com/oauth2/auth";
const OAUTH_TOKEN = "https://dash.cloudflare.com/oauth2/token";
const OAUTH_REVOKE = "https://dash.cloudflare.com/oauth2/revoke";
// All read-only, and the narrowest scope Cloudflare offers for each thing the story shows.
// Keep in sync with the scopes registered on the OAuth client (see README).
export const OAUTH_SCOPES = [
  "zone.read",
  "analytics.read",
  "account-analytics.read",
  "workers-scripts.metadata_read",
  "workers-kv-storage.metadata_read",
  "workers-r2.metadata_read",
  "d1.metadata_read",
  "pages.metadata_read",
  "registrar-domains.read",
  "argotunnel.read",
  "access-app.read",
  "challenge-widgets.read",
  "queues.metadata_read",
  "stream.metadata_read",
  "images.metadata_read",
  "aig.metadata_read",
];
const OAUTH_COOKIE = "wrapped_oauth";
const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/**
 * Adds one to an anonymous counter. Only the event name and a couple of fixed labels are recorded:
 * never a Wrapped id, an IP address, a name, or anything from someone's Cloudflare account.
 */
function count(env: Env, event: string, a = "", b = ""): void {
  try {
    env.STATS?.writeDataPoint({ indexes: [event], blobs: [event, a, b], doubles: [1] });
  } catch {}
}

/** A failure with a message that is safe and useful to show the visitor. */
class UserError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === "/api/wrapped" && request.method === "POST") return await createFromForm(request, env);
      if (path === "/api/config" && request.method === "GET") return json({ login: !!env.OAUTH_CLIENT_ID && env.LOGIN_ENABLED === "true" });
      const card = path.match(/^\/api\/wrapped\/([^/]+)\/card$/);
      if (card && request.method === "PUT") return await saveCard(card[1], request, env);
      const cardImage = path.match(/^\/w\/([^/]+)\/card\.png$/);
      if (cardImage && request.method === "GET") return await serveCard(cardImage[1], request, env);
      const api = path.match(/^\/api\/wrapped\/([^/]+)$/);
      if (api && request.method === "GET") return await read(api[1], env);
      if (api && request.method === "DELETE") return await remove(api[1], request, env);
      if (path === "/oauth/login" && request.method === "GET") return await oauthLogin(url, env);
      if (path === "/oauth/callback" && request.method === "GET") return await oauthCallback(request, url, env);
      const page = path.match(/^\/w\/([^/]+)\/?$/);
      if (page && request.method === "GET") return await storyPage(page[1], request, env);
      if (path.startsWith("/api/") || path.startsWith("/oauth/")) return json({ error: "Not found" }, 404);
      return env.ASSETS.fetch(request);
    } catch {
      // Deliberately no error detail in logs or responses: a request may carry a token.
      return json({ error: "Something went wrong on our side. Try again in a minute." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

// ---- creating a Wrapped ------------------------------------------------------

async function rateLimit(request: Request, env: Env): Promise<void> {
  if (!env.CREATE_LIMITER) return;
  // The IP is used as a short-lived rate-limit key only. It is never stored by this app.
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await env.CREATE_LIMITER.limit({ key: ip });
  if (!success) throw new UserError("Too many tries. Wait a minute and go again.", 429, "slow_down");
}

/** Reads the account with `token`, stores the summary, and returns its id. The token is not kept. */
async function createWrapped(token: string, name: string, hideNames: boolean, tone: Tone, env: Env): Promise<{ id: string; deleteKey: string }> {
  let wrapped: Wrapped;
  try {
    const debug = env.DEBUG_ERRORS === "1" ? (m: string) => console.log("[collect]", m) : undefined;
    wrapped = build(await collect(token, new Date(), fetch, debug), { name, hideNames, tone });
  } catch (err) {
    if (err instanceof TokenError) throw new UserError(err.message, 400, "rejected");
    throw new UserError("Could not read your Cloudflare account. Try again in a minute.", 502, "unreachable");
  }
  if (!wrapped.http && !wrapped.workers && !wrapped.zones.count && !wrapped.domains) {
    throw new UserError("That worked, but there are no sites or Workers to see. Check which account and permissions you granted.", 400, "empty");
  }
  const id = randomId(12);
  const deleteKey = randomId(32);
  const stored: Stored = { wrapped, deleteHash: await sha256(deleteKey) };
  try {
    await env.WRAPS.put(`w:${id}`, JSON.stringify(stored), { expirationTtl: TTL_SECONDS });
  } catch {
    throw new UserError("We have made as many Wrappeds as we can store today. Come back tomorrow.", 503, "full");
  }
  return { id, deleteKey };
}

async function createFromForm(request: Request, env: Env): Promise<Response> {
  // Only accept posts from this site's own form.
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Forbidden" }, 403);
  try {
    await rateLimit(request, env);
    const body: any = await request.json().catch(() => null);
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    if (!/^[A-Za-z0-9_-]{30,200}$/.test(token)) {
      throw new UserError("That doesn't look like a Cloudflare API token. Paste the token shown right after you create it.", 400, "format");
    }
    const made = await createWrapped(token, cleanName(body?.name), body?.hideNames !== false, cleanTone(body?.tone), env);
    count(env, "created", "token", cleanTone(body?.tone));
    return json(made, 201);
  } catch (err) {
    if (err instanceof UserError) {
      count(env, "create_failed", "token", err.code);
      return json({ error: err.message }, err.status);
    }
    throw err;
  }
}

// ---- "Log in with Cloudflare" (OAuth authorization code + PKCE) --------------

async function oauthLogin(url: URL, env: Env): Promise<Response> {
  if (!env.OAUTH_CLIENT_ID) return redirect("/?error=login_off");
  count(env, "login_started");
  const state = randomId(32);
  const verifier = randomId(64);
  const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  // The visitor's choices ride along in a short-lived cookie that only the callback can read.
  const pending = { state, verifier, name: cleanName(url.searchParams.get("name")), hideNames: url.searchParams.get("show") !== "1", tone: cleanTone(url.searchParams.get("tone")) };
  const to = new URL(OAUTH_AUTHORIZE);
  to.search = new URLSearchParams({
    response_type: "code",
    client_id: env.OAUTH_CLIENT_ID,
    redirect_uri: `${url.origin}/oauth/callback`,
    scope: OAUTH_SCOPES.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return redirect(to.toString(), {
    "Set-Cookie": `${OAUTH_COOKIE}=${base64url(new TextEncoder().encode(JSON.stringify(pending)))}; Path=/oauth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
  });
}

async function oauthCallback(request: Request, url: URL, env: Env): Promise<Response> {
  const clear = { "Set-Cookie": `${OAUTH_COOKIE}=; Path=/oauth; Max-Age=0; HttpOnly; Secure; SameSite=Lax` };
  const fail = (code: string) => {
    count(env, "create_failed", "login", code);
    return redirect(`/?error=${code}`, clear);
  };
  if (!env.OAUTH_CLIENT_ID) return fail("login_off");
  if (url.searchParams.get("error")) return fail(url.searchParams.get("error") === "access_denied" ? "denied" : "login_failed");

  const cookie = (request.headers.get("Cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${OAUTH_COOKIE}=([A-Za-z0-9_-]+)`))?.[1];
  let pending: { state: string; verifier: string; name: string; hideNames: boolean; tone?: string } | null = null;
  try {
    pending = cookie ? JSON.parse(new TextDecoder().decode(fromBase64url(cookie))) : null;
  } catch {}
  const code = url.searchParams.get("code");
  if (!pending || !code || !pending.state || pending.state !== url.searchParams.get("state")) return fail("login_failed");

  let token = "";
  try {
    await rateLimit(request, env);
    const res = await fetch(OAUTH_TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: `${url.origin}/oauth/callback`,
        client_id: env.OAUTH_CLIENT_ID,
        code_verifier: pending.verifier,
      }),
    });
    const body: any = await res.json().catch(() => null);
    token = typeof body?.access_token === "string" ? body.access_token : "";
    if (!res.ok || !token) {
      if (env.DEBUG_ERRORS === "1") console.log("[oauth] token exchange failed", res.status, body?.error, body?.error_description);
      return fail("login_failed");
    }
    const { id, deleteKey } = await createWrapped(token, cleanName(pending.name), pending.hideNames !== false, cleanTone(pending.tone), env);
    count(env, "created", "login", cleanTone(pending.tone));
    // The delete key goes in the URL fragment, which browsers never send to any server.
    return redirect(`/w/${id}#k=${deleteKey}`, clear);
  } catch (err) {
    if (err instanceof UserError) return fail(err.code);
    return fail("unreachable");
  } finally {
    // Hand the access back as soon as the numbers are read, whether or not it worked.
    if (token) {
      await fetch(OAUTH_REVOKE, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token, client_id: env.OAUTH_CLIENT_ID }),
      }).catch(() => {});
    }
  }
}

// ---- reading and deleting ----------------------------------------------------

async function load(id: string, env: Env): Promise<Stored | null> {
  const demo = id.match(/^demo(?:-(vibes|plain))?$/);
  if (demo) return { wrapped: build(demoRaw(), { name: "Dana", hideNames: false, tone: cleanTone(demo[1]) }), deleteHash: "" };
  if (!ID_RE.test(id)) return null;
  return env.WRAPS.get<Stored>(`w:${id}`, "json");
}

async function read(id: string, env: Env): Promise<Response> {
  const stored = await load(id, env);
  if (!stored) return json({ error: "This Wrapped doesn't exist, or its owner deleted it." }, 404);
  count(env, "viewed", id.startsWith("demo") ? "demo" : "real", stored.wrapped.tone);
  return json(stored.wrapped, 200, { "Cache-Control": "private, max-age=60" });
}

async function remove(id: string, request: Request, env: Env): Promise<Response> {
  const stored = ID_RE.test(id) ? await env.WRAPS.get<Stored>(`w:${id}`, "json") : null;
  if (!stored) return json({ error: "Not found" }, 404);
  const key = request.headers.get("X-Delete-Key") ?? "";
  if (!key || (await sha256(key)) !== stored.deleteHash) return json({ error: "Only the person who made this can delete it." }, 403);
  await Promise.all([env.WRAPS.delete(`w:${id}`), env.WRAPS.delete(`c:${id}`)]);
  count(env, "deleted");
  return json({ deleted: true });
}

// ---- link-preview card -------------------------------------------------------
// Workers on the free plan can't render images, so the creator's browser draws the card and stores it here.

const CARD_MAX_BYTES = 600_000;

async function saveCard(id: string, request: Request, env: Env): Promise<Response> {
  const stored = ID_RE.test(id) ? await env.WRAPS.get<Stored>(`w:${id}`, "json") : null;
  if (!stored) return json({ error: "Not found" }, 404);
  const key = request.headers.get("X-Delete-Key") ?? "";
  if (!key || (await sha256(key)) !== stored.deleteHash) return json({ error: "Forbidden" }, 403);
  try {
    await rateLimit(request, env);
  } catch {
    return json({ error: "Slow down" }, 429);
  }
  if (Number(request.headers.get("Content-Length") ?? 0) > CARD_MAX_BYTES) return json({ error: "Too large" }, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  // Must be a PNG of exactly 1200x630: signature, then the IHDR chunk's width and height.
  const view = new DataView(bytes.buffer);
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b);
  if (bytes.length > CARD_MAX_BYTES || bytes.length < 33 || !png || view.getUint32(16) !== 1200 || view.getUint32(20) !== 630) {
    return json({ error: "Not a valid card image" }, 400);
  }
  await env.WRAPS.put(`c:${id}`, bytes, { expirationTtl: TTL_SECONDS });
  return json({ saved: true });
}

async function serveCard(id: string, request: Request, env: Env): Promise<Response> {
  const image = ID_RE.test(id) ? await env.WRAPS.get(`c:${id}`, "arrayBuffer") : null;
  if (!image) return env.ASSETS.fetch(new Request(new URL("/og.png", request.url)));
  return new Response(image, {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" },
  });
}

async function storyPage(id: string, request: Request, env: Env): Promise<Response> {
  const stored = await load(id, env);
  // A fresh request (no conditional headers) so the asset always comes back with a body.
  const page = await env.ASSETS.fetch(new Request(new URL("/story", request.url)));
  const headers = new Headers(page.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  headers.set("Cache-Control", "no-cache");
  headers.delete("ETag");
  if (!stored) return new Response(page.body, { status: 404, headers });
  const w = stored.wrapped;
  const who = w.name ? `${w.name}'s` : "A";
  const title = `${who} ${w.year} on Cloudflare, Wrapped`;
  const description = w.http
    ? `${compact(w.http.requests)} requests, ${w.http.countryCount} ${w.http.countryCount === 1 ? "country" : "countries"}, and one verdict: ${w.persona.title}.`
    : `The verdict: ${w.persona.title}.`;
  return new HTMLRewriter()
    .on("title", { element: (el) => void el.setInnerContent(title) })
    .on('meta[property="og:title"]', { element: (el) => void el.setAttribute("content", title) })
    .on('meta[name="description"], meta[property="og:description"]', { element: (el) => void el.setAttribute("content", description) })
    .on('meta[property="og:image"], meta[name="twitter:image"]', { element: (el) => void el.setAttribute("content", `${new URL(request.url).origin}/w/${id}/card.png`) })
    .on('meta[property="og:url"]', { element: (el) => void el.setAttribute("content", `${new URL(request.url).origin}/w/${id}`) })
    .transform(new Response(page.body, { status: 200, headers }));
}

// ---- helpers -------------------------------------------------------------------

function cleanTone(value: unknown): Tone {
  return TONES.includes(value as Tone) ? (value as Tone) : "roast";
}
function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  // Drop control, zero-width and text-direction characters, then cut by whole characters.
  const cleaned = value.replace(/[\u0000-\u001f\u007f<>​-‏‪-‮⁦-⁩]/g, "").trim();
  return [...cleaned].slice(0, 30).join("").trim();
}
function compact(n: number): string {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}
function randomId(length: number): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
  const limit = Math.floor(256 / alphabet.length) * alphabet.length;
  let out = "";
  // Rejection sampling keeps the id uniformly random.
  for (let i = 0; i < bytes.length && out.length < length; i++) {
    if (bytes[i] < limit) out += alphabet[bytes[i] % alphabet.length];
  }
  return out.length === length ? out : randomId(length);
}
async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function base64url(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64url(text: string): Uint8Array {
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}
function redirect(location: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", ...headers } });
}
function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers },
  });
}
