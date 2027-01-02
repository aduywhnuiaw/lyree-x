import type { TimelineDoc } from "../timeline/types";

/** Pure helpers for the preview HUD and transport bar. */

/** Formats the timeline BPM for the preview HUD without losing decimals. */
export function formatBpm(bpm: number): string {
  if (!Number.isFinite(bpm) || bpm <= 0) {
    return "—";
  }
  return String(Math.round(bpm * 100) / 100);
}

/** Clamped 0..1 position of the playhead over the timeline duration. */
export function scrubFraction(time: number, total: number): number {
  if (!Number.isFinite(time) || !Number.isFinite(total) || total <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, time / total));
}

/** Maps a pointer clientX on the scrub slider to a timeline time. */
export function scrubTimeAt(
  clientX: number,
  left: number,
  width: number,
  total: number,
): number {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(total) || total <= 0) {
    return 0;
  }
  const fraction = Math.min(1, Math.max(0, (clientX - left) / width));
  return fraction * total;
}

/** Timeline duration shown by the transport bar (0 for an empty timeline). */
export function transportDuration(doc: TimelineDoc | null | undefined): number {
  if (!doc || doc.clips.length === 0) {
    return 0;
  }
  return doc.clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0);
}

/** Reduces a width/height pair to the smallest aspect label (e.g. 16:9). */
export function aspectLabel(width: number, height: number): string {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return "16:9";
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(Math.round(width), Math.round(height)) || 1;
  return `${Math.round(width / divisor)}:${Math.round(height / divisor)}`;
}
