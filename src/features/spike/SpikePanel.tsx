import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { invokeIfTauri, isTauri } from "../../lib/tauri";

type LogEntry = {
  id: number;
  time: string;
  message: string;
  kind: "info" | "ok" | "error";
};

type Props = {
  onClose: () => void;
  autoRun?: boolean;
};

const codecCases = [
  { label: "H.264 baseline L3.1 · 720p", codec: "avc1.42001f", width: 1280, height: 720 },
  { label: "H.264 baseline L3.1 · 1080p", codec: "avc1.42001f", width: 1920, height: 1080 },
  { label: "H.264 main L4.2 · 1080p", codec: "avc1.4d002a", width: 1920, height: 1080 },
  { label: "H.264 high L5.1 · 4K", codec: "avc1.640033", width: 3840, height: 2160 },
  { label: "VP9 · 1080p", codec: "vp09.00.10.08", width: 1920, height: 1080 },
];

const encodeCases = [
  { label: "H.264 main", codec: "avc1.4d002a" },
  { label: "VP9", codec: "vp09.00.10.08" },
];

export function SpikePanel({ onClose, autoRun = false }: Props) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [clipSrc, setClipSrc] = useState<string | null>(null);
  const [fps, setFps] = useState<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const logId = useRef(0);
  const autoRunStarted = useRef(false);

  function addLog(message: string, kind: LogEntry["kind"] = "info") {
    const entry: LogEntry = {
      id: (logId.current += 1),
      time: new Date().toLocaleTimeString("ru-RU", { hour12: false }),
      message,
      kind,
    };
    setLogs((current) => [...current, entry]);
  }

  async function runWebCodecsCheck() {
    addLog("Проверяю WebCodecs и кодеки…");
    const Encoder = (window as unknown as { VideoEncoder?: unknown }).VideoEncoder;
    if (!Encoder) {
      addLog("VideoEncoder отсутствует в этом WebView.", "error");
      return;
    }

    for (const item of codecCases) {
      try {
        const result = await (
          Encoder as {
            isConfigSupported: (config: Record<string, unknown>) => Promise<{
              supported?: boolean;
            }>;
          }
        ).isConfigSupported({
          codec: item.codec,
          width: item.width,
          height: item.height,
          bitrate: 8_000_000,
          framerate: 30,
        });
        addLog(`${item.label}: ${result.supported ? "supported" : "not supported"}`, result.supported ? "ok" : "error");
      } catch (error) {
        addLog(`${item.label}: ${String(error)}`, "error");
      }
    }
  }

  async function runEncodeTest() {
    setBusy(true);
    const Encoder = (window as unknown as { VideoEncoder?: unknown }).VideoEncoder;
    const Frame = (window as unknown as { VideoFrame?: unknown }).VideoFrame;
    if (!Encoder || !Frame) {
      addLog("WebCodecs VideoEncoder/VideoFrame недоступны.", "error");
      setBusy(false);
      return;
    }

    const canvas = new OffscreenCanvas(1920, 1080);
    const context = canvas.getContext("2d");
    if (!context) {
      addLog("Не удалось создать OffscreenCanvas 2D.", "error");
      setBusy(false);
      return;
    }

    for (const item of encodeCases) {
      let chunks = 0;
      let bytes = 0;
      let encoder: {
        configure: (config: Record<string, unknown>) => void;
        encode: (frame: unknown) => void;
        flush: () => Promise<void>;
        close: () => void;
      } | null = null;

      try {
        const Support = Encoder as {
          isConfigSupported: (config: Record<string, unknown>) => Promise<{
            supported?: boolean;
          }>;
        };
        const support = await Support.isConfigSupported({
          codec: item.codec,
          width: 1920,
          height: 1080,
          bitrate: 8_000_000,
          framerate: 30,
          hardwareAcceleration: "prefer-hardware",
        });
        if (!support.supported) {
          addLog(`${item.label}: конфиг не поддержан, пропускаю.`, "error");
          continue;
        }

        const EncoderCtor = Encoder as new (init: {
          output: (chunk: { byteLength: number }) => void;
          error: (error: unknown) => void;
        }) => {
          configure: (config: Record<string, unknown>) => void;
          encode: (frame: unknown) => void;
          flush: () => Promise<void>;
          close: () => void;
        };

        encoder = new EncoderCtor({
          output: (chunk) => {
            chunks += 1;
            bytes += chunk.byteLength;
          },
          error: (error) => addLog(`${item.label}: ${String(error)}`, "error"),
        });

        encoder.configure({
          codec: item.codec,
          width: 1920,
          height: 1080,
          bitrate: 8_000_000,
          framerate: 30,
          hardwareAcceleration: "prefer-hardware",
          latencyMode: "quality",
        });

        const FrameCtor = Frame as new (
          source: CanvasImageSource,
          init: { timestamp: number; duration: number },
        ) => { close: () => void };

        for (let frameIndex = 0; frameIndex < 30; frameIndex += 1) {
          const hue = (frameIndex * 7) % 360;
          context.fillStyle = `hsl(${hue} 70% 12%)`;
          context.fillRect(0, 0, 1920, 1080);
          context.fillStyle = "#c6ff3d";
          context.fillRect(80 + frameIndex * 6, 300, 520, 180);
          context.fillStyle = "#ececee";
          context.font = "700 96px sans-serif";
          context.fillText("LYREE X", 80, 640);
          context.font = "500 42px monospace";
          context.fillText(`encode spike · frame ${frameIndex}`, 80, 720);

          const frame = new FrameCtor(canvas, {
            timestamp: frameIndex * 33_333,
            duration: 33_333,
          });
          encoder.encode(frame);
          frame.close();
        }

        await encoder.flush();
        encoder.close();
        addLog(`${item.label}: 30 кадров, ${chunks} chunks, ${(bytes / 1024).toFixed(1)} KB`, "ok");
      } catch (error) {
        addLog(`${item.label}: ${String(error)}`, "error");
        encoder?.close();
      }
    }

    setBusy(false);
  }

  async function runFfmpegVersion() {
    try {
      const version = await invokeIfTauri<string>("ffmpeg_version");
      addLog(`FFmpeg: ${version}`, "ok");
    } catch (error) {
      addLog(String(error), "error");
    }
  }

  async function generateClip() {
    setBusy(true);
    try {
      const path = await invokeIfTauri<string>("generate_test_clip");
      const src = convertFileSrc(path);
      const displayPath = path.replace(/^[A-Za-z]:\\Users\\[^\\]+/, "~");
      setClipSrc(src);
      addLog(`Тестовый клип: ${displayPath}`, "ok");
    } catch (error) {
      addLog(String(error), "error");
    } finally {
      setBusy(false);
    }
  }

  function runCanvasFps() {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const context = canvas.getContext("2d");
    if (!context) {
      addLog("Canvas 2D недоступен.", "error");
      return;
    }

    const start = performance.now();
    let frames = 0;

    const draw = (now: number) => {
      const time = (now - start) / 1000;
      context.fillStyle = "#0a0b0d";
      context.fillRect(0, 0, canvas.width, canvas.height);

      context.fillStyle = "#121316";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = `hsl(${(time * 24) % 360} 40% 16%)`;
      context.fillRect(0, canvas.height * 0.55, canvas.width, canvas.height * 0.45);

      context.fillStyle = "rgba(198, 255, 61, 0.18)";
      for (let i = 0; i < 7; i += 1) {
        const x = ((time * 80 + i * 150) % (canvas.width + 150)) - 150;
        context.fillRect(x, 0, 40, canvas.height);
      }

      context.fillStyle = "#c6ff3d";
      context.fillRect(40, 34, 4, canvas.height - 68);

      context.fillStyle = "#ececee";
      context.font = "700 56px sans-serif";
      context.fillText("Я ТАК ХОЧУ", 64, canvas.height * 0.55);
      context.fillStyle = "#a855f7";
      context.fillText("BEAT SYNC", 64, canvas.height * 0.55 + 66);

      frames += 1;
      if (now - start < 2000) {
        requestAnimationFrame(draw);
      } else {
        const measured = (frames / ((now - start) / 1000));
        setFps(measured);
        addLog(`Canvas 3 слоя: ${measured.toFixed(1)} fps за 2 с.`, measured > 50 ? "ok" : "error");
      }
    };

    requestAnimationFrame(draw);
  }

  useEffect(() => {
    if (!autoRun || autoRunStarted.current) {
      return;
    }
    autoRunStarted.current = true;

    const run = async () => {
      addLog("Auto-spike: старт.", "info");
      await runWebCodecsCheck();
      await runEncodeTest();
      await runFfmpegVersion();
      await generateClip();
      runCanvasFps();
      window.setTimeout(() => runDecodeTest(), 1500);
      window.setTimeout(() => {
        addLog("Auto-spike: готово.", "ok");
        document.body.dataset.spikeDone = "true";
        document.title = "SPIKE_DONE";
      }, 9000);
    };

    void run();
    // The auto-run intentionally executes once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun]);

  function runDecodeTest() {
    const video = videoRef.current;
    if (!video) {
      addLog("Сначала сгенерируй тестовый клип.", "error");
      return;
    }

    const callback = (video as unknown as {
      requestVideoFrameCallback?: (callback: () => void) => number;
    }).requestVideoFrameCallback;

    if (!callback) {
      addLog("requestVideoFrameCallback недоступен.", "error");
      return;
    }

    video.currentTime = 0;
    void video.play();
    let frames = 0;
    const start = performance.now();

    const tick = () => {
      frames += 1;
      if (performance.now() - start < 2000 && !video.ended) {
        callback.call(video, tick);
      } else {
        const measured = frames / ((performance.now() - start) / 1000);
        addLog(`Видео-превью: ${frames} кадров, ${measured.toFixed(1)} fps.`, "ok");
      }
    };

    callback.call(video, tick);
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className="spike-panel" onMouseDown={(event) => event.stopPropagation()}>
        <header className="spike-head">
          <div>
            <p className="eyebrow">Stage 0 · foundation</p>
            <h2>Spike-панель</h2>
            <p className="spike-subtitle">
              Проверка WebCodecs, FFmpeg, композитора и доставки на этой машине.
            </p>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </header>

        <div className="spike-actions">
          <button className="ghost" type="button" onClick={runWebCodecsCheck} disabled={busy}>
            WebCodecs support
          </button>
          <button className="ghost" type="button" onClick={runEncodeTest} disabled={busy}>
            Encode 1 s · 1080p
          </button>
          <button className="ghost" type="button" onClick={runFfmpegVersion} disabled={busy}>
            FFmpeg version
          </button>
          <button className="ghost" type="button" onClick={generateClip} disabled={busy}>
            Generate 5 s clip
          </button>
          <button className="ghost" type="button" onClick={runCanvasFps} disabled={busy}>
            Canvas 3-layer FPS
          </button>
          <button className="ghost" type="button" onClick={runDecodeTest} disabled={busy || !clipSrc}>
            Decode / play test
          </button>
        </div>

        <div className="spike-meta">
          <span className={isTauri() ? "ok" : "warn"}>
            {isTauri() ? "Tauri runtime" : "Browser preview — native commands unavailable"}
          </span>
          {fps !== null && <span className="mono">canvas {fps.toFixed(1)} fps</span>}
        </div>

        <div className="spike-grid">
          <div className="spike-log">
            {logs.length === 0 && <p className="muted">Запусти проверки — результаты появятся здесь.</p>}
            {logs.map((entry) => (
              <div key={entry.id} className={`log-line ${entry.kind}`}>
                <span className="mono muted">{entry.time}</span>
                <span>{entry.message}</span>
              </div>
            ))}
          </div>

          <pre className="spike-json" aria-hidden="true">
            {JSON.stringify({ logs, fps })}
          </pre>

          <div className="spike-visuals">
            <canvas ref={canvasRef} width={720} height={405} className="spike-canvas" />
            {clipSrc ? (
              <video ref={videoRef} src={clipSrc} className="spike-video" controls muted playsInline />
            ) : (
              <div className="spike-video placeholder">5-секундный тестовый клип появится здесь</div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
