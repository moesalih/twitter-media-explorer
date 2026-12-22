"use client";

import { Play } from "lucide-react";
import { mediaProxyUrl, type ProfileMediaItem } from "@/lib/profile-media";

/**
 * One clickable media cell in a profile grid (plan steps 6–8): photos
 * render a lazily-loaded static image; videos/GIFs autoplay muted on a
 * loop with their poster frame. Clicking opens the full-screen viewer
 * (step 8) — the inner media is pointer-events-none so the button
 * always receives the click/tap.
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
  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      aria-label={`View ${kind} from @${ownerScreenName}`}
      className="group relative aspect-square w-full cursor-zoom-in overflow-hidden rounded-lg bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {item.type === "photo" ? (
        // Plain <img>: media hosts (pbs.twimg.com) aren't configured
        // Next.js remote image hosts.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={item.media_url_https}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="pointer-events-none h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
        />
      ) : (
        <video
          src={mediaProxyUrl(item.url)}
          poster={item.media_url_https}
          autoPlay
          // React doesn't always apply the muted attribute to the property
          // autoplay checks; set it explicitly so playback is never blocked.
          ref={(element) => {
            if (element) element.muted = true;
          }}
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
