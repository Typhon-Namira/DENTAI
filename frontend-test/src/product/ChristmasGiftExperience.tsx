import { useEffect, useMemo, useState } from "react";
import "./christmas-gift.css";

type GiftStore = {
  name: string;
  slug: string;
  instagram_handle?: string | null;
};

export function ChristmasGiftExperience({ slug }: { slug: string }) {
  const [store, setStore] = useState<GiftStore | null>(null);
  const [loadError, setLoadError] = useState("");

  const snowflakes = useMemo(() => Array.from({ length: 42 }, (_, index) => ({
    left: ((index * 47 + 13) % 100) + "%",
    delay: (-((index * 19) % 24)) + "s",
    duration: (13 + ((index * 7) % 13)) + "s",
    size: (2 + ((index * 5) % 4)) + "px",
    opacity: 0.2 + ((index * 13) % 35) / 100
  })), []);

  useEffect(() => {
    let active = true;
    const path = "public/" + encodeURIComponent(slug);
    fetch("/api/ar-showroom?path=" + encodeURIComponent(path), {
      credentials: "same-origin",
      cache: "no-store"
    }).then(async response => {
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.detail || "Instagram gift is unavailable.");
      return body as GiftStore;
    }).then(value => {
      if (active) setStore(value);
    }).catch(reason => {
      if (active) setLoadError(reason instanceof Error ? reason.message : "Could not load the gift.");
    });
    return () => { active = false; };
  }, [slug]);

  const instagramHandle = store?.instagram_handle?.trim() || "";
  const instagramUrl = instagramHandle
    ? "https://www.instagram.com/" + encodeURIComponent(instagramHandle) + "/"
    : "";

  useEffect(() => {
    if (!instagramUrl) return;
    const timer = window.setTimeout(() => {
      window.location.assign(instagramUrl);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [instagramUrl]);

  return (
    <main className="christmas-gift-page">
      <div className="christmas-gift-vignette" aria-hidden="true" />
      <div className="christmas-gift-spotlight" aria-hidden="true" />
      <div className="christmas-gift-snow" aria-hidden="true">
        {snowflakes.map((flake, index) => (
          <i key={index} style={{
            left: flake.left,
            animationDelay: flake.delay,
            animationDuration: flake.duration,
            width: flake.size,
            height: flake.size,
            opacity: flake.opacity
          }} />
        ))}
      </div>

      <section className="christmas-gift-stage" aria-label="Ձմեռ Պապի ամանորյա նվերը">
        <div className="christmas-gift-heading">ՁՄԵՌ ՊԱՊԻ ՎԵՐՋԻՆ ԱՆԱԿՆԿԱԼԸ</div>
        <div className="christmas-gift-scene">
          <div className="christmas-gift-halo" aria-hidden="true" />
          <div className="christmas-gift-box">
            <div className="christmas-gift-inner-glow" aria-hidden="true" />
            <div className="christmas-gift-card">
              <div className="christmas-gift-card-ornament">✦ ❄ ✦</div>
              <div className="christmas-gift-card-kicker">ՁՄԵՌ ՊԱՊԻ ՆՎԵՐԸ</div>
              <p className="christmas-gift-card-copy">
                Հետևիր մեր Instagram-ի էջին։<br />
                Լուսանկարվիր ինձ հետ և ուղարկիր լուսանկարը մեր էջին։<br />
                Ստացիր իմ ամանորյա նվերը՝
              </p>
              <div className="christmas-gift-discount">10% ԶԵՂՉ</div>
              <div className="christmas-gift-card-footer">քո հաջորդ գնումի համար</div>
              {instagramHandle ? (
                <a className="christmas-gift-instagram" href={instagramUrl}>
                  <span aria-hidden="true">◎</span> @{instagramHandle}
                </a>
              ) : (
                <div className="christmas-gift-instagram christmas-gift-instagram-missing">
                  Instagram-ի էջը դեռ կարգավորված չէ։
                </div>
              )}
            </div>

            <div className="christmas-gift-box-body">
              <div className="christmas-gift-ribbon christmas-gift-ribbon-front" />
              <div className="christmas-gift-box-seam" />
            </div>
            <div className="christmas-gift-box-lid">
              <div className="christmas-gift-lid-ribbon" />
              <div className="christmas-gift-bow">
                <span />
                <span />
                <i />
              </div>
            </div>
            <div className="christmas-gift-floor-shadow" aria-hidden="true" />
          </div>
        </div>

        <div className="christmas-gift-caption">
          {store?.name ? store.name : "Մի փոքրիկ ամանորյա հրաշք"}
        </div>
        <div className="christmas-gift-status" aria-live="polite">
          {loadError
            ? "Խնդրում ենք կապվել խանութի հետ։"
            : instagramHandle
              ? "Instagram-ի էջը բացվում է…"
              : "Ձեր ամանորյա նվերը՝ սիրով։"}
        </div>
        {instagramUrl && (
          <a className="christmas-gift-fallback-link" href={instagramUrl}>
            Շարունակել Instagram-ում
          </a>
        )}
      </section>
    </main>
  );
}
