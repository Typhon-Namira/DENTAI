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
// Temporary CC0 Christmas bell test sound. A store-specific URL from the admin
// panel takes precedence; replace this fallback when the final voice track is ready.
const TEST_AUDIO_URL = "https://sfxmint.com/dl/bell-toll-11.mp3";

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
  const viewerRef = useRef<any>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const arLaunchPendingRef = useRef(false);
  const arSessionActiveRef = useRef(false);
  const pageWasHiddenDuringARRef = useRef(false);
  const stopArAudio = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    try { audio.currentTime = 0; } catch { /* Ignore media reset errors. */ }
  };
  const [modelReady, setModelReady] = useState(false);
  const [arReady, setArReady] = useState(false);
  const [arMessage, setArMessage] = useState("");
  const [arStatus, setArStatus] = useState("");
  const [modelError, setModelError] = useState("");

  useEffect(() => {
    let live = true;
    request<Omit<Store, "id" | "is_active">>("/public/" + encodeURIComponent(slug))
      .then(value => {
        if (!live) return;
        setStore({ ...value, id: "", is_active: true });
        setModelReady(false);
        setArReady(false);
        setModelError("");
        setArMessage("");
      })
      .catch(reason => { if (live) setError(reason instanceof Error ? reason.message : "This AR link is unavailable."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [slug]);

  const apple = isApple();
  const android = isAndroid();
  const supportedMobile = apple || android;

  // The viewer stays visible and measurable. Its renderer and AR capability
  // detection need a real layout box before activateAR() can start a session.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !store) return;
    let disposed = false;
    let readinessTimer = 0;
    let attempts = 0;

    const refreshReadiness = () => {
      if (disposed) return;
      const loaded = Boolean(viewer.loaded);
      const canActivate = Boolean(viewer.canActivateAR);
      setModelReady(loaded);
      setArReady(loaded && canActivate);

      if ((!loaded || !canActivate) && attempts < 100) {
        attempts += 1;
        readinessTimer = window.setTimeout(refreshReadiness, 200);
      } else if (loaded && !canActivate) {
        setArMessage(
          apple
            ? "Այս սարքում Quick Look AR-ը հասանելի չէ։ Բացիր հղումը Safari-ով և ստուգիր iOS-ի թարմացումները։"
            : "Այս սարքում WebXR կամ Google Scene Viewer AR-ը հասանելի չէ։ Ստուգիր Chrome-ը և Google Play Services for AR-ը։"
        );
      }
    };

    const handleLoad = () => {
      setModelError("");
      setModelReady(true);
      refreshReadiness();
    };
    const handleError = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      const message = typeof detail?.sourceError?.message === "string"
        ? detail.sourceError.message
        : typeof detail?.message === "string" ? detail.message : "";
      setModelReady(false);
      setArReady(false);
      setModelError(message || "Մոդելը չբեռնվեց։ Ստուգիր GLB/USDZ հղումը և ֆայլի հասանելիությունը։");
    };
    const handleArStatus = (event: Event) => {
      const status = String((event as CustomEvent).detail?.status || viewer.getAttribute("ar-status") || "");
      setArStatus(status);
      if (status === "failed") {
        stopArAudio();
        arLaunchPendingRef.current = false;
        arSessionActiveRef.current = false;
        setArMessage("AR-ը չհաջողվեց գործարկել։ Ստուգիր թույլտվությունները, AR ծառայությունները և մոդելի համատեղելիությունը։");
      } else if (status === "session-started" || status === "object-placed") {
        arSessionActiveRef.current = true;
        setArMessage("");
      } else if (status === "not-presenting" || status === "session-ended") {
        if (arSessionActiveRef.current || arLaunchPendingRef.current) stopArAudio();
        arLaunchPendingRef.current = false;
        arSessionActiveRef.current = false;
      }
    };

    viewer.addEventListener("load", handleLoad);
    viewer.addEventListener("error", handleError);
    viewer.addEventListener("ar-status", handleArStatus);
    refreshReadiness();

    return () => {
      disposed = true;
      window.clearTimeout(readinessTimer);
      viewer.removeEventListener("load", handleLoad);
      viewer.removeEventListener("error", handleError);
      viewer.removeEventListener("ar-status", handleArStatus);
    };
  }, [store?.android_glb_url, store?.iphone_usdz_url, apple]);

  // Native AR viewers can temporarily background this page. Stop audio when
  // the user returns from the AR app, and also handle WebXR session end events.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        if (arLaunchPendingRef.current || arSessionActiveRef.current) {
          pageWasHiddenDuringARRef.current = true;
        }
        return;
      }
      if (document.visibilityState === "visible" && pageWasHiddenDuringARRef.current) {
        stopArAudio();
        pageWasHiddenDuringARRef.current = false;
        arLaunchPendingRef.current = false;
        arSessionActiveRef.current = false;
      }
    };
    const handlePageShow = () => {
      if (pageWasHiddenDuringARRef.current) {
        stopArAudio();
        pageWasHiddenDuringARRef.current = false;
        arLaunchPendingRef.current = false;
        arSessionActiveRef.current = false;
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pageshow", handlePageShow);
      stopArAudio();
    };
  }, []);

  // Keep activateAR() synchronous with the tap to preserve the browser gesture.
  const launchAR = () => {
    const viewer = viewerRef.current;
    if (!viewer) {
      setArMessage("AR ցուցադրիչը դեռ պատրաստ չէ։ Խնդրում ենք թարմացնել էջը։");
      return;
    }
    if (!viewer.loaded) {
      setArMessage("Մոդելը դեռ բեռնվում է։ Մի պահ սպասիր և կրկին սեղմիր։");
      return;
    }
    if (!viewer.canActivateAR) {
      setArMessage("Այս սարքում AR ռեժիմը դեռ հասանելի չէ։ Ստուգիր AR ծառայությունները և փորձիր Chrome-ով։");
      return;
    }
    try {
      setArMessage("");
      arLaunchPendingRef.current = true;
      arSessionActiveRef.current = false;
      pageWasHiddenDuringARRef.current = false;

      // Start the test/assigned audio directly from the same tap as AR.
      // Do not await play(): activateAR() must remain synchronous to retain
      // the browser's user-gesture permission.
      const audioUrl = store?.android_audio_url?.trim() || TEST_AUDIO_URL;
      try {
        if (!audioRef.current) audioRef.current = new Audio();
        const audio = audioRef.current;
        if (audio.src !== new URL(audioUrl, window.location.href).href) {
          audio.src = audioUrl;
        }
        audio.preload = "auto";
        audio.loop = false;
        audio.currentTime = 0;
        void audio.play().catch(() => {
          setArMessage("AR-ը բացվում է, բայց ձայնը չհաջողվեց սկսել։ Ստուգիր Audio URL-ը և ձայնի հասանելիությունը։");
        });
      } catch {
        setArMessage("AR-ը բացվում է, բայց ձայնային ֆայլը հասանելի չէ։");
      }

      const activation = viewer.activateAR();
      if (activation && typeof activation.catch === "function") {
        activation.catch((reason: unknown) => {
          setArMessage(reason instanceof Error ? reason.message : "Չհաջողվեց սկսել AR սեսիան։");
        });
      }
    } catch (reason) {
      setArMessage(reason instanceof Error ? reason.message : "Չհաջողվեց բացել AR-ը։");
    }
  };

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

  if (loading) return <main className="santa-page">{snow}<div className="santa-loading">❄️ Preparing your Christmas surprise…</div><ChristmasStyles /></main>;
  if (error || !store) return <main className="santa-page">{snow}<section className="santa-card"><div className="santa-brand">TETA2 · CHRISTMAS MAGIC</div><div className="santa-emoji">🎅🏻</div><h1>Սուրբ Ծննդյան անակնկալ</h1><p>{error || "This Christmas surprise is not available right now."}</p></section><ChristmasStyles /></main>;

  const arModes = apple ? "quick-look" : "webxr scene-viewer";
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
      <ModelViewer
        ref={viewerRef}
        className="santa-model-viewer"
        style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", display: "block", opacity: 0, visibility: "hidden", pointerEvents: "none", zIndex: 1, border: 0, background: "transparent" }}
        src={store.android_glb_url}
        ios-src={store.iphone_usdz_url || undefined}
        alt="Interactive 3D Christmas surprise model"
        ar
        ar-modes={arModes}
        ar-scale="auto"
        ar-placement="floor"
        camera-controls
        touch-action="pan-y"
        shadow-intensity="1"
        exposure="1"
        environment-image="neutral"
      />
      {modelError && <p className="santa-notice" role="alert">{modelError}</p>}
      {supportedMobile ? (
        <button
          type="button"
          className={"santa-cta" + ((!modelReady || !arReady) ? " santa-cta-waiting" : "")}
          onClick={launchAR}
          disabled={!modelReady || !arReady}
          aria-busy={!modelReady || !arReady}
        >
          <span className="santa-cta-icon">🎁</span>
          <span>{!modelReady ? "Բեռնվում է Ձմեռ Պապը…" : !arReady ? "Պատրաստվում է AR-ը…" : "Տես Ձմեռ Պապին և ստացիր քո նվերը"}</span>
          <span className="santa-cta-arrow">→</span>
        </button>
      ) : (
        <div className="santa-cta santa-cta-disabled"><span className="santa-cta-icon">🎁</span><span>Բացիր այս հղումը iPhone-ով կամ Android-ով</span></div>
      )}
      {arMessage && <p className="santa-notice" role="status">{arMessage}</p>}
      {arStatus && <p className="santa-ar-debug" aria-live="polite">AR: {arStatus}</p>}
      <div className="santa-footnote"><span>❄</span> WebXR · Scene Viewer · Quick Look <span>❄</span></div>
    </section>
    <div className="santa-bottom" aria-hidden="true"><span>✧</span> MAKE A WISH <span>✧</span></div>
    <ChristmasStyles />
  </main>;
}

function ChristmasStyles() {
  return <style>{`
    .santa-page{position:relative;isolation:isolate;min-height:100svh;overflow:hidden;display:grid;place-items:center;padding:34px 18px 58px;box-sizing:border-box;background:radial-gradient(ellipse at 50% 36%,#b92d42 0%,#86192e 46%,#4b0d20 100%);color:#fff;font-family:Inter,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    .santa-page:before{content:"";position:absolute;inset:0;z-index:-1;opacity:.22;background-image:radial-gradient(#fff .7px,transparent .7px);background-size:23px 23px}
    .santa-snow{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0}
    .santa-snow i{position:absolute;top:-24px;border-radius:50%;background:#fff;box-shadow:0 0 9px rgba(255,255,255,.75);animation:santa-fall linear infinite}
    @keyframes santa-fall{0%{transform:translate3d(0,-5vh,0) rotate(0);opacity:0}10%{opacity:.9}90%{opacity:.8}100%{transform:translate3d(45px,110vh,0) rotate(260deg);opacity:0}}
    .santa-glow{position:absolute;width:360px;height:360px;border-radius:50%;filter:blur(65px);pointer-events:none;z-index:0}.santa-glow-one{background:rgba(255,222,170,.18);top:-180px;left:-120px}.santa-glow-two{background:rgba(255,255,255,.12);right:-180px;bottom:-180px}
    .santa-garland{position:absolute;z-index:1;top:0;left:0;right:0;height:42px;display:flex;justify-content:space-around;align-items:flex-start;color:#ffe8b0;font-size:19px;text-shadow:0 0 12px #ffd98c;opacity:.9}.santa-garland:before{content:"";position:absolute;left:-4%;right:-4%;top:-31px;height:54px;border-bottom:2px solid rgba(255,225,171,.55);border-radius:0 0 50% 50%}.santa-garland span:nth-child(2n){color:#fff;font-size:13px;margin-top:14px}
    .santa-card{position:relative;z-index:2;width:min(100%,490px);box-sizing:border-box;text-align:center;padding:26px 30px 25px;border:1px solid rgba(255,255,255,.62);border-radius:30px;background:linear-gradient(155deg,rgba(255,255,255,.98),rgba(255,247,241,.95));color:#762035;box-shadow:0 28px 90px rgba(32,0,10,.38),inset 0 0 0 7px rgba(255,255,255,.42);animation:santa-appear .8s cubic-bezier(.2,.8,.2,1) both}
    @keyframes santa-appear{from{opacity:0;transform:translateY(20px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}
    .santa-brand{font-size:10px;letter-spacing:3px;font-weight:900;color:#a33a4d}.santa-brand-star{color:#d9a54b;font-size:14px}.santa-brand-dot{padding:0 5px;color:#d3a04a}
    .santa-scene{height:206px;position:relative;display:flex;justify-content:center;align-items:center;margin:5px 0 0}.santa-character{position:relative;z-index:2;width:172px;height:172px;display:grid;place-items:center;border-radius:50%;background:radial-gradient(circle,#fff 0%,#fff8ef 58%,rgba(255,235,218,0) 72%);animation:santa-float 3.4s ease-in-out infinite}
    @keyframes santa-float{0%,100%{transform:translateY(2px)}50%{transform:translateY(-8px)}}.santa-hat{font-size:112px;line-height:1;filter:drop-shadow(0 8px 7px rgba(113,20,39,.17))}.santa-halo{position:absolute;top:2px;right:4px;font-size:36px;color:#d9a64e;animation:santa-twinkle 2s ease-in-out infinite}
    @keyframes santa-twinkle{0%,100%{opacity:.55;transform:scale(.8) rotate(0)}50%{opacity:1;transform:scale(1.12) rotate(18deg)}}
    .santa-tree{position:absolute;bottom:23px;font-size:66px;filter:drop-shadow(0 6px 5px rgba(78,25,32,.12))}.santa-tree-left{left:2px;transform:rotate(-8deg)}.santa-tree-right{right:2px;transform:rotate(8deg)}.santa-gift{position:absolute;bottom:7px;font-size:38px;filter:drop-shadow(0 4px 4px rgba(78,25,32,.12))}.gift-left{left:75px;transform:rotate(-12deg)}.gift-right{right:75px;transform:rotate(10deg)}.santa-sparkle{position:absolute;color:#d7a24b;font-size:22px}.sparkle-a{left:-13px;top:34px}.sparkle-b{right:-14px;bottom:38px;font-size:27px}
    .santa-eyebrow{font-size:9px;letter-spacing:2.1px;font-weight:900;color:#b47b50;margin-top:5px}.santa-card h1{font-family:Georgia,"Noto Serif Armenian",serif;font-size:clamp(27px,7vw,39px);line-height:1.35;letter-spacing:-.7px;margin:12px 0;color:#8d1831;font-weight:800}.santa-card h1 em{font-style:normal;color:#c33a4c}.santa-description{max-width:350px;margin:0 auto 22px;color:#8b6670;font-size:14px;line-height:1.8}
    .santa-model-viewer{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;display:block!important;opacity:0!important;visibility:hidden!important;pointer-events:none!important;z-index:1!important;border:0!important;border-radius:0!important;overflow:hidden!important;background:transparent!important;--poster-color:transparent}
    .santa-model-viewer::part(default-ar-button){display:none}
    .santa-ar-debug{margin:7px 0 0;color:#a27d82;font-size:10px;letter-spacing:.4px}
    .santa-cta-waiting,.santa-cta:disabled{opacity:.68;cursor:wait;filter:saturate(.72);box-shadow:0 5px 0 #79142b}
    .santa-cta:disabled:active{transform:none}
    .santa-cta{position:relative;display:flex;align-items:center;justify-content:center;gap:10px;min-height:58px;padding:12px 16px;box-sizing:border-box;border:1px solid #ffcf91;border-radius:17px;background:linear-gradient(180deg,#d94354 0%,#a91634 100%);color:#fff;text-decoration:none;font-size:14px;font-weight:850;line-height:1.45;box-shadow:0 8px 0 #79142b,0 14px 24px rgba(141,24,49,.22),inset 0 1px 0 rgba(255,255,255,.3);transition:transform .18s ease,filter .18s ease;cursor:pointer;-webkit-tap-highlight-color:transparent}.santa-cta:active{transform:translateY(5px);box-shadow:0 3px 0 #79142b,0 8px 15px rgba(141,24,49,.2)}.santa-cta:hover{filter:brightness(1.08)}.santa-cta-icon{font-size:23px}.santa-cta-arrow{font-size:22px;margin-left:2px}.santa-cta-disabled{opacity:.8;cursor:default;box-shadow:0 6px 0 #79142b}
    .santa-notice{margin:0 0 16px;padding:10px 12px;border-radius:10px;background:#fff0e8;color:#9b3547;font-size:12px;line-height:1.6}.santa-footnote{margin-top:22px;color:#b38b8d;font-size:10px;letter-spacing:.5px}.santa-footnote span{color:#d6a34c;padding:0 7px}.santa-bottom{position:absolute;bottom:18px;z-index:2;color:rgba(255,255,255,.72);font-size:9px;letter-spacing:3px}.santa-bottom span{color:#ffdfa2;padding:0 7px}.santa-loading{position:relative;z-index:2;padding:24px 30px;border-radius:18px;background:rgba(255,255,255,.95);color:#8d1831;font-weight:700;box-shadow:0 20px 60px rgba(0,0,0,.2)}
    @media(max-width:420px){.santa-page{padding:28px 14px 54px}.santa-card{padding:22px 19px 22px;border-radius:25px}.santa-scene{height:185px}.santa-character{width:150px;height:150px}.santa-hat{font-size:98px}.santa-tree{font-size:55px}.gift-left{left:48px}.gift-right{right:48px}.santa-cta{font-size:12.5px;gap:7px}}
    @media(prefers-reduced-motion:reduce){.santa-snow i,.santa-character,.santa-halo,.santa-card{animation:none!important;transition:none!important}}
  `}</style>;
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
