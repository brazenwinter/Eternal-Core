import { useEffect, useRef, useState, type ComponentProps } from "react";
import type { ArtworkOption } from "../artworkFilters";
import { Img } from "./Img";

/** A picture of a gallery. An animated one is several megabytes, played at full size in every tile at once: where the
 *  catalog has a small video of it, that is what moves here, and only while it is near the screen. */
export function GalleryPicture({ choice, ...picture }: ComponentProps<typeof Img> & { choice?: ArtworkOption }) {
  const [failed, setFailed] = useState("");
  const video = choice && !choice.sensitiveMotion && /^https:\/\/[^?#]+\.webm(?:[?#]|$)/i.test(choice.thumb) ? choice.thumb : "";
  return video && video !== failed ? <GalleryVideo src={video} className={picture.className} onError={() => setFailed(video)} /> : <Img {...picture} />;
}

function GalleryVideo({ src, className, onError }: { src: string; className?: string; onError: () => void }) {
  const holder = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      setNear(entry.isIntersecting);
      if (!entry.isIntersecting) setReady(false);
    }, { rootMargin: "300px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <span ref={holder} style={{ position: "absolute", inset: 0 }}>
    {near && <video src={src} className={`${className ?? ""}${ready ? " is-loaded" : ""}`} muted loop autoPlay playsInline
      disablePictureInPicture aria-hidden="true" draggable={false} onLoadedData={() => setReady(true)} onError={onError} />}
  </span>;
}
