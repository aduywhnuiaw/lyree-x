export function beatDuration(bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) {
    throw new Error("BPM must be finite and greater than zero");
  }
  return 60 / bpm;
}

export function beatTime(index: number, bpm: number, offset = 0): number {
  if (!Number.isFinite(offset)) {
    throw new Error("Offset must be finite");
  }
  return offset + index * beatDuration(bpm);
}

export function nearestBeat(time: number, bpm: number, offset = 0): number {
  if (!Number.isFinite(time)) {
    throw new Error("Time must be finite");
  }
  return Math.round((time - offset) / beatDuration(bpm));
}

export function parseTimecode(value: string): number | null {
  const trimmed = value.trim().replace(",", ".");
  if (!trimmed) {
    return null;
  }

  const parts = trimmed.split(":");
  if (parts.length > 3) {
    return null;
  }

  const numeric = parts.map((part) => Number(part));
  if (numeric.some((part) => !Number.isFinite(part))) {
    return null;
  }

  if (parts.length === 1) {
    return numeric[0];
  }

  const seconds = numeric[numeric.length - 1];
  const minutes = numeric[numeric.length - 2];
  const hours = numeric.length === 3 ? numeric[0] : 0;
  return hours * 3600 + minutes * 60 + seconds;
}

export function formatTimecode(seconds: number, includeMs = true): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "00:00.000";
  }
  const totalMs = Math.round(seconds * 1000);
  const minutes = Math.floor(totalMs / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  const base = `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return includeMs ? `${base}.${String(ms).padStart(3, "0")}` : base;
}
