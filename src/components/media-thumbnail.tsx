"use client";

import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { mediaProxyUrl, type ProfileMediaItem } from "@/lib/profile-media";

/**
 * One clickable media cell in a profile grid (plan steps 6–8): photos
 * render a lazily-loaded static image; videos/GIFs autoplay muted on a
 * loop with their poster frame. Clicking opens the full-screen viewer
 * (step 8) — the inner media is pointer-events-none so the button
 * always receives the click/tap.
 *
 * Mobile/performance pass (step 11): a feed can hold dozens of video
 * cells, so a video's `src` is only attached once its cell approaches
 * the viewport (IntersectionObserver, 200px margin — same lazy spirit as
 * the images' `loading="lazy"`), and playback pauses as soon as the cell
 * scrolls away instead of decoding off-screen. Until then the poster
 * frame renders as a plain lazy image, so the grid still looks complete.
 * Users who prefer reduced motion never get autoplay: the poster stays
 * put and the tap target plays the video (with controls) in the viewer.
 */
export function MediaThumbnail({
  item,
  ownerScreenName,
  onSelect,
}: {
  item: ProfileMediaItem;
  ownerScreenName: string;
  onSelect: (item: ProfileMediaItem) => void;
}) {
  const kind = item.type === "photo" ? "photo" : "video";
  const isVideo = item.type !== "photo";
  const cellRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // `activated` latches the first time the cell nears the viewport, so
  // the <video> (and its download) mounts only when it can be seen;
  // `visible` tracks the viewport continuously to pause when off-screen.
  const [activated, setActivated] = useState(false);
  const [visible, setVisible] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (!isVideo) return;
    const cell = cellRef.current;
    if (!cell || typeof IntersectionObserver === "undefined") {
      setActivated(true);
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setVisible(entry.isIntersecting);
        if (entry.isIntersecting) setActivated(true);
      },
      { rootMargin: "200px 0px", threshold: 0 },
    );
    observer.observe(cell);
    return () => observer.disconnect();
  }, [isVideo]);

  useEffect(() => {
    if (!isVideo) return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(query.matches);
    const onChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, [isVideo]);

  // Play only while on-screen (and motion is welcome); pause otherwise.
  // The element stays mounted once activated, so scrolling back resumes
  // without re-downloading.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isVideo) return;
    if (visible && !reducedMotion) {
      video.play().catch(() => {
        // Autoplay can still be refused (data saver, battery saver);
        // the poster frame keeps the cell meaningful either way.
      });
    } else {
      video.pause();
    }
  }, [isVideo, visible, reducedMotion, activated]);

  const showVideo = isVideo && activated && !reducedMotion;

  return (
    <button
      ref={cellRef}
      type="button"
      onClick={() => onSelect(item)}
      aria-label={`View ${kind} from @${ownerScreenName}`}
      className="group relative aspect-square w-full cursor-zoom-in touch-manipulation overflow-hidden rounded-lg bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {item.type === "photo" || !showVideo ? (
        // Plain <img>: media hosts (pbs.twimg.com) aren't configured
        // Next.js remote image hosts. For a not-yet-activated (or
        // reduced-motion) video this is its lazy poster frame.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={item.media_url_https}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="pointer-events-none h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
        />
      ) : (
        <video
          ref={(element) => {
            videoRef.current = element;
            // React doesn't always apply the muted attribute to the
            // property autoplay checks; set it explicitly so playback
            // is never blocked.
            if (element) element.muted = true;
          }}
          src={mediaProxyUrl(item.url)}
          poster={item.media_url_https}
          muted
          loop
          playsInline
          preload="metadata"
          aria-hidden
          className="pointer-events-none h-full w-full bg-black object-cover"
        />
      )}
      {item.type !== "photo" && (
        <span
          aria-hidden
          className="pointer-events-none absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full bg-black/60 text-white"
        >
          <Play className="size-3.5 fill-current" />
        </span>
      )}
    </button>
  );
}
