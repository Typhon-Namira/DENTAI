import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import "@google/model-viewer";
import { ChristmasGiftExperience } from "./ChristmasGiftExperience";

type Store = {
  id: string; name: string; slug: string; android_glb_url: string;
  ar_audio_url?: string | null; instagram_handle?: string | null; iphone_usdz_url: string; is_active: boolean;
};
type FormState = Omit<Store, "id" | "is_active"> & { is_active: boolean };
const EMPTY: FormState = {
  name: "", slug: "", android_glb_url: "", ar_audio_url: "", instagram_handle: "", iphone_usdz_url: "", is_active: true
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
  if (publicMatch) {
    const giftMode = new URLSearchParams(window.location.search).get("gift") === "1";
    return giftMode ? <ChristmasGiftExperience slug={publicMatch[1]} /> : <PublicARStore slug={publicMatch[1]} />;
  }
  return <AdminConsole />;
}

function PublicARStore({ slug }: { slug: string }) {
  const [store, setStore] = useState<Store | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const viewerRef = useRef<any>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioTabRef = useRef<Window | null>(null);
  const suppressInitialFocusUntilRef = useRef(0);
  const arLaunchPendingRef = useRef(false);
  const arSessionActiveRef = useRef(false);
  const pageWasHiddenDuringARRef = useRef(false);
  const giftRedirectedRef = useRef(false);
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
    if (audio) {
      audio.pause();
      try { audio.currentTime = 0; } catch { /* Ignore media reset errors. */ }
    }
    const audioTab = audioTabRef.current;
    audioTabRef.current = null;
    try { if (audioTab && !audioTab.closed) audioTab.close(); } catch { /* The browser may prevent closing a tab it no longer considers script-opened. */ }
  };
  const startAudioInSeparateTab = () => {
    const audioUrl = store?.ar_audio_url?.trim() || TEST_AUDIO_URL;
    const usdzUrl = store?.iphone_usdz_url?.trim();
    const giftPageUrl = `${window.location.origin}/s/${encodeURIComponent(slug)}?gift=1`;
    if (!usdzUrl) {
      setArMessage("Այս խանութի համար iPhone-ի 3D մոդելը կարգավորված չէ։");
      addIOSDiagnostic("Կարգավորման սխալ․ USDZ URL-ը բացակայում է", { configuredUsdzUrl: store?.iphone_usdz_url || null });
      return false;
    }
    let audioTab: Window | null = null;
    try {
      // Open synchronously from the user's tap. The new tab owns both the
      // silent audio player UI and the explicit native Quick Look launch link.
      audioTab = window.open("about:blank", "_blank");
      if (!audioTab) {
        const reason = "window.open() returned null: Safari blocked the popup or the tap did not carry transient user activation. Check Safari popup settings and retry directly from the button.";
        setArMessage("Safari-ն չբացեց նոր ներդիրը։");
        addIOSDiagnostic("popup:blocked", { reason, userActivation: (navigator as any).userActivation ? {
          isActive: (navigator as any).userActivation.isActive,
          hasBeenActive: (navigator as any).userActivation.hasBeenActive
        } : "API unavailable" });
        return false;
      }
      audioTabRef.current = audioTab;
      addIOSDiagnostic("audio-tab:opened", {
        popupBlocked: false,
        popupClosed: audioTab.closed,
        popupLocation: (() => { try { return audioTab.location.href; } catch { return "inaccessible"; } })()
      });
      const doc = audioTab.document;
      // Paint the destination tab dark immediately, even before its new document is parsed.
      try {
        doc.documentElement.style.backgroundColor = "#071421";
        if (doc.body) doc.body.style.backgroundColor = "#071421";
      } catch { /* The new browsing context may not have a body yet. */ }
      doc.open();
      doc.write(`<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#071421"><title>AR Experience</title>
<style>
*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:#071421}
body{min-height:100vh;display:grid;place-items:center;padding:24px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;color:#fff}
#open-ar{position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden}
#loading-screen{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;background:#071421;color:#fff}
#loading-screen[hidden]{display:none!important}
#loading-spinner{width:38px;height:38px;border:3px solid rgba(255,255,255,.22);border-top-color:#f0d5a5;border-radius:50%;animation:loading-spin .8s linear infinite}
@keyframes loading-spin{to{transform:rotate(360deg)}}
#loading-label{font:500 15px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;color:rgba(255,255,255,.88)}
</style></head><body>
<a id="open-ar" rel="ar" href="${usdzUrl}"><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" style="width:1px;height:1px;position:absolute;opacity:0"></a>
<div id="loading-screen" role="status" aria-live="polite"><div id="loading-spinner"></div><div id="loading-label">Բեռնվում է...</div></div>
</body></html>`);
      doc.close();
      addIOSDiagnostic("audio-tab:document-ready", {
        popupReadyState: doc.readyState,
        popupVisibilityState: doc.visibilityState,
        quickLookAnchorPresent: Boolean(doc.getElementById("open-ar"))
      });
      const player = doc.createElement("audio");
      player.src = audioUrl;
      player.preload = "auto";
      player.autoplay = true;
      player.loop = false;
      player.controls = false;
      player.setAttribute("playsinline", "");
      player.style.display = "none";
      const reportPopupAudio = (stage: string, extra: Record<string, unknown> = {}) => {
        const popupError = player.error;
        const popupDetails = {
          popupAudioSrc: player.currentSrc || player.src || "",
          popupAudioReadyState: player.readyState,
          popupAudioNetworkState: player.networkState,
          popupAudioPaused: player.paused,
          popupAudioCurrentTime: player.currentTime,
          popupAudioDuration: Number.isFinite(player.duration) ? player.duration : String(player.duration),
          popupMediaError: popupError ? {
            code: popupError.code,
            name: ["", "MEDIA_ERR_ABORTED", "MEDIA_ERR_NETWORK", "MEDIA_ERR_DECODE", "MEDIA_ERR_SRC_NOT_SUPPORTED"][popupError.code] || "UNKNOWN",
            message: popupError.message || ""
          } : null,
          ...extra
        };
        addIOSDiagnostic("audio-tab:" + stage, popupDetails);
      };
      [
        "loadstart", "progress", "suspend", "abort", "error", "emptied",
        "stalled", "loadedmetadata", "loadeddata", "canplay", "canplaythrough",
        "playing", "waiting", "pause", "ended"
      ].forEach(type => player.addEventListener(type, () => reportPopupAudio("media:" + type)));
      doc.body.appendChild(player);
      reportPopupAudio("source-assigned", { popupPreload: player.preload, popupAutoplay: player.autoplay });
      let audioWasBackgrounded = false;
      let returnedFromAR = false;
      const stopPlayer = () => {
        player.pause();
        try { player.currentTime = 0; } catch { /* Ignore media reset errors. */ }
      };
      const arLink = doc.getElementById("open-ar") as HTMLAnchorElement | null;
      const loadingScreen = doc.getElementById("loading-screen") as HTMLDivElement | null;
      if (!arLink || !loadingScreen) {
        throw new Error("AR launch controls could not be created.");
      }
      const showGiftExperience = () => {
        if (!audioWasBackgrounded || returnedFromAR) return;
        returnedFromAR = true;
        stopPlayer();
        try {
          if (audioTab && !audioTab.closed) audioTab.location.replace(giftPageUrl);
        } catch {
          try { if (audioTab && !audioTab.closed) audioTab.location.href = giftPageUrl; } catch { /* Keep the current AR return page if Safari blocks navigation. */ }
        }
      };
      doc.addEventListener("visibilitychange", () => {
        reportPopupAudio("lifecycle:visibilitychange", {
          popupVisibilityState: doc.visibilityState,
          quickLookLaunched,
          audioWasBackgrounded
        });
        if (doc.visibilityState === "hidden") {
          if (quickLookLaunched) audioWasBackgrounded = true;
        } else {
          showGiftExperience();
        }
      });
      // Safari may restore Quick Look without a reliable visibilitychange
      // sequence, so also detect the tab regaining focus or being shown.
      audioTab.addEventListener("focus", showGiftExperience);
      audioTab.addEventListener("pageshow", showGiftExperience);
      audioTab.addEventListener("pagehide", stopPlayer);
      let quickLookLaunched = false;
      const launchQuickLook = () => {
        reportPopupAudio("quicklook:before-click", {
          quickLookAlreadyLaunched: quickLookLaunched,
          popupClosed: Boolean(audioTab?.closed),
          quickLookHref: arLink.href,
          quickLookRel: arLink.rel,
          quickLookUserAgent: navigator.userAgent
        });
        if (quickLookLaunched || audioTab?.closed) {
          reportPopupAudio("quicklook:blocked", {
            quickLookAlreadyLaunched: quickLookLaunched,
            popupClosed: Boolean(audioTab?.closed)
          });
          return;
        }
        quickLookLaunched = true;
        arLink.click();
        reportPopupAudio("quicklook:click-dispatched");
      };
      const handleAudioStarted = () => {
        reportPopupAudio("playback-started");
        // The loading indicator is only for audio startup. Remove it as soon
        // as playback really begins, immediately before opening Quick Look.
        loadingScreen.hidden = true;
        launchQuickLook();
      };
      // Do not open AR merely because the second tab was created or play()
      // was requested. Wait until the audio is genuinely playing.
      player.addEventListener("playing", handleAudioStarted, { once: true });
      reportPopupAudio("play-requested", {
        popupUserActivation: (navigator as any).userActivation ? {
          isActive: (navigator as any).userActivation.isActive,
          hasBeenActive: (navigator as any).userActivation.hasBeenActive
        } : null
      });
      const playback = player.play();
      if (playback && typeof playback.then === "function") {
        void playback.then(() => {
          reportPopupAudio("play-promise-resolved");
          if (!player.paused && player.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            handleAudioStarted();
          }
        }).catch((reason: unknown) => {
          reportPopupAudio("play-promise-rejected", {
            rejectionName: reason instanceof Error ? reason.name : typeof reason,
            rejectionMessage: reason instanceof Error ? reason.message : String(reason)
          });
          // Keep the loading indicator visible; the playing event remains
          // responsible for hiding it when audio actually starts.
        });
      } else {
        reportPopupAudio("play-returned-no-promise");
      }
      window.setTimeout(() => {
        if (player.paused && !player.error && player.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          reportPopupAudio("audio-load-timeout", {
            diagnosis: "After 8 seconds Safari has not supplied playable audio data and has not exposed a MediaError. Check the media request, redirect/CDN response, and Safari media loading."
          });
        }
      }, 8000);
      return true;
    } catch (reason) {
      try { if (audioTab && !audioTab.closed) audioTab.close(); } catch { /* Ignore close errors. */ }
      audioTabRef.current = null;
      const message = reason instanceof Error ? reason.message : String(reason);
      setArMessage("Չհաջողվեց ստեղծել նոր AR ներդիրը։");
      addIOSDiagnostic("popup:exception", { exceptionName: reason instanceof Error ? reason.name : typeof reason, exceptionMessage: message });
      return false;
    }
  };
  const [audioReady, setAudioReady] = useState(false);
  const [audioLoadFailed, setAudioLoadFailed] = useState(false);
  const [iosDiagnosticMessage, setIosDiagnosticMessage] = useState("");
  const iosSafariTestMode = slug === "test" &&
    /iPhone|iPad|iPod/i.test(navigator.userAgent) &&
    /Safari/i.test(navigator.userAgent) &&
    !/(CriOS|FxiOS|EdgiOS|OPiOS)/i.test(navigator.userAgent);
  const addIOSDiagnostic = (stage: string, extra: Record<string, unknown> = {}) => {
    if (!iosSafariTestMode) return;
    const audio = audioRef.current;
    const mediaError = audio?.error;
    const mediaErrorName = mediaError
      ? (["", "MEDIA_ERR_ABORTED", "MEDIA_ERR_NETWORK", "MEDIA_ERR_DECODE", "MEDIA_ERR_SRC_NOT_SUPPORTED"][mediaError.code] || "UNKNOWN")
      : "none";
    const audioState = audio
      ? `readyState=${audio.readyState}, networkState=${audio.networkState}, paused=${audio.paused}, src=${audio.currentSrc || audio.src || "(empty)"}`
      : "Audio element is not initialized";
    const errorState = mediaError
      ? `MediaError ${mediaError.code} (${mediaErrorName}): ${mediaError.message || "No browser message"}`
      : "MediaError: none";
    const extraText = Object.keys(extra).length ? `\nDetails: ${JSON.stringify(extra)}` : "";
    setIosDiagnosticMessage(`${stage}\n${audioState}\n${errorState}${extraText}`);
  };
  // Capture native touch/pointer/click events before React handlers. This helps
  // identify overlays, hit-test mismatches, and taps that never become clicks.
  const [iosTouchTrace, setIosTouchTrace] = useState<string[]>([]);
  useEffect(() => {
    if (!iosSafariTestMode) return;
    const describe = (element: Element | null) => {
      if (!element) return null;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        tag: element.tagName.toLowerCase(),
        id: (element as HTMLElement).id || "",
        className: typeof (element as HTMLElement).className === "string" ? (element as HTMLElement).className : "",
        text: (element.textContent || "").trim().slice(0, 90),
        pointerEvents: style.pointerEvents,
        visibility: style.visibility,
        display: style.display,
        position: style.position,
        zIndex: style.zIndex,
        disabled: Boolean((element as HTMLButtonElement).disabled),
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
      };
    };
    const record = (event: Event) => {
      const pointer = event as PointerEvent;
      const touch = event as TouchEvent;
      const point = pointer.clientX !== undefined && (pointer.clientX || pointer.clientY)
        ? { x: pointer.clientX, y: pointer.clientY }
        : touch.changedTouches?.length
          ? { x: touch.changedTouches[0].clientX, y: touch.changedTouches[0].clientY }
          : null;
      const target = event.target instanceof Element ? event.target : null;
      const hit = point ? document.elementFromPoint(point.x, point.y) : null;
      const path = typeof event.composedPath === "function" ? event.composedPath().slice(0, 7).map(item =>
        item instanceof Element ? describe(item) : String(item)
      ) : [];
      const entry = {
        event: event.type,
        trusted: event.isTrusted,
        defaultPrevented: event.defaultPrevented,
        cancelable: event.cancelable,
        point,
        target: describe(target),
        hitTestTopElement: describe(hit),
        composedPath: path,
        userActivation: (navigator as any).userActivation ? {
          isActive: (navigator as any).userActivation.isActive,
          hasBeenActive: (navigator as any).userActivation.hasBeenActive
        } : "unavailable",
        time: Math.round(performance.now())
      };
      setIosTouchTrace(previous => [...previous.slice(-11), JSON.stringify(entry)]);
      setIosDiagnosticMessage("TOUCH TRACE · " + event.type + "\\n" + JSON.stringify(entry, null, 2));
    };
    const types = ["touchstart", "touchend", "pointerdown", "pointerup", "click"];
    types.forEach(type => document.addEventListener(type, record, { capture: true, passive: true }));
    return () => types.forEach(type => document.removeEventListener(type, record, true));
  }, [iosSafariTestMode]);
  const startArAudio = () => {
    const audio = audioRef.current;
    if (!audio || audio.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      setArMessage("Ձայնը դեռ պատրաստ չէ։ Մի պահ սպասիր և կրկին փորձիր։");
      addIOSDiagnostic("Հիմնական էջի audio fallback-ը պատրաստ չէ", {
        audioElementExists: Boolean(audio),
        readyState: audio?.readyState ?? null,
        networkState: audio?.networkState ?? null,
        mediaErrorCode: audio?.error?.code ?? null,
        mediaErrorMessage: audio?.error?.message || ""
      });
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
        void playback.catch((reason: unknown) => {
          setArMessage("Ձայնը չհաջողվեց սկսել։");
          addIOSDiagnostic("Հիմնական էջի audio.play() մերժվեց", {
            rejectionName: reason instanceof Error ? reason.name : typeof reason,
            rejectionMessage: reason instanceof Error ? reason.message : String(reason),
            readyState: audio.readyState,
            networkState: audio.networkState
          });
        });
      }
      return true;
    } catch (reason) {
      setArMessage("Ձայնային ֆայլը հասանելի չէ։");
      addIOSDiagnostic("Հիմնական էջի audio.play() synchronous exception", {
        exceptionName: reason instanceof Error ? reason.name : typeof reason,
        exceptionMessage: reason instanceof Error ? reason.message : String(reason)
      });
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
    const audioUrl = store.ar_audio_url?.trim() || TEST_AUDIO_URL;
    const audio = new Audio();
    audio.preload = "auto";
    audio.loop = false;
    audioRef.current = audio;
    setAudioReady(false);
    setAudioLoadFailed(false);
    const handleReady = (event: Event) => {
      const readyState = audio.readyState;
      if (readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
        addIOSDiagnostic("Audio readiness event ignored", {
          event: event.type,
          readyState,
          reason: "Not enough buffered data to start playback"
        });
        return;
      }
      setAudioReady(true);
      setAudioLoadFailed(false);
      addIOSDiagnostic("Ձայնի preload-ը հաջող է․ " + event.type, { readyState });
    };
    const handleError = () => {
      setAudioLoadFailed(true);
      const mediaError = audio.error;
      addIOSDiagnostic("Ձայնի preload-ը ձախողվեց․ media error", {
        code: mediaError?.code ?? null,
        name: mediaError ? (["", "MEDIA_ERR_ABORTED", "MEDIA_ERR_NETWORK", "MEDIA_ERR_DECODE", "MEDIA_ERR_SRC_NOT_SUPPORTED"][mediaError.code] || "UNKNOWN") : "unknown",
        message: mediaError?.message || "Safari did not provide a media error message"
      });
    };
    const diagnosticEvents = [
      "loadstart", "progress", "suspend", "abort", "error", "emptied",
      "stalled", "loadedmetadata", "loadeddata", "canplay", "canplaythrough",
      "playing", "waiting", "pause", "ended"
    ];
    const diagnosticHandlers = diagnosticEvents.map(type => {
      const handler = () => addIOSDiagnostic("Audio event: " + type, {
        readyState: audio.readyState,
        networkState: audio.networkState,
        mediaErrorCode: audio.error?.code ?? null,
        mediaErrorMessage: audio.error?.message || ""
      });
      audio.addEventListener(type, handler);
      return [type, handler] as const;
    });
    addIOSDiagnostic("preload:before-src", { configuredAudioUrl: audioUrl });
    audio.addEventListener("canplay", handleReady);
    audio.addEventListener("suspend", handleReady);
    audio.addEventListener("error", handleError);
    audio.src = audioUrl;
    audio.load();
    if (audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) setAudioReady(true);
    return () => {
      audio.pause();
      audio.removeEventListener("canplay", handleReady);
      audio.removeEventListener("suspend", handleReady);
      audio.removeEventListener("error", handleError);
      diagnosticHandlers.forEach(([type, handler]) => audio.removeEventListener(type, handler));
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, [store?.ar_audio_url, store?.slug]);

  const apple = isApple();
  const android = isAndroid();
  const supportedMobile = apple || android;

  // The viewer stays visible and measurable. Its renderer and AR capability
  // detection need a real layout box before activateAR() can start a session.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!store) return;
    if (apple) {
      const usdzReady = Boolean(store.iphone_usdz_url?.trim());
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
        const returnedFromAndroidAR = android &&
          (arSessionActiveRef.current || arLaunchPendingRef.current);
        if (arSessionActiveRef.current || arLaunchPendingRef.current) stopArAudio();
        arLaunchPendingRef.current = false;
        arSessionActiveRef.current = false;
        if (returnedFromAndroidAR && !giftRedirectedRef.current) {
          giftRedirectedRef.current = true;
          const giftPageUrl = `${window.location.origin}/s/${encodeURIComponent(slug)}?gift=1`;
          window.location.replace(giftPageUrl);
        }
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
      if (document.visibilityState === "visible" && Date.now() < suppressInitialFocusUntilRef.current) return;
      if (document.visibilityState === "visible" && pageWasHiddenDuringARRef.current) {
        const returnedFromAndroidAR = android &&
          (arSessionActiveRef.current || arLaunchPendingRef.current);
        stopArAudio();
        pageWasHiddenDuringARRef.current = false;
        arLaunchPendingRef.current = false;
        arSessionActiveRef.current = false;
        if (returnedFromAndroidAR && !giftRedirectedRef.current) {
          giftRedirectedRef.current = true;
          const giftPageUrl = `${window.location.origin}/s/${encodeURIComponent(slug)}?gift=1`;
          window.location.replace(giftPageUrl);
        }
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
      if (Date.now() < suppressInitialFocusUntilRef.current) return;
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
    addIOSDiagnostic("Կոճակը սեղմվեց", {
      audioReady,
      audioLoadFailed,
      userActivation: (navigator as any).userActivation ? {
        isActive: (navigator as any).userActivation.isActive,
        hasBeenActive: (navigator as any).userActivation.hasBeenActive
      } : "API unavailable",
      popupSettingHint: "If popup:blocked appears, Safari did not provide a new browsing context."
    });
    try {
      // iPhone uses the USDZ directly; it must not wait for the Android GLB
      // or model-viewer's WebXR capability checks.
      if (apple) {
        const usdzUrl = store?.iphone_usdz_url?.trim();
        if (!usdzUrl) {
          setArMessage("Այս խանութի համար iPhone-ի 3D մոդելը կարգավորված չէ։");
          return;
        }
        arLaunchPendingRef.current = true;
        arSessionActiveRef.current = false;
        pageWasHiddenDuringARRef.current = false;
        setArMessage("");
        const audioStartedInTab = startAudioInSeparateTab();
        if (!audioStartedInTab) startArAudio();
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
      {supportedMobile ? (apple ? (
        <button
          type="button"
          className={"santa-cta" + (!audioReady ? " santa-cta-waiting" : "")}
          onClick={launchAR}
          aria-busy={!audioReady}
        >
          <span>{audioReady ? "Բացել AR ցուցադրումը" : audioLoadFailed ? "Փորձել AR-ը · ախտորոշել ձայնի սխալը" : "Սեղմել՝ ստուգելու ձայնն ու բացելու AR-ը"}</span>
          <span className="santa-cta-arrow">↗</span>
        </button>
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
      {arMessage && <p className="santa-notice" role="status">{arMessage}</p>}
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
      ar_audio_url: store.ar_audio_url || "", instagram_handle: store.instagram_handle || "",
      iphone_usdz_url: store.iphone_usdz_url, is_active: store.is_active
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
        <label style={fieldLabel}>iPhone · USDZ Model URL<input style={field} type="url" placeholder="https://cdn.example.com/model.usdz" value={form.iphone_usdz_url} onChange={e => setForm(v => ({ ...v, iphone_usdz_url: e.target.value }))} required /></label>
        <label style={fieldLabel}>Instagram ID<input style={field} type="text" placeholder="@yourshop" value={form.instagram_handle || ""} autoCapitalize="none" autoCorrect="off" onChange={e => setForm(v => ({ ...v, instagram_handle: e.target.value }))} required /></label>
        <div style={{ color: "#778493", fontSize: 11, lineHeight: 1.5, marginTop: -8 }}>Required for the automatic Instagram opening. Enter the username with or without @.</div>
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
