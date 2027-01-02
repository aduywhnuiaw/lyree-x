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
  /** Source position at slice start in original media time, seconds. */
  sourceOffset: number;
  /** Audible output duration on the timeline, seconds. */
  duration: number;
  gain: number;
  /** Playback rate multiplier (0.25..4). */
  playbackRate: number;
  reverse: boolean;
  /** Offset into the (possibly reversed) decoded AudioBuffer, seconds. */
  bufferOffset: number;
  /** Amount of buffer content consumed, in buffer seconds (duration × rate). */
  bufferDuration: number;
};

/**
 * Maps an audio schedule item onto a decoded source buffer, applying speed
 * and reverse:
 *  - forward: sourceOffset is the start position, bufferOffset = sourceOffset;
 *  - reverse: sourceOffset is the high source position at the slice start and
 *    playback descends through a reversed copy of the source buffer;
 *  - when `sourceDuration` is known, duration is clipped to the available
 *    source range (with leading silence trimmed for reverse clips that start
 *    beyond the end of the file).
 */
export function playbackWindow(
  item: AudioScheduleItem,
  sourceDuration?: number,
): AudioPlaybackWindow | null {
  if (item.duration <= 0 || item.startInExport < 0) {
    return null;
  }
  const rawSpeed = Number.isFinite(item.speed) ? item.speed : 1;
  const speed = Math.max(0.25, Math.min(4, rawSpeed));
  const reverse = item.reverse === true;
  const sourceOffset = Math.max(0, item.sourceOffset);
  const gain = Math.max(0, item.gain);
  const finiteDuration =
    sourceDuration !== undefined && Number.isFinite(sourceDuration)
      ? Math.max(0, sourceDuration)
      : undefined;

  if (!reverse) {
    let bufferDuration = item.duration * speed;
    if (finiteDuration !== undefined) {
      bufferDuration = Math.min(bufferDuration, Math.max(0, finiteDuration - sourceOffset));
    }
    if (bufferDuration <= 1e-9) {
      return null;
    }
    return {
      startInExport: item.startInExport,
      sourceOffset,
      duration: bufferDuration / speed,
      gain,
      playbackRate: speed,
      reverse: false,
      bufferOffset: sourceOffset,
      bufferDuration,
    };
  }

  // Reverse playback needs the media length to offset into the reversed copy.
  if (finiteDuration === undefined) {
    return null;
  }
  let startInExport = item.startInExport;
  let outputBudget = item.duration;
  let sourceStart = sourceOffset;
  if (sourceStart > finiteDuration) {
    const lead = (sourceStart - finiteDuration) / speed;
    if (lead >= outputBudget - 1e-9) {
      return null;
    }
    startInExport += lead;
    outputBudget -= lead;
    sourceStart = finiteDuration;
  }
  const duration = Math.min(outputBudget, sourceStart / speed);
  if (duration <= 1e-9) {
    return null;
  }
  const bufferDuration = duration * speed;
  const bufferOffset = Math.max(0, finiteDuration - sourceStart);
  return {
    startInExport,
    sourceOffset,
    duration,
    gain,
    playbackRate: speed,
    reverse: true,
    bufferOffset,
    bufferDuration,
  };
}

/** Copies decoded channels in reverse order for reversed audio clips. */
export function createReversedBuffer<T extends AudioBufferLike>(
  createBuffer: (
    channels: number,
    length: number,
    sampleRate: number,
  ) => T,
  source: AudioBufferLike,
): T {
  const reversed = createBuffer(source.numberOfChannels, source.length, source.sampleRate);
  for (let channel = 0; channel < source.numberOfChannels; channel += 1) {
    const input = source.getChannelData(channel);
    const output = reversed.getChannelData(channel);
    const length = Math.min(input.length, source.length);
    for (let index = 0; index < length; index += 1) {
      output[index] = input[source.length - 1 - index] ?? 0;
    }
  }
  return reversed;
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
  const reversed = new Map<string, Promise<AudioBuffer>>();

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

  const reversedFile = (path: string, buffer: AudioBuffer): Promise<AudioBuffer> => {
    const existing = reversed.get(path);
    if (existing) {
      return existing;
    }
    const promise = Promise.resolve().then(() =>
      createReversedBuffer<AudioBuffer>(
        (channelCount, frameCount, rate) =>
          context.createBuffer(channelCount, frameCount, rate),
        buffer,
      ),
    );
    reversed.set(path, promise);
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
    let playbackBuffer = buffer;
    if (window.reverse) {
      playbackBuffer = await reversedFile(item.path, buffer);
      if (options.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
    }
    const source = context.createBufferSource();
    source.buffer = playbackBuffer;
    source.playbackRate.value = window.playbackRate;
    const gain = context.createGain();
    gain.gain.value = window.gain;
    source.connect(gain);
    gain.connect(context.destination);
    // Start at the buffer offset and stop at the exact output timeline end;
    // playbackRate scales the consumed buffer span automatically.
    source.start(window.startInExport, window.bufferOffset);
    source.stop(window.startInExport + window.duration);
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
