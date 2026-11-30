import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react";

type Store = {
  id: string; name: string; slug: string; android_glb_url: string;
  android_audio_url?: string | null; iphone_usdz_url: string; is_active: boolean;
};
type FormState = Omit<Store, "id" | "is_active"> & { is_active: boolean };
const EMPTY: FormState = {
  name: "", slug: "", android_glb_url: "", android_audio_url: "", iphone_usdz_url: "", is_active: true
};
const API = "/api/ar-showroom";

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
  const [launchFailed, setLaunchFailed] = useState(false);
  const [arUnavailable, setArUnavailable] = useState(false);

  useEffect(() => {
    let live = true;
    request<Omit<Store, "id" | "is_active">>(`/public/${encodeURIComponent(slug)}`)
      .then(value => { if (live) setStore({ ...value, id: "", is_active: true }); })
      .catch(reason => { if (live) setError(reason instanceof Error ? reason.message : "This AR link is unavailable."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [slug]);

  const apple = isApple();
  const android = isAndroid();
  const fallbackUrl = typeof window !== "undefined" ? window.location.href : "";

  const androidIntent = useMemo(() => {
    if (!store || !android) return "";
    const params = new URLSearchParams({
      file: store.android_glb_url,
      mode: "ar_only",
      title: store.name
    });
    if (store.android_audio_url) params.set("sound", store.android_audio_url);
    const fallbackPage = new URL(fallbackUrl);
    fallbackPage.searchParams.set("ar_fallback", "1");
    const fallback = encodeURIComponent(fallbackPage.toString());
    return `intent://arvr.google.com/scene-viewer/1.0?${params.toString()}#Intent;scheme=https;package=com.google.ar.core;action=android.intent.action.VIEW;S.browser_fallback_url=${fallback};end;`
  }, [store, android, fallbackUrl]);

  useEffect(() => {
    if (!store) return;
    if (android && new URLSearchParams(window.location.search).get("ar_fallback") === "1") {
      setArUnavailable(true);
      setLaunchFailed(true);
      return;
    }
    if (android && androidIntent) {
      // Chrome handles this intent by handing the GLB to Google's native Scene Viewer.
      // Keep a user-tappable fallback because some browsers block automatic app launches.
      const timer = window.setTimeout(() => {
        window.location.href = androidIntent;
        window.setTimeout(() => setLaunchFailed(true), 1800);
      }, 80);
      return () => window.clearTimeout(timer);
    }
    if (apple) {
      // Safari's rel="ar" link is the supported web entry point for AR Quick Look.
      // The visible fallback link remains available if automatic hand-off is blocked.
      const timer = window.setTimeout(() => {
        document.getElementById("ar-quick-look-launch")?.click();
        window.setTimeout(() => setLaunchFailed(true), 1800);
      }, 150);
      return () => window.clearTimeout(timer);
    }
    setLaunchFailed(true);
  }, [store, android, apple, androidIntent]);

  if (loading) return <main style={publicShell}><p>Preparing AR experience…</p></main>;
  if (error || !store) return <main style={publicShell}><h1>AR experience unavailable</h1><p>{error || "Store not found."}</p></main>;

  if (apple) return <main style={publicShell}>
    <a id="ar-quick-look-launch" rel="ar" href={store.iphone_usdz_url}
      style={{ ...primaryLink, position: "absolute", left: 20, bottom: 20, zIndex: 2 }}>
      <img src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" alt="" width="1" height="1" />
      Open AR experience
    </a>
    {launchFailed && <p style={{ ...panel, position: "absolute", bottom: 76, margin: 20 }}>
      Tap “Open AR experience” if AR Quick Look did not open automatically.
    </p>}
  </main>;

  if (android) return <main style={publicShell}>
    {arUnavailable ? <div style={{ ...panel, textAlign: "center", maxWidth: 380 }}>
      <h2>AR is unavailable on this device</h2>
      <p style={{ color: "#687787", lineHeight: 1.6 }}>
        Google Play Services for AR (ARCore) may be missing, disabled, or out of date. Install or update it from Google Play, update the Google app, then reopen this store link in Chrome.
      </p>
    </div> : launchFailed && <div style={{ ...panel, textAlign: "center", maxWidth: 380 }}>
      <h2>{store.name}</h2>
      <p style={{ color: "#687787", lineHeight: 1.6 }}>Tap once to open the native AR camera and place the animated model on a detected surface.</p>
      <a href={androidIntent} style={primaryLink}>Open AR experience</a>
    </div>}
  </main>;

  return <main style={publicShell}>
    <div style={{ ...panel, textAlign: "center", maxWidth: 420 }}>
      <div style={{ fontSize: 12, letterSpacing: 3, color: "#82909e" }}>TETA2 · AR SHOWROOM</div>
      <h1 style={{ fontSize: 28, margin: "16px 0 8px" }}>{store.name}</h1>
      <p style={{ color: "#687787", lineHeight: 1.6 }}>
        Open this store link on an AR-capable iPhone or Android phone to launch the camera-based experience.
      </p>
    </div>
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
