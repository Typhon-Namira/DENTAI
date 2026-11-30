export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const slug = String(req.query?.slug || new URL(req.url, "https://ar.teta2.com").searchParams.get("slug") || "").toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return res.status(400).send("Invalid store link.");
  }

  const host = req.headers.host || "ar.teta2.com";
  const origin = `https://${host}`;
  const fallback = `${origin}/?ar_error=launch`;
  try {
    const response = await fetch(`${origin}/api/ar-showroom?path=${encodeURIComponent(`public/${slug}`)}`, {
      headers: { Accept: "application/json" },
      cache: "no-store"
    });
    if (!response.ok) return res.status(response.status).send("This AR showroom link is unavailable.");
    const store = await response.json();
    const ua = String(req.headers["user-agent"] || "");

    if (/Android/i.test(ua)) {
      const params = new URLSearchParams({
        file: store.android_glb_url,
        mode: "ar_preferred",
        title: store.name
      });
      if (store.android_audio_url) params.set("sound", store.android_audio_url);
      const intent = `intent://arvr.google.com/scene-viewer/1.0?${params.toString()}#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(fallback)};end;`;
      res.setHeader("Location", intent);
      return res.status(302).end();
    }

    if (/iPhone|iPad|iPod/i.test(ua)) {
      res.setHeader("Location", store.iphone_usdz_url);
      return res.status(302).end();
    }

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${String(store.name).replace(/[&<>"]/g, "")} · AR</title></head><body style="font-family:system-ui;padding:32px"><h2>Open this store link on an iPhone or Android device</h2><p>Camera-based AR is available on supported mobile devices.</p></body></html>`);
  } catch (error) {
    console.error("AR launch route error:", error);
    return res.status(503).send("AR launch is temporarily unavailable.");
  }
}
