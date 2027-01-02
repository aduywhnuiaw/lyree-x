import {
  ALL_FORMATS,
  Input,
  UrlSource,
  VideoSampleSink,
  type VideoSample,
} from "mediabunny";
import type { Clip } from "../timeline/types";
import { DomMediaFrameProvider, type MediaFrameProvider } from "./compositor";
import {
  disposeLiveSamples,
  retainLiveSample,
  type LiveFrameSample,
} from "./frameCache";

type OpenVideo = {
  input: Input;
  sink: VideoSampleSink;
};

export type MediabunnyFrameProviderOptions = {
  resolveUrl: (path: string) => string;
};

/**
 * Frame-accurate video provider for the WebCodecs export path. Demuxes and
 * decodes source video with mediabunny + WebCodecs `VideoDecoder`, so frames
 * are sampled at exact source timestamps (`<= timestamp` semantics) instead of
 * relying on `<video>` seek rounding (which can drift by a couple of frames).
 * Falls back to `DomMediaFrameProvider` for images and for any file mediabunny
 * cannot open or decode.
 */
export class MediabunnyFrameProvider implements MediaFrameProvider {
  private readonly resolveUrl: (path: string) => string;
  private readonly dom: DomMediaFrameProvider;
  private readonly videos = new Map<string, Promise<OpenVideo | null>>();
  private readonly failed = new Set<string>();
  private readonly lastSamples = new Map<
    string,
    LiveFrameSample<VideoSample>[]
  >();
  private disposed = false;

  constructor(options: MediabunnyFrameProviderOptions) {
    this.resolveUrl = options.resolveUrl;
    this.dom = new DomMediaFrameProvider({ resolveUrl: options.resolveUrl });
  }

  private openVideo(path: string): Promise<OpenVideo | null> {
    const existing = this.videos.get(path);
    if (existing) {
      return existing;
    }
    const promise = (async (): Promise<OpenVideo | null> => {
      try {
        const input = new Input({
          formats: ALL_FORMATS,
          source: new UrlSource(this.resolveUrl(path)),
        });
        const track = await input.getPrimaryVideoTrack();
        if (!track) {
          input.dispose();
          return null;
        }
        if (!(await track.canDecode())) {
          input.dispose();
          return null;
        }
        return { input, sink: new VideoSampleSink(track) };
      } catch (error) {
        console.warn("mediabunny: не удалось открыть видео, используется <video>:", error);
        return null;
      }
    })();
    this.videos.set(path, promise);
    return promise;
  }

  async getFrame(
    clip: Clip,
    path: string,
    sourceTime: number,
    signal?: AbortSignal,
  ): Promise<CanvasImageSource | null> {
    if (this.disposed) {
      throw new Error("Провайдер кадров уже освобождён.");
    }
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (clip.kind === "image" || this.failed.has(path)) {
      return this.dom.getFrame(clip, path, sourceTime, signal);
    }
    const video = await this.openVideo(path);
    if (!video) {
      this.failed.add(path);
      return this.dom.getFrame(clip, path, sourceTime, signal);
    }
    try {
      const sample = await video.sink.getSample(Math.max(0, sourceTime));
      if (signal?.aborted) {
        sample?.close();
        throw new DOMException("Aborted", "AbortError");
      }
      if (!sample) {
        return this.dom.getFrame(clip, path, sourceTime, signal);
      }
      // Keep the last two decoded samples per path: a same-source transition
      // loads both sides before drawing, so closing the previous sample here
      // would invalidate the "from" frame mid-transition.
      const source = sample.toCanvasImageSource();
      retainLiveSample(this.lastSamples, path, { sample, source });
      return source;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }
      console.warn("mediabunny: ошибка декодирования, переход на <video>:", error);
      this.failed.add(path);
      return this.dom.getFrame(clip, path, sourceTime, signal);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    disposeLiveSamples(this.lastSamples);
    for (const promise of this.videos.values()) {
      void promise
        .then((open) => open?.input.dispose())
        .catch(() => undefined);
    }
    this.videos.clear();
    this.dom.dispose();
  }
}
