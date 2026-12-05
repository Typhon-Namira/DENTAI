import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";

const PREFIX = "teta2:ar-showroom";
const STORES_KEY = PREFIX + ":stores";
const COOKIE = "teta2_ar_session_v2";
const SESSION_SECONDS = 8 * 60 * 60;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function send(res, status, body, headers = {}) {
  res.setHeader("Cache-Control", "no-store");
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  return res.status(status).json(body);
}
function fail(res, status, message) { return send(res, status, { detail: message }); }
function env(name) { return (process.env[name] || "").trim(); }
function redisUrl() { return env("UPSTASH_REDIS_REST_URL") || env("KV_REST_API_URL"); }
function redisToken() { return env("UPSTASH_REDIS_REST_TOKEN") || env("KV_REST_API_TOKEN"); }
function configured() {
  return env("AR_ADMIN_USERNAME") && process.env.AR_ADMIN_PASSWORD &&
    env("AR_SESSION_SECRET").length >= 32 && redisUrl() && redisToken();
}
async function redis(command, ...args) {
  const base = redisUrl().replace(/\/$/, "");
  const response = await fetch(base, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${redisToken()}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify([command, ...args])
  });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || "Storage request failed");
  return data.result;
}
function b64(value) { return Buffer.from(value).toString("base64url"); }
function sign(value) {
  return createHmac("sha256", env("AR_SESSION_SECRET")).update(value).digest("base64url");
}
function issueSession(username) {
  const payload = b64(JSON.stringify({ sub: username, exp: Math.floor(Date.now()/1000) + SESSION_SECONDS }));
  const content = "v1." + payload;
  return content + "." + sign(content);
}
function validSession(req) {
  const cookie = req.headers.cookie || "";
  const token = cookie.split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const content = parts.slice(0, 2).join(".");
  const expected = Buffer.from(sign(content));
  const supplied = Buffer.from(parts[2]);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return payload.sub === env("AR_ADMIN_USERNAME") && payload.exp > Math.floor(Date.now()/1000);
  } catch { return false; }
}
function cookieHeader(token, maxAge = SESSION_SECONDS, path = "/api/ar-showroom") {
  const expiry = maxAge === 0 ? "; Expires=Thu, 01 Jan 1970 00:00:00 GMT" : "";
  return `${COOKIE}=${token}; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}${expiry}`;
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.host === req.headers.host && parsed.protocol === "https:";
  } catch { return false; }
}
function bodyOf(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  return {};
}
function validAsset(value, optional = false) {
  if ((value == null || value === "") && optional) return true;
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !!u.hostname && !u.username && !u.password;
  } catch { return false; }
}
function normalizeCreate(input) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const slug = typeof input.slug === "string" ? input.slug.trim().toLowerCase() : "";
  const android_glb_url = typeof input.android_glb_url === "string" ? input.android_glb_url.trim() : "";
  const ar_audio_url = typeof (input.ar_audio_url ?? input.android_audio_url) === "string"
    ? String(input.ar_audio_url ?? input.android_audio_url).trim() : "";
  const iphone_usdz_url = typeof input.iphone_usdz_url === "string" ? input.iphone_usdz_url.trim() : "";
  const instagram_handle = typeof input.instagram_handle === "string" ? input.instagram_handle.trim().replace(/^@/, "") : "";
  if (!instagram_handle || !/^(?!\.)(?!.*\.\.)(?!.*\.$)[A-Za-z0-9._]{1,30}$/.test(instagram_handle)) {
    throw new Error("Instagram ID is required and must be a valid username, with or without @.");
  }
  if (name.length < 2 || name.length > 160) throw new Error("Store name must be 2–160 characters.");
  if (slug.length < 2 || slug.length > 80 || !SLUG_RE.test(slug)) throw new Error("Public slug must use lowercase letters, numbers and hyphens.");
  if (!validAsset(android_glb_url) || !validAsset(iphone_usdz_url) || !validAsset(ar_audio_url, true)) {
    throw new Error("Model and audio URLs must be public HTTPS URLs.");
  }
  return { name, slug, android_glb_url, ar_audio_url: ar_audio_url || null, iphone_usdz_url,
    instagram_handle: instagram_handle || null, is_active: input.is_active !== false };
}
async function getStores() {
  const value = await redis("GET", STORES_KEY);
  if (value == null || value === "") return [];
  const normalizeLegacyAudioField = (items) => items.map(item => {
    const { android_audio_url, ...store } = item;
    return { ...store, ar_audio_url: store.ar_audio_url ?? android_audio_url ?? null };
  });
  if (Array.isArray(value)) return normalizeLegacyAudioField(value);
  if (typeof value === "string") {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return normalizeLegacyAudioField(parsed);
  }
  throw new Error("Stored AR Showroom data is invalid.");
}
async function setStores(stores) { await redis("SET", STORES_KEY, JSON.stringify(stores)); }

export default async function handler(req, res) {
  const requestUrl = new URL(req.url, `https://${req.headers.host || "localhost"}`);
  const path = (requestUrl.searchParams.get("path") || "").replace(/^\/+|\/+$/g, "");
  const method = req.method || "GET";
  if (!configured()) return fail(res, 503, "AR Showroom is not configured. Add the required Vercel environment variables.");
  if (["POST", "PATCH", "DELETE"].includes(method) && !sameOrigin(req)) return fail(res, 403, "Cross-origin request blocked.");

  try {
    if (path === "admin/login" && method === "POST") {
      const ip = String(req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
      const attempts = Number(await redis("INCR", PREFIX + ":login:" + ip));
      if (attempts === 1) await redis("EXPIRE", PREFIX + ":login:" + ip, 60);
      if (attempts > 8) return fail(res, 429, "Too many login attempts. Try again in one minute.");
      const input = bodyOf(req);
      const username = String(input.username || "").trim();
      const password = String(input.password || "");
      const expectedUser = env("AR_ADMIN_USERNAME");
      const expectedPassword = process.env.AR_ADMIN_PASSWORD || "";
      const a = Buffer.from(username), b = Buffer.from(expectedUser);
      const c = Buffer.from(password), d = Buffer.from(expectedPassword);
      const userOK = a.length === b.length && timingSafeEqual(a, b);
      const passOK = c.length === d.length && timingSafeEqual(c, d);
      if (!userOK || !passOK) return fail(res, 401, "Username or password is incorrect.");
      return send(res, 200, { authenticated: true }, { "Set-Cookie": cookieHeader(issueSession(expectedUser)) });
    }
    if (path === "admin/logout" && method === "POST") {
      return send(res, 200, { logged_out: true }, { "Set-Cookie": [cookieHeader("", 0), cookieHeader("", 0, "/")] });
    }
    if (path === "admin/session" && method === "GET") {
      return validSession(req) ? send(res, 200, { authenticated: true }) : fail(res, 401, "Administrator login is required.");
    }
    if (path.startsWith("admin/")) {
      if (!validSession(req)) return fail(res, 401, "Administrator login is required.");
      if (path === "admin/stores" && method === "GET") {
        const stores = await getStores();
        return send(res, 200, { items: stores, limit: 50, total: stores.length });
      }
      if (path === "admin/stores" && method === "POST") {
        const stores = await getStores();
        if (stores.length >= 50) return fail(res, 409, "The AR Showroom supports up to 50 stores.");
        let item;
        try { item = normalizeCreate(bodyOf(req)); } catch (error) { return fail(res, 400, error.message); }
        if (stores.some(store => store.slug === item.slug)) return fail(res, 409, "This public slug is already in use.");
        const created = { id: randomUUID(), ...item, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
        stores.push(created);
        await setStores(stores);
        return send(res, 201, created);
      }
      const match = path.match(/^admin\/stores\/([0-9a-f-]{36})$/i);
      if (match && method === "PATCH") {
        const stores = await getStores(), index = stores.findIndex(store => store.id === match[1]);
        if (index < 0) return fail(res, 404, "Store was not found.");
        const input = bodyOf(req), current = stores[index];
        const next = { ...current };
        for (const key of ["name", "android_glb_url", "ar_audio_url", "iphone_usdz_url", "instagram_handle", "is_active"]) {
          if (Object.hasOwn(input, key)) next[key] = input[key];
        }
        try {
          const checked = normalizeCreate({ ...next, slug: current.slug });
          stores[index] = { ...current, ...checked, updated_at: new Date().toISOString() };
        } catch (error) { return fail(res, 400, error.message); }
        await setStores(stores);
        return send(res, 200, stores[index]);
      }
      if (match && method === "DELETE") {
        const stores = await getStores(), next = stores.filter(store => store.id !== match[1]);
        if (next.length === stores.length) return fail(res, 404, "Store was not found.");
        await setStores(next);
        return send(res, 200, { deleted: true });
      }
    }
    const publicMatch = path.match(/^public\/([a-z0-9-]+)$/i);
    if (publicMatch && method === "GET") {
      const store = (await getStores()).find(item => item.slug === publicMatch[1] && item.is_active);
      if (!store) return fail(res, 404, "This AR showroom link is unavailable.");
      return send(res, 200, {
        name: store.name, slug: store.slug, android_glb_url: store.android_glb_url,
        ar_audio_url: store.ar_audio_url, iphone_usdz_url: store.iphone_usdz_url,
        instagram_handle: store.instagram_handle || null
      });
    }
    return fail(res, 404, "Route not found.");
  } catch (error) {
    console.error("AR Showroom API error:", error);
    return fail(res, 503, "AR Showroom storage is temporarily unavailable.");
  }
}
