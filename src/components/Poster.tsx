"use client";
import { useEffect, useRef, useState } from "react";
import { placeholderColors } from "@/lib/format";
import styles from "./Poster.module.css";

type Props = {
  title: string;
  src: string | null;
  variant: "row" | "item" | "card" | "result" | "mini";
};

/** A poster image, or a colored tile with the title when there is none (or it fails to load). */
export function Poster({ title, src, variant }: Props) {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);

  useEffect(() => {
    // An error before hydration fires no onError; catch it here.
    const img = ref.current;
    if (img?.complete && img.naturalWidth === 0) setFailed(true);
  }, [src]);

  const className = `${styles.poster} ${styles[variant]}`;
  if (!src || failed) {
    const colors = placeholderColors(title);
    const showTitle = variant !== "result" && variant !== "mini";
    return (
      <span className={`${className} ${styles.placeholder}`} style={colors} aria-hidden="true">
        {showTitle ? title : null}
      </span>
    );
  }
  return (
    // Plain <img>: posters come from TMDB / Open Library CDNs; no Vercel image optimization quota.
    // eslint-disable-next-line @next/next/no-img-element
    <img ref={ref} className={className} src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
  );
}
