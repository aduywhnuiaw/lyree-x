import type { AudioScheduleItem } from "./timeline";

export type AudioBufferLike = {
  sampleRate: number;
  numberOfChannels: number;
  length: number;
  getChannelData: (channel: number) => Float32Array;
};

export const EXPORT_SAMPLE_RATE = 48_000;
export const EXPORT_CHANNELS = 2;

/** Encodes PCM audio as 16-bit little-endian WAV (deterministic, testable). */
export function encodeWavPcm16(buffer: AudioBufferLike): Uint8Array {
  const channels = Math.max(1, buffer.numberOfChannels);
  const frames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataSize = frames * blockAlign;
  const output = new Uint8Array(44 + dataSize);
  const view = new DataView(output.buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      output[offset + index] = text.charCodeAt(index);
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // linear PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  const channelData: Float32Array[] = [];
  for (let channel = 0; channel < channels; channel += 1) {
    channelData.push(buffer.getChannelData(Math.min(channel, buffer.numberOfChannels - 1)));
  }
  let offset = 44;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const raw = channelData[channel][frame] ?? 0;
      const clamped = Math.max(-1, Math.min(1, raw));
      const sample = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
      view.setInt16(offset, sample, true);
      offset += 2;
    }
  }
  return output;
}

/** Schedule position for one audio clip inside an OfflineAudioContext mix. */
export type AudioPlaybackWindow = {
  startInExport: number;
  sourceOffset: number;
  duration: number;
  gain: number;
};

export function playbackWindow(item: AudioScheduleItem, sourceDuration?: number): AudioPlaybackWindow | null {
  if (item.duration <= 0 || item.startInExport < 0) {
    return null;
  }
  let duration = item.duration;
  if (sourceDuration !== undefined && Number.isFinite(sourceDuration)) {
    const available = Math.max(0, sourceDuration - item.sourceOffset);
    duration = Math.min(duration, available);
  }
  if (duration <= 0) {
    return null;
  }
  return {
    startInExport: item.startInExport,
    sourceOffset: Math.max(0, item.sourceOffset),
    duration,
    gain: Math.max(0, item.gain),
  };
}

export type MixAudioOptions = {
  sampleRate?: number;
  channels?: number;
  signal?: AbortSignal;
  /** URL resolver for fetch (asset protocol in Tauri). */
  resolveUrl: (path: string) => string;
  /** Optional byte loader fallback (Tauri command) when fetch is blocked. */
  readBytes?: (path: string) => Promise<ArrayBuffer>;
  onProgress?: (loaded: number, total: number) => void;
};

async function loadAudioBytes(
  path: string,
  options: MixAudioOptions,
): Promise<ArrayBuffer> {
  try {
    const response = await fetch(options.resolveUrl(path));
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.arrayBuffer();
  } catch (error) {
    if (!options.readBytes) {
      throw new Error(`Не удалось прочитать аудиофайл ${path}: ${String(error)}`);
    }
    return options.readBytes(path);
  }
}

/**
 * Mixes all active audio clips into a stereo AudioBuffer using
 * OfflineAudioContext: each clip is placed at its export-relative start with
 * its source offset and duration. Clips are decoded once per file.
 */
export async function renderAudioMix(
  items: AudioScheduleItem[],
  duration: number,
  options: MixAudioOptions,
): Promise<AudioBuffer> {
  if (typeof OfflineAudioContext === "undefined") {
    throw new Error("OfflineAudioContext недоступен в этой среде.");
  }
  const sampleRate = options.sampleRate ?? EXPORT_SAMPLE_RATE;
  const channels = options.channels ?? EXPORT_CHANNELS;
  const length = Math.max(1, Math.ceil(duration * sampleRate));
  const context = new OfflineAudioContext(channels, length, sampleRate);
  const decoded = new Map<string, Promise<AudioBuffer>>();

  const decodeFile = (path: string): Promise<AudioBuffer> => {
    const existing = decoded.get(path);
    if (existing) {
      return existing;
    }
    const promise = (async () => {
      const bytes = await loadAudioBytes(path, options);
      if (options.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      // decodeAudioData detaches the buffer, so hand it a copy.
      return await context.decodeAudioData(bytes.slice(0));
    })();
    decoded.set(path, promise);
    return promise;
  };

  let loaded = 0;
  for (const item of items) {
    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    let buffer: AudioBuffer;
    try {
      buffer = await decodeFile(item.path);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }
      throw new Error(`Не удалось декодировать аудио ${item.path}: ${String(error)}`);
    }
    loaded += 1;
    options.onProgress?.(loaded, items.length);
    const window = playbackWindow(item, buffer.duration);
    if (!window) {
      continue;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = window.gain;
    source.connect(gain);
    gain.connect(context.destination);
    source.start(window.startInExport, window.sourceOffset, window.duration);
  }

  if (options.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  const rendered = await context.startRendering();
  if (options.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  return rendered;
}
