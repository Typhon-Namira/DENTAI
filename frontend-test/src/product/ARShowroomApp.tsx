import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import "@google/model-viewer";

type Store = {
  id: string; name: string; slug: string; android_glb_url: string;
  ar_audio_url?: string | null; iphone_usdz_url: string; iphone_bundle_zip_url?: string | null;
  is_active: boolean;
};
type FormState = Omit<Store, "id" | "is_active"> & { is_active: boolean };
const EMPTY: FormState = {
  name: "", slug: "", android_glb_url: "", ar_audio_url: "", iphone_usdz_url: "",
  iphone_bundle_zip_url: "", is_active: true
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

// Extracts one USDZ and one audio asset from a normal ZIP archive in the browser.
async function extractArBundle(zipUrl: string): Promise<{ usdz: Blob; audio: Blob }> {
  const response = await fetch(zipUrl, { mode: "cors", cache: "no-store" });
  if (!response.ok) throw new Error(`ZIP download failed (HTTP ${response.status}).`);
  const buffer = await response.arrayBuffer();
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const eocdSignature = 0x06054b50;
  let eocd = -1;
  for (let offset = Math.max(0, bytes.length - 65557); offset <= bytes.length - 22; offset++) {
    if (view.getUint32(offset, true) === eocdSignature) eocd = offset;
  }
  if (eocd < 0) throw new Error("The ZIP file is invalid or incomplete.");
  const entries = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  let usdz: Blob | null = null;
  let audio: Blob | null = null;
  for (let index = 0; index < entries; index++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error("The ZIP directory is invalid.");
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = new TextDecoder().decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    const lower = name.toLowerCase();
    const isModel = lower.endsWith(".usdz");
    const isAudio = /\.(mp3|m4a|wav|aac|ogg)$/.test(lower);
    if (isModel || isAudio) {
      if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("A ZIP asset header is invalid.");
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = bytes.slice(dataStart, dataStart + compressedSize);
      let content: ArrayBuffer;
      if (method === 0) {
        content = compressed.slice().buffer;
      } else if (method === 8) {
        if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot unpack ZIP files. Try a newer iOS version.");
        const stream = new Blob([compressed]).stream().pipeThrough(
          new DecompressionStream("deflate-raw" as CompressionFormat)
        );
        content = await new Response(stream).arrayBuffer();
      } else {
        throw new Error("The ZIP uses an unsupported compression method.");
      }
      if (isModel && !usdz) usdz = new Blob([content], { type: "model/vnd.usdz+zip" });
      if (isAudio && !audio) {
        const mime = lower.endsWith(".mp3") ? "audio/mpeg" : lower.endsWith(".m4a") ? "audio/mp4" :
          lower.endsWith(".wav") ? "audio/wav" : lower.endsWith(".aac") ? "audio/aac" : "audio/ogg";
        audio = new Blob([content], { type: mime });
      }
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (!usdz || !audio) throw new Error("ZIP must contain one .usdz model and one audio file (MP3, M4A, WAV, AAC or OGG).");
  return { usdz, audio };
}

export function ARShowroomApp() {
  const path = window.location.pathname;
  const publicMatch = path.match(/^\/s\/([a-z0-9-]+)\/?$/i);
  if (publicMatch) return <PublicARStore slug={publicMatch[1]} />;
  return <AdminConsole />;
}

function PublicARStore({ slug }: { slug: string }) {
  const [store, setStore] = useState<Store | null>(null);
  const [resolvedIphoneUsdzUrl, setResolvedIphoneUsdzUrl] = useState("");
  const [bundleError, setBundleError] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const viewerRef = useRef<any>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const arLaunchPendingRef = useRef(false);
  const arSessionActiveRef = useRef(false);
  const pageWasHiddenDuringARRef = useRef(false);
  const animationPhaseRef = useRef<"greeting" | "dance" | null>(null);
  const greetingCountRef = useRef(0);
  const danceLoopCountRef = useRef(0);
  const animationSwitchRef = useRef(0);

  // Keep the GLB animation sequence deterministic. Dance runs continuously;
  // the model-viewer loop event counts complete cycles and switches after 10.
  const playSantaClip = async (name: string, repetitions: number) => {
    const viewer = viewerRef.current;
    if (!viewer?.loaded) return;
    const switchId = ++animationSwitchRef.current;
    viewer.animationName = name;
    if (viewer.updateComplete) await viewer.updateComplete;
    if (viewerRef.current !== viewer || !viewer.loaded ||
        animationPhaseRef.current === null ||
        animationSwitchRef.current !== switchId) return;
    viewer.currentTime = 0;
    viewer.play({ repetitions });
  };
  const startSantaAnimationCycle = () => {
    const viewer = viewerRef.current;
    if (!viewer?.loaded) return;
    const clips: string[] = viewer.availableAnimations || [];
    if (!clips.includes("Greeting") || !clips.includes("Dance Simple")) {
      animationPhaseRef.current = null;
      setArMessage("GLB մոդելը պետք է պարունակի Greeting և Dance Simple անիմացիաները։");
      return;
    }
    greetingCountRef.current = 0;
    danceLoopCountRef.current = 0;
    animationPhaseRef.current = "greeting";
    void playSantaClip("Greeting", 1);
  };
  const handleSantaAnimationFinished = () => {
    // Play the greeting three times before entering the existing ten-dance loop.
    if (animationPhaseRef.current === "greeting") {
      greetingCountRef.current += 1;
      if (greetingCountRef.current < 3) {
        void playSantaClip("Greeting", 1);
        return;
      }
      greetingCountRef.current = 0;
      danceLoopCountRef.current = 0;
      animationPhaseRef.current = "dance";
      void playSantaClip("Dance Simple", Infinity);
    }
  };
  const handleSantaAnimationLoop = () => {
    if (animationPhaseRef.current !== "dance") return;
    danceLoopCountRef.current += 1;
    if (danceLoopCountRef.current >= 10) {
      danceLoopCountRef.current = 0;
      animationPhaseRef.current = "greeting";
      void playSantaClip("Greeting", 1);
    }
  };
  const stopSantaAnimationCycle = () => {
    animationPhaseRef.current = null;
    greetingCountRef.current = 0;
    danceLoopCountRef.current = 0;
    animationSwitchRef.current += 1;
    viewerRef.current?.pause?.();
  };
  const stopArAudio = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    try { audio.currentTime = 0; } catch { /* Ignore media reset errors. */ }
  };
  const [audioReady, setAudioReady] = useState(false);
  const [audioLoadFailed, setAudioLoadFailed] = useState(false);
  const startArAudio = () => {
    const audio = audioRef.current;
    if (!audio || audio.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      setArMessage("Ձայնը դեռ պատրաստ չէ։ Մի պահ սպասիր և կրկին փորձիր։");
      return false;
    }
    // Do not let the optional AudioSession API prevent normal HTML audio playback.
    // Some iOS versions expose the API but reject changing its type.
    try {
      const audioSession = (navigator as any).audioSession;
      if (audioSession) {
        try { audioSession.type = "playback"; } catch { /* Continue with normal playback. */ }
      }
    } catch { /* AudioSession is optional. */ }
    try {
      audio.pause();
      audio.currentTime = 0;
      const playback = audio.play();
      if (playback && typeof playback.catch === "function") {
        void playback.catch(() => {
          setArMessage("Ձայնը չհաջողվեց սկսել։ Ստուգիր ձայնային ֆայլի հղումը։");
        });
      }
      return true;
    } catch {
      setArMessage("Ձայնային ֆայլը հասանելի չէ։");
      return false;
    }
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

  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    let modelObjectUrl = "";
    let audioObjectUrl = "";
    let audio: HTMLAudioElement | null = null;
    setAudioReady(false);
    setAudioLoadFailed(false);
    setBundleError("");
    setResolvedIphoneUsdzUrl(store.iphone_usdz_url?.trim() || "");

    const prepare = async () => {
      let audioUrl = store.ar_audio_url?.trim() || TEST_AUDIO_URL;
      let usdzUrl = store.iphone_usdz_url?.trim() || "";
      if (store.iphone_bundle_zip_url?.trim()) {
        try {
          const bundle = await extractArBundle(store.iphone_bundle_zip_url.trim());
          if (cancelled) return;
          modelObjectUrl = URL.createObjectURL(new File([bundle.usdz], "model.usdz", { type: "model/vnd.usdz+zip" }));
          audioObjectUrl = URL.createObjectURL(bundle.audio);
          usdzUrl = modelObjectUrl;
          audioUrl = audioObjectUrl;
          setResolvedIphoneUsdzUrl(usdzUrl);
        } catch (reason) {
          if (cancelled) return;
          setBundleError(reason instanceof Error ? reason.message : "Could not read the ZIP bundle.");
          setAudioLoadFailed(true);
          return;
        }
      }
      if (cancelled) return;
      audio = new Audio();
      audio.preload = "auto";
      audio.loop = false;
      audioRef.current = audio;
      const handleReady = () => setAudioReady(true);
      const handleError = () => setAudioLoadFailed(true);
      audio.addEventListener("canplay", handleReady);
      audio.addEventListener("error", handleError);
      audio.src = audioUrl;
      audio.load();
      if (audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) setAudioReady(true);
      return () => {
        audio?.removeEventListener("canplay", handleReady);
        audio?.removeEventListener("error", handleError);
      };
    };
    let removeAudioListeners: (() => void) | undefined;
    void prepare().then(cleanup => { removeAudioListeners = cleanup; });
    return () => {
      cancelled = true;
      audio?.pause();
      removeAudioListeners?.();
      if (audioRef.current === audio) audioRef.current = null;
      if (modelObjectUrl) URL.revokeObjectURL(modelObjectUrl);
      if (audioObjectUrl) URL.revokeObjectURL(audioObjectUrl);
    };
  }, [store?.ar_audio_url, store?.iphone_usdz_url, store?.iphone_bundle_zip_url, store?.slug]);

  const apple = isApple();
  const android = isAndroid();
  const supportedMobile = apple || android;

  // The viewer stays visible and measurable. Its renderer and AR capability
  // detection need a real layout box before activateAR() can start a session.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!store) return;
    if (apple) {
      const usdzReady = Boolean(store.iphone_usdz_url?.trim() || store.iphone_bundle_zip_url?.trim());
      setModelReady(usdzReady);
      setArReady(usdzReady);
      return;
    }
    if (!viewer) return;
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
    const handleAnimationFinished = () => handleSantaAnimationFinished();
    const handleAnimationLoop = () => handleSantaAnimationLoop();
    const handleArStatus = (event: Event) => {
      const status = String((event as CustomEvent).detail?.status || viewer.getAttribute("ar-status") || "");
      setArStatus(status);
      if (status === "failed") {
        stopSantaAnimationCycle();
        stopArAudio();
        arLaunchPendingRef.current = false;
        arSessionActiveRef.current = false;
        setArMessage("AR-ը չհաջողվեց գործարկել։ Ստուգիր թույլտվությունները, AR ծառայությունները և մոդելի համատեղելիությունը։");
      } else if (status === "session-started" || status === "object-placed") {
        arSessionActiveRef.current = true;
        setArMessage("");
        if (!apple && status === "session-started" && animationPhaseRef.current === null) {
          startSantaAnimationCycle();
        }
      } else if (status === "not-presenting" || status === "session-ended") {
        stopSantaAnimationCycle();
        if (arSessionActiveRef.current || arLaunchPendingRef.current) stopArAudio();
        arLaunchPendingRef.current = false;
        arSessionActiveRef.current = false;
      }
    };

    viewer.addEventListener("load", handleLoad);
    viewer.addEventListener("error", handleError);
    viewer.addEventListener("ar-status", handleArStatus);
    viewer.addEventListener("finished", handleAnimationFinished);
    viewer.addEventListener("loop", handleAnimationLoop);
    refreshReadiness();

    return () => {
      disposed = true;
      window.clearTimeout(readinessTimer);
      viewer.removeEventListener("load", handleLoad);
      viewer.removeEventListener("error", handleError);
      viewer.removeEventListener("ar-status", handleArStatus);
      viewer.removeEventListener("finished", handleAnimationFinished);
      viewer.removeEventListener("loop", handleAnimationLoop);
      stopSantaAnimationCycle();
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
    const handleWindowBlur = () => {
      if (arLaunchPendingRef.current || arSessionActiveRef.current) {
        pageWasHiddenDuringARRef.current = true;
      }
    };
    const handlePageHide = () => {
      if (arLaunchPendingRef.current || arSessionActiveRef.current) {
        pageWasHiddenDuringARRef.current = true;
      }
    };
    const stopAudioOnReturn = () => {
      if (!pageWasHiddenDuringARRef.current) return;
      stopArAudio();
      pageWasHiddenDuringARRef.current = false;
      arLaunchPendingRef.current = false;
      arSessionActiveRef.current = false;
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pageshow", stopAudioOnReturn);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("focus", stopAudioOnReturn);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pageshow", stopAudioOnReturn);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("focus", stopAudioOnReturn);
      window.removeEventListener("blur", handleWindowBlur);
      stopArAudio();
    };
  }, []);

  // Keep activateAR() synchronous with the tap to preserve the browser gesture.
  const launchAR = () => {
    try {
      // iPhone uses the USDZ directly; it must not wait for the Android GLB
      // or model-viewer's WebXR capability checks.
      if (apple) {
        const usdzUrl = resolvedIphoneUsdzUrl;
        if (!usdzUrl) {
          setArMessage("Այս խանութի համար iPhone-ի 3D մոդելը կարգավորված չէ։");
          return;
        }
        if (!audioReady && !audioLoadFailed) {
          setArMessage("Ձայնը դեռ բեռնվում է։ Մի փոքր սպասիր։");
          return;
        }
        arLaunchPendingRef.current = true;
        arSessionActiveRef.current = false;
        pageWasHiddenDuringARRef.current = false;
        setArMessage("");
        startArAudio();

        // The visible rel="ar" anchor is activated by the user's real tap.
        // Quick Look may ignore a synthetic click on a hidden anchor in iOS.
        return;
      }

      const viewer = viewerRef.current;
      if (!viewer) {
        setArMessage("AR ցուցադրիչը դեռ պատրաստ չէ։ Թարմացրու էջը։");
        return;
      }
      if (!viewer.loaded) {
        setArMessage("Մոդելը դեռ բեռնվում է։ Մի փոքր սպասիր։");
        return;
      }
      if (!viewer.canActivateAR) {
        setArMessage("Այս սարքում AR ռեժիմը հասանելի չէ։ Ստուգիր AR ծառայությունները։");
        return;
      }

      setArMessage("");
      arLaunchPendingRef.current = true;
      arSessionActiveRef.current = false;
      pageWasHiddenDuringARRef.current = false;
      startArAudio();
      const activation = viewer.activateAR();
      if (activation && typeof activation.catch === "function") {
        activation.catch((reason: unknown) => {
          setArMessage(reason instanceof Error ? reason.message : "Չհաջողվեց սկսել AR ցուցադրումը։");
        });
      }
    } catch (reason) {
      setArMessage(reason instanceof Error ? reason.message : "Չհաջողվեց բացել AR ցուցադրումը։");
    }
  };

  // A calmer, evenly distributed snowfall: fewer flakes, slower fall,
  // and only a very small sideways drift so the background stays readable.
  const snowflakes = Array.from({ length: 34 }, (_, index) => ({
    left: ((index * 53 + 11) % 100) + "%",
    delay: (-((index * 17) % 28)) + "s",
    duration: (18 + ((index * 5) % 12)) + "s",
    size: (2 + ((index * 7) % 4)) + "px",
    opacity: 0.22 + ((index * 11) % 28) / 100
  }));
  const snow = <div className="santa-snow" aria-hidden="true">
    {snowflakes.map((flake, i) => <i key={i} style={{ left: flake.left, animationDelay: flake.delay, animationDuration: flake.duration, width: flake.size, height: flake.size, opacity: flake.opacity }} />)}
  </div>;

  if (loading) return <main className="santa-page">{snow}<div className="santa-loading">Պատրաստում ենք Ձեր ամանորյա անակնկալը…</div><ChristmasStyles /></main>;
  if (error || !store) return <main className="santa-page">{snow}<section className="santa-card"><div className="santa-brand">AREV · CHRISTMAS MAGIC</div><h1>Սուրբ Ծննդյան անակնկալ</h1><p>{error || "This AR link is unavailable right now."}</p></section><ChristmasStyles /></main>;

  const arModes = apple ? "quick-look" : "webxr scene-viewer";
  return <main className="santa-page">
    <div className="santa-photo" aria-hidden="true" />
    <div className="santa-photo-shade" aria-hidden="true" />
    {snow}
    <div className="santa-light santa-light-one" aria-hidden="true" />
    <div className="santa-light santa-light-two" aria-hidden="true" />
    <section className="santa-card">
      <div className="santa-brand"><span className="santa-brand-star">✦</span> AREV <span className="santa-brand-dot">·</span> CHRISTMAS MAGIC</div>
      <div className="santa-store-kicker">A CHRISTMAS SURPRISE FROM</div>
      <h2 className="santa-store-name">{store.name}</h2>
      <div className="santa-divider"><span>✧</span></div>
      <div className="santa-eyebrow">A MAGICAL MOMENT IS WAITING FOR YOU</div>
      <h1>Ձմեռ Պապը եկել է<br /><em>քեզ համար նվերով</em></h1>
      <p className="santa-description">{apple ? "Սեղմիր կոճակը՝ նվերի ձայնը լսելու և Ձմեռ Պապին անմիջապես իրական միջավայրում տեսնելու համար։" : "Հեռախոսդ ուղղիր դեպի ազատ տարածություն և սեղմիր ստորև գտնվող կոճակը։ Կբացվի տեսախցիկը, և Ձմեռ Պապը կհայտնվի հենց քո դիմաց՝ իր նվերով։"}</p>
      <ModelViewer
        ref={viewerRef}
        className="santa-model-viewer"
        style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", display: "block", opacity: 0, visibility: "hidden", pointerEvents: "none", zIndex: 1, border: 0, background: "transparent" }}
        src={apple ? undefined : store.android_glb_url}
        ios-src={resolvedIphoneUsdzUrl || undefined}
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
      {supportedMobile ? (apple ? (
        resolvedIphoneUsdzUrl && audioReady ? (
          <a
            className="santa-cta santa-quicklook-link"
            rel="ar"
            href={resolvedIphoneUsdzUrl}
            onClick={launchAR}
            aria-label="Բացել AR ցուցադրումը"
          >
            <img
              src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="
              alt="Բացել AR ցուցադրումը"
            />
          </a>
        ) : (
          <button type="button" className="santa-cta santa-cta-waiting" disabled aria-busy="true">
            <span>{audioLoadFailed ? "Ձայնը չբեռնվեց" : "Ձայնը պատրաստվում է…"}</span>
          </button>
        )
      ) : (
        <button
          type="button"
          className={"santa-cta" + ((!modelReady || !arReady) ? " santa-cta-waiting" : "")}
          onClick={launchAR}
          disabled={!modelReady || !arReady}
          aria-busy={!modelReady || !arReady}
        >
          <span>{!modelReady ? "Ձմեռ Պապը պատրաստվում է…" : !arReady ? "Պատրաստվում է տեսախցիկը…" : "Բացել տեսախցիկը և ստանալ նվերը"}</span>
          <span className="santa-cta-arrow">↗</span>
        </button>
      )) : (
        <div className="santa-cta santa-cta-disabled"><span>Այս հղումը բացիր iPhone-ով կամ Android-ով</span></div>
      )}
      {(bundleError || arMessage) && <p className="santa-notice" role="status">{bundleError || arMessage}</p>}
      <div className="santa-footnote"><span>✦</span> POINT · TAP · DISCOVER <span>✦</span></div>
    </section>
    <div className="santa-bottom" aria-hidden="true">MADE WITH CHRISTMAS MAGIC</div>
    <ChristmasStyles />
  </main>;
}

function ChristmasStyles() {
  return <style>{`
    @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Noto+Serif+Armenian:wght@500;600;700;800&display=swap');
    .santa-page{position:relative;isolation:isolate;min-height:100svh;overflow:hidden;display:grid;place-items:center;padding:34px 18px 58px;box-sizing:border-box;background:#071421;color:#fff;font-family:Inter,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    .santa-photo{position:absolute;inset:0;z-index:-3;background-image:url("https://images.unsplash.com/photo-1546183091-e34b29738956?auto=format&fit=crop&fm=jpg&q=90&w=2400");background-size:cover;background-position:center 28%;transform:scale(1.015);animation:santa-photo-arrive 1.5s ease-out both}
    .santa-photo-shade{position:absolute;inset:0;z-index:-2;background:linear-gradient(180deg,rgba(3,13,24,.12) 0%,rgba(6,17,29,.08) 30%,rgba(4,13,23,.24) 68%,rgba(2,10,19,.48) 100%),linear-gradient(90deg,rgba(3,12,22,.12),transparent 75%)}
    @keyframes santa-photo-arrive{from{transform:scale(1.09);filter:blur(3px)}to{transform:scale(1.025);filter:blur(0)}}
    .santa-snow{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:3}
    .santa-snow i{position:absolute;top:-24px;border-radius:50%;background:rgba(255,255,255,.88);box-shadow:0 0 5px rgba(255,255,255,.55);animation:santa-fall linear infinite;will-change:transform}
    @keyframes santa-fall{0%{transform:translate3d(0,-5vh,0);opacity:0}12%{opacity:.58}88%{opacity:.48}100%{transform:translate3d(9px,110vh,0);opacity:0}}
    .santa-light{position:absolute;width:360px;height:360px;border-radius:50%;filter:blur(90px);pointer-events:none;z-index:-1}.santa-light-one{background:rgba(220,42,57,.25);top:-180px;left:-120px}.santa-light-two{background:rgba(255,193,105,.18);right:-180px;bottom:-180px}
    .santa-card{position:relative;z-index:2;width:min(100%,590px);box-sizing:border-box;text-align:center;padding:clamp(26px,5vw,48px) clamp(22px,6vw,54px) 30px;border:1px solid rgba(255,255,255,.52);border-radius:30px;background:linear-gradient(145deg,rgba(10,26,39,.30),rgba(8,18,30,.22));backdrop-filter:blur(5px) saturate(110%);-webkit-backdrop-filter:blur(5px) saturate(110%);box-shadow:0 18px 55px rgba(0,0,0,.18),inset 0 1px 0 rgba(255,255,255,.3);animation:santa-appear .85s cubic-bezier(.2,.8,.2,1) both}
    @keyframes santa-appear{from{opacity:0;transform:translateY(20px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}
    .santa-brand{font-size:10px;letter-spacing:4px;font-weight:900;color:#f8dfb4;text-shadow:0 2px 12px rgba(0,0,0,.35)}.santa-brand-star{color:#f3c77f;font-size:14px}.santa-brand-dot{padding:0 5px;color:#f3c77f}
    .santa-store-kicker{margin-top:28px;color:#f2d7ae;font-size:10px;font-weight:800;letter-spacing:3.5px;text-transform:uppercase}
    .santa-store-name{max-width:100%;margin:8px auto 0;color:#fff4dd;font-family:"Cormorant Garamond","Noto Serif Armenian",Georgia,serif;font-size:clamp(38px,9vw,66px);font-weight:700;line-height:1.05;letter-spacing:-1.1px;text-wrap:balance;text-shadow:0 3px 22px rgba(0,0,0,.55),0 0 34px rgba(255,220,165,.17);overflow-wrap:anywhere}
    .santa-divider{display:flex;align-items:center;gap:14px;width:min(220px,70%);margin:18px auto 22px;color:#f5d49a}.santa-divider:before,.santa-divider:after{content:"";height:1px;flex:1;background:linear-gradient(90deg,transparent,rgba(246,212,154,.8))}.santa-divider:after{transform:rotate(180deg)}.santa-divider span{font-size:18px}
    .santa-eyebrow{font-size:9px;letter-spacing:2.4px;font-weight:900;color:#f4d8b3;margin-top:0;text-shadow:0 2px 10px rgba(0,0,0,.4)}
    .santa-card h1{font-family:"Noto Serif Armenian","Cormorant Garamond",Georgia,serif;font-size:clamp(27px,6.5vw,43px);line-height:1.38;letter-spacing:-.6px;margin:12px 0 14px;color:#fff;font-weight:800;text-shadow:0 3px 16px rgba(0,0,0,.5)}.santa-card h1 em{font-style:normal;color:#f7d69e}
    .santa-description{max-width:455px;margin:0 auto 26px;color:rgba(255,255,255,.91);font-size:clamp(13px,2.8vw,15px);line-height:1.95;text-shadow:0 2px 9px rgba(0,0,0,.55)}
    .santa-model-viewer{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;display:block!important;opacity:0!important;visibility:hidden!important;pointer-events:none!important;z-index:1!important;border:0!important;border-radius:0!important;overflow:hidden!important;background:transparent!important;--poster-color:transparent}
    .santa-model-viewer::part(default-ar-button){display:none}
    .santa-ar-debug{margin:7px 0 0;color:#d9c6a9;font-size:10px;letter-spacing:.4px}
    .santa-cta-waiting,.santa-cta:disabled{opacity:.68;cursor:wait;filter:saturate(.72);box-shadow:0 5px 0 #5b1520}
    .santa-cta:disabled:active{transform:none}
    .santa-cta{position:relative;width:100%;display:flex;align-items:center;justify-content:center;gap:12px;min-height:64px;padding:15px 20px;box-sizing:border-box;border:1px solid rgba(255,231,188,.92);border-radius:16px;background:linear-gradient(180deg,#e54b51 0%,#a91632 100%);color:#fff;text-decoration:none;font-family:"Noto Serif Armenian",Georgia,serif;font-size:clamp(13px,3vw,16px);font-weight:800;line-height:1.5;box-shadow:0 7px 0 #681321,0 15px 34px rgba(0,0,0,.3),inset 0 1px 0 rgba(255,255,255,.34);transition:transform .18s ease,filter .18s ease;cursor:pointer;-webkit-tap-highlight-color:transparent;text-shadow:0 1px 4px rgba(0,0,0,.25)}
    .santa-cta:active{transform:translateY(5px);box-shadow:0 2px 0 #681321,0 8px 18px rgba(0,0,0,.25)}.santa-cta:hover{filter:brightness(1.09)}
    .santa-quicklook-link{position:relative}.santa-quicklook-link img{position:absolute;inset:0;width:100%;height:100%;opacity:0;object-fit:cover}.santa-quicklook-link::after{content:"Բացել AR ցուցադրումը  ↗";position:relative;pointer-events:none}
    .santa-cta-disabled{opacity:.8;cursor:default;box-shadow:0 6px 0 #681321}
    .santa-notice{margin:0 0 16px;padding:10px 12px;border:1px solid rgba(255,255,255,.22);border-radius:10px;background:rgba(8,18,30,.65);color:#fff0df;font-size:12px;line-height:1.6}
    .santa-footnote{margin-top:24px;color:rgba(255,232,198,.8);font-size:9px;font-weight:800;letter-spacing:2.8px}.santa-footnote span{color:#f4d49a;padding:0 8px}
    .santa-bottom{position:absolute;bottom:17px;z-index:2;color:rgba(255,255,255,.76);font-size:9px;letter-spacing:3px;text-shadow:0 2px 10px #000}
    .santa-loading{position:relative;z-index:4;padding:24px 30px;border-radius:18px;background:rgba(8,18,30,.85);color:#fff;font-weight:700;backdrop-filter:blur(12px);box-shadow:0 20px 60px rgba(0,0,0,.3)}
    @media(max-width:520px){.santa-page{padding:18px 13px 46px}.santa-photo{background-position:58% center}.santa-photo-shade{background:linear-gradient(180deg,rgba(3,13,24,.04) 0%,rgba(6,17,29,.04) 35%,rgba(4,13,23,.18) 72%,rgba(2,10,19,.38) 100%)}.santa-card{padding:24px 19px 22px;border-radius:24px;background:linear-gradient(145deg,rgba(8,22,34,.24),rgba(8,18,30,.16));backdrop-filter:blur(3px) saturate(108%);-webkit-backdrop-filter:blur(3px) saturate(108%)}.santa-store-kicker{margin-top:22px;letter-spacing:2.5px;font-size:9px}.santa-store-name{font-size:clamp(38px,10vw,54px)}.santa-card h1{font-size:clamp(25px,7vw,34px)}.santa-description{line-height:1.85}.santa-cta{min-height:60px;padding:13px 12px}.santa-bottom{font-size:8px;letter-spacing:2px}}
    @media(prefers-reduced-motion:reduce){.santa-snow i,.santa-card,.santa-photo{animation:none!important;transition:none!important}}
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
      ar_audio_url: store.ar_audio_url || "", iphone_usdz_url: store.iphone_usdz_url,
      iphone_bundle_zip_url: store.iphone_bundle_zip_url || "", is_active: store.is_active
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
        <label style={fieldLabel}>Android · Audio URL (optional)<input style={field} type="url" placeholder="https://cdn.example.com/audio.mp3" value={form.ar_audio_url || ""} onChange={e => setForm(v => ({ ...v, ar_audio_url: e.target.value }))} /></label>
        <label style={fieldLabel}>iPhone · USDZ + Audio ZIP URL (test)<input style={field} type="url" placeholder="https://cdn.example.com/ar-bundle.zip" value={form.iphone_bundle_zip_url || ""} onChange={e => setForm(v => ({ ...v, iphone_bundle_zip_url: e.target.value }))} /></label>
        <label style={fieldLabel}>iPhone · USDZ Model URL (legacy / optional with ZIP)<input style={field} type="url" placeholder="https://cdn.example.com/model.usdz" value={form.iphone_usdz_url} onChange={e => setForm(v => ({ ...v, iphone_usdz_url: e.target.value }))} required={!form.iphone_bundle_zip_url?.trim()} /></label>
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
