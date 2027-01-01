import type { SubtitleCue } from "./timeline";

function clampSeconds(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return seconds;
}

/** SRT timestamp: HH:MM:SS,mmm (rounded to the nearest millisecond). */
export function formatSrtTime(seconds: number): string {
  const totalMs = Math.round(clampSeconds(seconds) * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(
    secs,
  ).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

/** LRC timestamp: [mm:ss.xx] (centiseconds; minutes are not wrapped at 60). */
export function formatLrcTime(seconds: number): string {
  const totalCs = Math.round(clampSeconds(seconds) * 100);
  const minutes = Math.floor(totalCs / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(
    cs,
  ).padStart(2, "0")}`;
}

function normalizeCues(cues: SubtitleCue[]): SubtitleCue[] {
  return cues
    .filter((cue) => cue.text.trim().length > 0 && cue.end > cue.start)
    .map((cue) => ({ ...cue, text: cue.text.replace(/\r\n?/g, "\n") }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

export function formatSrt(cues: SubtitleCue[]): string {
  const sorted = normalizeCues(cues);
  return sorted
    .map((cue, index) => {
      const block = `${index + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(
        cue.end,
      )}\n${cue.text}`;
      return block;
    })
    .join("\n\n")
    .concat(sorted.length > 0 ? "\n" : "");
}

export type LrcOptions = {
  /** Emit enhanced LRC `<mm:ss.xx>` word offsets when word timings exist. */
  enhanced?: boolean;
  title?: string;
  artist?: string;
  offsetMs?: number;
};

export function formatLrc(cues: SubtitleCue[], options: LrcOptions = {}): string {
  const sorted = normalizeCues(cues);
  const lines: string[] = [];
  if (options.title) {
    lines.push(`[ti:${options.title}]`);
  }
  if (options.artist) {
    lines.push(`[ar:${options.artist}]`);
  }
  if (options.offsetMs) {
    lines.push(`[offset:${Math.round(options.offsetMs)}]`);
  }
  for (const cue of sorted) {
    const text = cue.text.replace(/\n+/g, " ");
    if (options.enhanced && cue.words && cue.words.length > 0) {
      const words = [...cue.words].sort((a, b) => a.start - b.start);
      const body = words
        .map((word) => `<${formatLrcTime(word.start)}>${word.text}`)
        .join(" ");
      lines.push(`[${formatLrcTime(cue.start)}]${body}`);
    } else {
      lines.push(`[${formatLrcTime(cue.start)}]${text}`);
    }
  }
  return lines.join("\n").concat(lines.length > 0 ? "\n" : "");
}
