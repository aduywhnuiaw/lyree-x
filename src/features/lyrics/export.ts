import { roundMs, type LyricLine, type LyricsDoc } from "./model";

export type ExportFormat = "lrc" | "srt" | "json" | "csv";

function toMs(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return Math.round(seconds * 1000);
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

/** mm:ss.mmm (minutes can exceed 59). Keeps millisecond precision. */
export function formatLrcTime(seconds: number): string {
  const ms = toMs(seconds);
  const minutes = Math.floor(ms / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  return `${pad(minutes)}:${pad(secs)}.${pad(ms % 1000, 3)}`;
}

/** hh:mm:ss,mmm for SubRip. */
export function formatSrtTime(seconds: number): string {
  const ms = toMs(seconds);
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)},${pad(ms % 1000, 3)}`;
}

function lineText(line: LyricLine): string {
  return (line.text || line.words.map((word) => word.text).join(" ")).replace(/\s+/g, " ").trim();
}

function sortedLines(doc: LyricsDoc): LyricLine[] {
  return [...doc.lines].sort((a, b) => a.start - b.start);
}

/** Canonical timing JSON (version 1) with millisecond-precise seconds. */
export function exportLyricsJson(doc: LyricsDoc): string {
  const payload: Record<string, unknown> = {
    version: 1,
  };
  if (doc.language && doc.language.trim()) {
    payload.language = doc.language.trim();
  }
  payload.lines = doc.lines.map((line) => ({
    text: line.text,
    start: roundMs(line.start),
    end: roundMs(line.end),
    words: line.words.map((word) => ({
      text: word.text,
      start: roundMs(word.start),
      end: roundMs(word.end),
    })),
  }));
  return `${JSON.stringify(payload, null, 2)}\n`;
}

function csvCell(value: string): string {
  if (/[",\r\n;]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** CSV: line number, word, start, end; times as mm:ss.mmm. */
export function exportLyricsCsv(doc: LyricsDoc): string {
  const rows = ["line,word,start,end"];
  doc.lines.forEach((line, lineIndex) => {
    if (line.words.length === 0) {
      rows.push(
        [
          String(lineIndex + 1),
          csvCell(lineText(line)),
          formatLrcTime(line.start),
          formatLrcTime(line.end),
        ].join(","),
      );
      return;
    }
    for (const word of line.words) {
      rows.push(
        [
          String(lineIndex + 1),
          csvCell(word.text),
          formatLrcTime(word.start),
          formatLrcTime(word.end),
        ].join(","),
      );
    }
  });
  return `${rows.join("\n")}\n`;
}

/** LRC with [mm:ss.mmm] line timestamps; sorted chronologically. */
export function exportLyricsLrc(doc: LyricsDoc): string {
  const lines = sortedLines(doc).map((line) => {
    const text = lineText(line).replace(/\r?\n/g, " ");
    return `[${formatLrcTime(line.start)}]${text}`;
  });
  return `${lines.join("\n")}${lines.length > 0 ? "\n" : ""}`;
}

/** SRT with hh:mm:ss,mmm timestamps; sorted chronologically. */
export function exportLyricsSrt(doc: LyricsDoc): string {
  const lines = sortedLines(doc);
  const blocks = lines.map((line, index) => {
    const text = lineText(line) || "—";
    return `${index + 1}\n${formatSrtTime(line.start)} --> ${formatSrtTime(line.end)}\n${text}`;
  });
  return `${blocks.join("\n\n")}${blocks.length > 0 ? "\n" : ""}`;
}

export function exportLyrics(doc: LyricsDoc, format: ExportFormat): string {
  switch (format) {
    case "json":
      return exportLyricsJson(doc);
    case "csv":
      return exportLyricsCsv(doc);
    case "lrc":
      return exportLyricsLrc(doc);
    case "srt":
      return exportLyricsSrt(doc);
  }
}

export function exportExtension(format: ExportFormat): string {
  return format;
}

export function exportMime(format: ExportFormat): string {
  switch (format) {
    case "json":
      return "application/json;charset=utf-8";
    case "csv":
      return "text/csv;charset=utf-8";
    case "lrc":
      return "text/plain;charset=utf-8";
    case "srt":
      return "application/x-subrip;charset=utf-8";
  }
}
