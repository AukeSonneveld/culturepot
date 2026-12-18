import { initials } from "@/lib/format";
import ui from "./ui.module.css";

const AVATAR_COLORS = ["#CCC9E6", "#FDE4D6", "#ACDFB7", "#BFD9F7", "#E5E4F3"];

function colorFor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

/** Initials in a colored circle, as in the mockups. */
export function Avatar({ name, id, size = 32 }: { name: string; id: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className={ui.avatar}
      style={{ width: size, height: size, background: colorFor(id), fontSize: Math.round(size * 0.36) }}
    >
      {initials(name)}
    </span>
  );
}
