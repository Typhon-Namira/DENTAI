import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import "@google/model-viewer";

type Store = {
  id: string; name: string; slug: string; android_glb_url: string;
  android_audio_url?: string | null; iphone_usdz_url: string; is_active: boolean;
};
type FormState = Omit<Store, "id" | "is_active"> & { is_active: boolean };
const EMPTY: FormState = {
  name: "", slug: "", android_glb_url: "", android_audio_url: "", iphone_usdz_url: "", is_active: true
};
const API = "/api/ar-showroom";
const ModelViewer = "model-viewer" as any;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const route = path.startsWith("/") ? path.slice(1) : path;
  const response = await fetch(`${API}?path=${encodeURIComponent(route)}`, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {})
    }
  });
  const raw = await response.text();
  let body: any = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
  if (!response.ok) {
    const message = body?.error?.message || body?.detail || body?.message ||
      (raw ? raw.slice(0, 240) : response.statusText) || "Unknown server error";
    throw new Error(`API ${response.status}: ${message}`);
  }
  return body as T;
}
function slugify(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
}
function isApple() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
function isAndroid() { return /Android/i.test(navigator.userAgent); }

export function ARShowroomApp() {
  const path = window.location.pathname;
  const publicMatch = path.match(/^\/s\/([a-z0-9-]+)\/?$/i);
  if (publicMatch) return <PublicARStore slug={publicMatch[1]} />;
  return <AdminConsole />;
}

function PublicARStore({ slug }: { slug: string }) {
  const [store, setStore] = useState<Store | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    request<Omit<Store, "id" | "is_active">>("/public/" + encodeURIComponent(slug))
      .then(value => { if (live) setStore({ ...value, id: "", is_active: true }); })
      .catch(reason => { if (live) setError(reason instanceof Error ? reason.message : "This AR link is unavailable."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [slug]);

  const apple = isApple();
  const android = isAndroid();
  const fallback = new URL(window.location.href);
  fallback.searchParams.set("ar-fallback", "1");
  let launchHref = "";
  if (store && android) {
    const params = new URLSearchParams({
      file: store.android_glb_url,
      mode: "ar_preferred",
      title: store.name
    });
    if (store.android_audio_url) params.set("sound", store.android_audio_url);
    launchHref = "intent://arvr.google.com/scene-viewer/1.0?" + params.toString() +
      "#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=" +
      encodeURIComponent(fallback.toString()) + ";end;";
  }

  const snowflakes = Array.from({ length: 34 }, (_, index) => ({
    left: ((index * 37 + 7) % 100) + "%",
    delay: (-((index * 13) % 19)) + "s",
    duration: (12 + ((index * 7) % 13)) + "s",
    size: (5 + ((index * 11) % 9)) + "px",
    opacity: 0.35 + ((index * 17) % 60) / 100
  }));
  const snow = <div className="santa-snow" aria-hidden="true">
    {snowflakes.map((flake, i) => <i key={i} style={{ left: flake.left, animationDelay: flake.delay, animationDuration: flake.duration, width: flake.size, height: flake.size, opacity: flake.opacity }} />)}
  </div>;

  if (loading) return <main className="santa-page">{snow}<div className="santa-loading">❄️ Preparing your Christmas surprise…</div></main>;
  if (error || !store) return <main className="santa-page">{snow}<section className="santa-card"><div className="santa-brand">TETA2 · CHRISTMAS MAGIC</div><div className="santa-emoji">🎅🏻</div><h1>Սուրբ Ծննդյան անակնկալ</h1><p>{error || "This Christmas surprise is not available right now."}</p></section></main>;

  const fallbackRequested = new URLSearchParams(window.location.search).has("ar-fallback");
  return <main className="santa-page">
    {snow}
    <div className="santa-glow santa-glow-one" aria-hidden="true" />
    <div className="santa-glow santa-glow-two" aria-hidden="true" />
    <div className="santa-garland" aria-hidden="true"><span>✦</span><span>●</span><span>✧</span><span>●</span><span>✦</span><span>●</span><span>✧</span></div>
    <section className="santa-card">
      <div className="santa-brand"><span className="santa-brand-star">✦</span> TETA2 <span className="santa-brand-dot">·</span> CHRISTMAS MAGIC</div>
      <div className="santa-scene" aria-hidden="true">
        <div className="santa-tree santa-tree-left">🎄</div>
        <div className="santa-character"><div className="santa-halo">✧</div><div className="santa-hat">🎅🏻</div><div className="santa-sparkle sparkle-a">✦</div><div className="santa-sparkle sparkle-b">✧</div></div>
        <div className="santa-tree santa-tree-right">🎄</div>
        <div className="santa-gift gift-left">🎁</div><div className="santa-gift gift-right">🎁</div>
      </div>
      <div className="santa-eyebrow">A LITTLE CHRISTMAS MAGIC IS WAITING</div>
      <h1>Տես Ձմեռ Պապին<br /><em>և ստացիր քո նվերը</em></h1>
      <p className="santa-description">Միացիր կախարդական ամանորյա արկածին։ Ձմեռ Պապը քեզ համար անակնկալ ունի։</p>
      {fallbackRequested && <p className="santa-notice">Եթե AR-ը չբացվեց, ստուգիր՝ արդյոք այս սարքում տեղադրված և թարմացված են AR ծառայությունները։</p>}
      {apple ? (
        <a className="santa-cta" rel="ar" href={store.iphone_usdz_url}>
          <img src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" alt="" width="1" height="1" />
          <span className="santa-cta-icon">🎁</span>
          <span>Տես Ձմեռ Պապին և ստացիր քո նվերը</span>
          <span className="santa-cta-arrow">→</span>
        </a>
      ) : android ? (
        <a className="santa-cta" href={launchHref}>
          <span className="santa-cta-icon">🎁</span>
          <span>Տես Ձմեռ Պապին և ստացիր քո նվերը</span>
          <span className="santa-cta-arrow">→</span>
        </a>
      ) : (
        <div className="santa-cta santa-cta-disabled"><span className="santa-cta-icon">🎁</span><span>Բացիր այս հղումը iPhone-ով կամ Android-ով</span></div>
      )}
      <div className="santa-footnote"><span>❄</span> Ձմեռային հրաշքը սկսվում է մեկ հպումով <span>❄</span></div>
    </section>
    <div className="santa-bottom" aria-hidden="true"><span>✧</span> MAKE A WISH <span>✧</span></div>
  </main>;
}
function AdminConsole() {
  const [token, setToken] = useState("");
  const [sessionChecked, setSessionChecked] = useState(false);
  const [username, setUsername] = useState("typhon_namira");
  const [password, setPassword] = useState("");
  const [stores, setStores] = useState<Store[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");

  async function load() {
    const result = await request<{ items?: unknown }>("/admin/stores");
    if (!Array.isArray(result.items)) {
      throw new Error("The server returned an invalid store list. Please check the AR Showroom API.");
    }
    setStores(result.items as Store[]);
  }
  useEffect(() => {
    let active = true;
    request<{ authenticated?: boolean }>("/admin/session")
      .then(result => { if (active && result.authenticated === true) setToken("authenticated"); })
      .catch(() => { if (active) setToken(""); })
      .finally(() => { if (active) setSessionChecked(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!token) return;
    load().catch(reason => {
      setError(reason instanceof Error ? reason.message : "Could not load stores.");
    });
  }, [token]);

  async function login(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      await request("/admin/login", {
        method: "POST", body: JSON.stringify({ username, password })
      });
      setPassword(""); setToken("authenticated");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Login failed"); }
    finally { setBusy(false); }
  }
  async function logout() { try { await request("/admin/logout", { method: "POST" }); } finally { setToken(""); setStores([]); } }
  function editStore(store: Store) {
    setEditing(store.id);
    setForm({
      name: store.name, slug: store.slug, android_glb_url: store.android_glb_url,
      android_audio_url: store.android_audio_url || "", iphone_usdz_url: store.iphone_usdz_url,
      is_active: store.is_active
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!token) return;
    setBusy(true); setError("");
    try {
      if (editing) {
        const { slug: _slug, ...update } = form;
        await request(`/admin/stores/${editing}`, { method: "PATCH", body: JSON.stringify(update) });
      } else {
        await request("/admin/stores", { method: "POST", body: JSON.stringify(form) });
      }
      setForm(EMPTY); setEditing(null); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Save failed"); }
    finally { setBusy(false); }
  }
  async function remove(store: Store) {
    if (!token || !window.confirm(`Delete ${store.name} and free its slug?`)) return;
    try { await request(`/admin/stores/${store.id}`, { method: "DELETE" }); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Delete failed"); }
  }
  const visibleSlots = Array.from({ length: 50 }, (_, index) => ({
    slot: index + 1, store: stores[index] || null
  })).filter(entry => !query || (entry.store &&
    `${entry.store.name} ${entry.store.slug}`.toLowerCase().includes(query.toLowerCase())));
  const publicUrl = (slug: string) => `${window.location.origin}/s/${slug}`;

  if (!sessionChecked) return <main style={publicShell}><div style={panel}>Checking administrator session…</div></main>;

  if (!token) return <main style={publicShell}>
    <form onSubmit={login} style={{ ...panel, width: "min(420px, 100%)" }}>
      <div style={{ fontSize: 12, letterSpacing: 3, color: "#8493a2" }}>TETA2 · PRIVATE ADMIN</div>
      <h1 style={{ margin: "18px 0 8px" }}>AR Showroom</h1>
      <p style={{ color: "#778493", lineHeight: 1.5 }}>Central management for up to 50 store experiences.</p>
      <label style={fieldLabel}>Username<input style={field} value={username} onChange={e => setUsername(e.target.value)} autoComplete="username" required /></label>
      <label style={fieldLabel}>Password<input style={field} type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required /></label>
      {error && <p style={{ color: "#b33" }}>{error}</p>}
      <button style={primaryButton} disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  </main>;

  return <main style={{ ...publicShell, display: "block", padding: 24 }}>
    <header style={{ maxWidth: 1180, margin: "0 auto 24px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
      <div><div style={{ fontSize: 12, letterSpacing: 3, color: "#8794a1" }}>TETA2 · CONTROL PLANE</div><h1 style={{ margin: "8px 0" }}>AR Showroom</h1><p style={{ color: "#7b8793", margin: 0 }}>One control center · 50 independent store links</p></div>
      <button style={secondaryButton} onClick={logout}>Sign out</button>
    </header>
    <div style={{ maxWidth: 1180, margin: "auto", display: "grid", gridTemplateColumns: "minmax(280px, 390px) minmax(0,1fr)", gap: 20 }}>
      <form onSubmit={save} style={panel}>
        <h2 style={{ marginTop: 0 }}>{editing ? "Edit store" : "Add a store"}</h2>
        <div style={{ color: "#778493", fontSize: 13, marginBottom: 16 }}>{stores.length} / 50 stores configured</div>
        <label style={fieldLabel}>Store name<input style={field} value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value, slug: editing ? v.slug : slugify(e.target.value) }))} required minLength={2} /></label>
        <label style={fieldLabel}>Public slug<input style={field} value={form.slug} disabled={!!editing} onChange={e => setForm(v => ({ ...v, slug: slugify(e.target.value) }))} required /></label>
        <label style={fieldLabel}>Android · GLB URL<input style={field} type="url" placeholder="https://cdn.example.com/model.glb" value={form.android_glb_url} onChange={e => setForm(v => ({ ...v, android_glb_url: e.target.value }))} required /></label>
        <label style={fieldLabel}>Android · Audio URL (optional)<input style={field} type="url" placeholder="https://cdn.example.com/audio.mp3" value={form.android_audio_url || ""} onChange={e => setForm(v => ({ ...v, android_audio_url: e.target.value }))} /></label>
        <label style={fieldLabel}>iPhone · Final USDZ URL<input style={field} type="url" placeholder="https://cdn.example.com/model-with-audio.usdz" value={form.iphone_usdz_url} onChange={e => setForm(v => ({ ...v, iphone_usdz_url: e.target.value }))} required /></label>
        <label style={{ ...fieldLabel, display: "flex", alignItems: "center", gap: 8 }}><input type="checkbox" checked={form.is_active} onChange={e => setForm(v => ({ ...v, is_active: e.target.checked }))} /> Public link active</label>
        {error && <p style={{ color: "#b33", fontSize: 13 }}>{error}</p>}
        <button style={primaryButton} disabled={busy || (!editing && stores.length >= 50)}>{busy ? "Saving…" : editing ? "Save changes" : "Create store & generate link"}</button>
        {editing && <button type="button" style={{ ...secondaryButton, width: "100%", marginTop: 8 }} onClick={() => { setEditing(null); setForm(EMPTY); }}>Cancel edit</button>}
      </form>
      <section style={{ ...panel, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>Stores</h2>
          <input style={{ ...field, maxWidth: 260 }} placeholder="Search stores…" value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <div style={{ overflowX: "auto", marginTop: 16 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead><tr>{["Store", "Status", "Public URL", "Actions"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>{visibleSlots.map(({ slot, store }) => store ? <tr key={store.id}>
              <td style={td}><strong>{String(slot).padStart(2, "0")} · {store.name}</strong><div style={{ color: "#8793a0", marginTop: 4 }}>{store.slug}</div></td>
              <td style={td}>{store.is_active ? "Active" : "Paused"}</td>
              <td style={td}><a href={publicUrl(store.slug)} target="_blank" rel="noreferrer" style={{ color: "#386f9b", overflowWrap: "anywhere" }}>{publicUrl(store.slug)}</a></td>
              <td style={td}><div style={{ display: "flex", gap: 6 }}><button style={smallButton} onClick={() => editStore(store)}>Edit</button><button style={smallButton} onClick={() => void navigator.clipboard.writeText(publicUrl(store.slug))}>Copy</button><button style={smallButton} onClick={() => void remove(store)}>Delete</button></div></td>
            </tr> : <tr key={slot}>
              <td style={td}><strong style={{ color: "#98a3ad" }}>{String(slot).padStart(2, "0")} · Available slot</strong></td>
              <td style={td}>Not configured</td><td style={td}>—</td>
              <td style={td}><button style={smallButton} onClick={() => { setEditing(null); setForm({ ...EMPTY, slug: `store-${String(slot).padStart(2, "0")}` }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Configure</button></td>
            </tr>)}</tbody>
          </table>
          {visibleSlots.length === 0 && <p style={{ color: "#7b8793" }}>No matching stores.</p>}
        </div>
      </section>
    </div>
    <style>{`@media(max-width:850px){main>div[style*="grid-template-columns"]{grid-template-columns:1fr!important}}`}</style>
  </main>;
}

const publicShell: CSSProperties = {
  minHeight: "100vh", display: "grid", placeItems: "center", padding: 20,
  background: "linear-gradient(145deg,#f5f7f9,#e8edf1)", color: "#26323d",
  fontFamily: "Inter,system-ui,-apple-system,Segoe UI,sans-serif"
};
const panel: CSSProperties = {
  background: "#fff", border: "1px solid #dce2e8", borderRadius: 16, padding: 24,
  boxShadow: "0 18px 48px rgba(38,52,66,.08)"
};
const fieldLabel: CSSProperties = { display: "grid", gap: 7, margin: "14px 0", color: "#596775", fontSize: 13, fontWeight: 600 };
const field: CSSProperties = { width: "100%", boxSizing: "border-box", border: "1px solid #d4dce3", borderRadius: 9, padding: "11px 12px", background: "#fbfcfd", color: "#26323d", outlineColor: "#8297a8" };
const primaryButton: CSSProperties = { width: "100%", border: 0, borderRadius: 9, padding: "12px 14px", background: "#354b5e", color: "#fff", fontWeight: 700, cursor: "pointer" };
const secondaryButton: CSSProperties = { border: "1px solid #d1d9e0", borderRadius: 9, padding: "10px 13px", background: "#fff", color: "#465564", cursor: "pointer" };
const smallButton: CSSProperties = { border: "1px solid #d5dde4", borderRadius: 7, padding: "6px 8px", background: "#fff", color: "#465564", cursor: "pointer", fontSize: 12 };
const primaryLink: CSSProperties = { display: "inline-block", marginTop: 18, padding: "13px 28px", borderRadius: 10, background: "#263d51", color: "#fff", textDecoration: "none", fontWeight: 700 };
const th: CSSProperties = { textAlign: "left", padding: "10px 8px", borderBottom: "1px solid #e3e8ed", color: "#778493", fontWeight: 600 };
const td: CSSProperties = { padding: "12px 8px", borderBottom: "1px solid #edf0f3", verticalAlign: "top", color: "#4f5c68" };
