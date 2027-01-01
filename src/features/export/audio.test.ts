import { describe, expect, it } from "vitest";
import { encodeWavPcm16, playbackWindow, type AudioBufferLike } from "./audio";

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
      },
      4.5,
    );
    expect(window).toEqual({
      startInExport: 0.5,
      sourceOffset: 2,
      duration: 2.5,
      gain: 0.8,
    });
  });

  it("drops empty or out-of-source windows", () => {
    expect(
      playbackWindow(
        { clipId: "a", path: "a.wav", startInExport: 0, sourceOffset: 5, duration: 1, gain: 1 },
        3,
      ),
    ).toBeNull();
    expect(
      playbackWindow(
        { clipId: "a", path: "a.wav", startInExport: 0, sourceOffset: 0, duration: 0, gain: 1 },
        3,
      ),
    ).toBeNull();
  });
});
