import { describe, expect, it } from "vitest";
import {
  createReversedBuffer,
  encodeWavPcm16,
  playbackWindow,
  type AudioBufferLike,
} from "./audio";

function fakeBuffer(length: number, sampleRate: number, channels: number, fill: number[][]): AudioBufferLike {
  return {
    sampleRate,
    numberOfChannels: channels,
    length,
    getChannelData: (channel: number) => Float32Array.from(fill[channel]),
  };
}

describe("WAV encoding", () => {
  it("writes a RIFF/WAVE header and 16-bit interleaved samples", () => {
    const buffer = fakeBuffer(4, 48000, 2, [
      [0, 0.5, -0.5, 1],
      [-1, 0.25, -0.25, 0],
    ]);
    const wav = encodeWavPcm16(buffer);
    const view = new DataView(wav.buffer);
    const ascii = (offset: number, length: number) =>
      String.fromCharCode(...wav.subarray(offset, offset + length));

    expect(ascii(0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + 4 * 4);
    expect(ascii(8, 4)).toBe("WAVE");
    expect(ascii(12, 4)).toBe("fmt ");
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(2); // channels
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(28, true)).toBe(48000 * 4);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(16);
    expect(wav.length).toBe(44 + 16);

    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(-32768);
    expect(view.getInt16(48, true)).toBe(Math.round(0.5 * 32767));
    expect(view.getInt16(50, true)).toBe(Math.round(0.25 * 32767));
    expect(view.getInt16(52, true)).toBe(Math.round(-0.5 * 32768));
    expect(view.getInt16(54, true)).toBe(Math.round(-0.25 * 32768));
    expect(view.getInt16(56, true)).toBe(32767);
    expect(view.getInt16(58, true)).toBe(0);
  });

  it("clamps out-of-range samples", () => {
    const buffer = fakeBuffer(2, 44100, 1, [[2, -3]]);
    const wav = encodeWavPcm16(buffer);
    const view = new DataView(wav.buffer);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32768);
  });
});

describe("audio playback windows", () => {
  it("clips playback duration to the decoded source length", () => {
    const window = playbackWindow(
      {
        clipId: "a",
        path: "a.wav",
        startInExport: 0.5,
        sourceOffset: 2,
        duration: 4,
        gain: 0.8,
        speed: 1,
        reverse: false,
      },
      4.5,
    );
    expect(window).toEqual({
      startInExport: 0.5,
      sourceOffset: 2,
      duration: 2.5,
      gain: 0.8,
      playbackRate: 1,
      reverse: false,
      bufferOffset: 2,
      bufferDuration: 2.5,
    });
  });

  it("drops empty or out-of-source windows", () => {
    const base = {
      clipId: "a",
      path: "a.wav",
      startInExport: 0,
      sourceOffset: 0,
      duration: 1,
      gain: 1,
      speed: 1,
      reverse: false,
    };
    expect(playbackWindow({ ...base, sourceOffset: 5 }, 3)).toBeNull();
    expect(playbackWindow({ ...base, sourceOffset: 0, duration: 0 }, 3)).toBeNull();
    expect(playbackWindow({ ...base, startInExport: -1 }, 3)).toBeNull();
  });

  it("maps forward speed into playback rate and buffer span", () => {
    const window = playbackWindow(
      {
        clipId: "fast",
        path: "a.wav",
        startInExport: 1,
        sourceOffset: 1,
        duration: 2,
        gain: 0.5,
        speed: 2,
        reverse: false,
      },
      10,
    );
    expect(window).toMatchObject({
      startInExport: 1,
      sourceOffset: 1,
      duration: 2,
      playbackRate: 2,
      bufferOffset: 1,
      bufferDuration: 4,
      gain: 0.5,
      reverse: false,
    });

    // Available source limits the output duration: 5 s file, offset 3,
    // speed 2, requested 2 s timeline -> only 2 s source = 1 s output.
    const clipped = playbackWindow(
      {
        clipId: "fast",
        path: "a.wav",
        startInExport: 0,
        sourceOffset: 3,
        duration: 2,
        gain: 1,
        speed: 2,
        reverse: false,
      },
      5,
    );
    expect(clipped).toMatchObject({
      duration: 1,
      bufferDuration: 2,
      playbackRate: 2,
      bufferOffset: 3,
    });
  });

  it("maps reverse playback into reversed-buffer offsets", () => {
    // 5 s source, slice starts at original 4 s going backwards for 2 s.
    const window = playbackWindow(
      {
        clipId: "rev",
        path: "a.wav",
        startInExport: 0.25,
        sourceOffset: 4,
        duration: 2,
        gain: 1,
        speed: 1,
        reverse: true,
      },
      5,
    );
    expect(window).toMatchObject({
      startInExport: 0.25,
      sourceOffset: 4,
      duration: 2,
      playbackRate: 1,
      reverse: true,
      // reversed buffer index of original 4 s in a 5 s file is 1 s.
      bufferOffset: 1,
      bufferDuration: 2,
    });

    // Speed 2 consumes 2 s of reversed buffer per 1 s of timeline.
    const fast = playbackWindow(
      {
        clipId: "rev",
        path: "a.wav",
        startInExport: 0,
        sourceOffset: 4,
        duration: 1,
        gain: 1,
        speed: 2,
        reverse: true,
      },
      5,
    );
    expect(fast).toMatchObject({
      duration: 1,
      playbackRate: 2,
      bufferOffset: 1,
      bufferDuration: 2,
    });

    // Reverse slice starts beyond the source end: leading silence trimmed.
    const beyond = playbackWindow(
      {
        clipId: "rev",
        path: "a.wav",
        startInExport: 0,
        sourceOffset: 5,
        duration: 2,
        gain: 1,
        speed: 2,
        reverse: true,
      },
      3,
    );
    expect(beyond).toMatchObject({
      startInExport: 1,
      duration: 1,
      bufferOffset: 0,
      bufferDuration: 2,
    });
    expect(
      playbackWindow(
        {
          clipId: "rev",
          path: "a.wav",
          startInExport: 0,
          sourceOffset: 10,
          duration: 2,
          gain: 1,
          speed: 1,
          reverse: true,
        },
        3,
      ),
    ).toBeNull();
    // Reverse needs a finite decoded duration.
    expect(
      playbackWindow(
        {
          clipId: "rev",
          path: "a.wav",
          startInExport: 0,
          sourceOffset: 2,
          duration: 1,
          gain: 1,
          speed: 1,
          reverse: true,
        },
        undefined,
      ),
    ).toBeNull();
  });

  it("reverses decoded channel samples", () => {
    const source = fakeBuffer(3, 48000, 2, [
      [1, 2, 3],
      [-1, -2, -3],
    ]);
    const reversed = createReversedBuffer<AudioBufferLike>(
      (channels, length, sampleRate) => {
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        return {
          sampleRate,
          numberOfChannels: channels,
          length,
          getChannelData: (channel: number) => data[channel],
        };
      },
      source,
    );
    expect(Array.from(reversed.getChannelData(0))).toEqual([3, 2, 1]);
    expect(Array.from(reversed.getChannelData(1))).toEqual([-3, -2, -1]);
    expect(reversed.numberOfChannels).toBe(2);
    expect(reversed.sampleRate).toBe(48000);
  });
});
