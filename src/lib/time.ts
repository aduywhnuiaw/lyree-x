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
