import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  ChevronDown,
  Clock3,
  Copy,
  Download,
  FolderOpen,
  Magnet,
  Maximize2,
  Minus,
  MousePointer2,
  Music2,
  Pause,
  Play,
  Redo2,
  Scissors,
  Settings,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { GeneratePanel } from "./features/generate/GeneratePanel";
import { MediaPanel } from "./features/media/MediaPanel";
import { SpikePanel } from "./features/spike/SpikePanel";
import { TimingsDialog } from "./features/timings/TimingsDialog";
import { isTauri } from "./lib/tauri";

const menuItems = [
  "FILE",
  "EDIT",
  "ADD",
  "PATTERNS",
  "VIEW",
  "OPTIONS",
  "TOOLS",
  "HELP",
] as const;

type ProjectSummary = {
  name: string;
  path: string;
  modified: number;
};

function projectNameFromPath(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "Untitled project";
  return name.replace(/\.lyrx$/i, "");
}

const navItems = [
  { id: "generate", label: "Generate", icon: Wand2 },
  { id: "media", label: "Media", icon: FolderOpen },
  { id: "lyrics", label: "Lyrics", icon: Music2 },
  { id: "text", label: "Text", icon: Type },
  { id: "effects", label: "Effects", icon: Sparkles },
  { id: "presets", label: "Presets", icon: SlidersHorizontal },
  { id: "settings", label: "Settings", icon: Settings },
] as const;

const videoBlocks = [
  { left: 0, width: 13, label: "01" },
  { left: 13, width: 7, label: "02" },
  { left: 20, width: 15, label: "03" },
  { left: 35, width: 8, label: "04" },
  { left: 43, width: 18, label: "05" },
  { left: 61, width: 10, label: "06" },
  { left: 71, width: 14, label: "07" },
  { left: 85, width: 15, label: "08" },
];

const rulerMarks = ["0:00", "0:05", "0:10", "0:15", "0:20", "0:25", "0:30", "0:35"];

const autoSpike =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("spike") === "auto";

function FadingName({ text, className }: { text: string; className: string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [faded, setFaded] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    let cancelled = false;
    const measure = () => {
      if (!cancelled) {
        setFaded(element.scrollWidth > element.clientWidth + 1);
      }
    };
    measure();
    void document.fonts?.ready.then(measure);
    return () => {
      cancelled = true;
    };
  }, [text]);

  return (
    <span
      ref={ref}
      className={`${className}${faded ? " is-faded" : ""}`}
      title={text}
    >
      {text}
    </span>
  );
}

export default function App() {
  const [activeNav, setActiveNav] = useState("generate");
  const [spikeOpen, setSpikeOpen] = useState(autoSpike);
  const [timingsOpen, setTimingsOpen] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsDir, setProjectsDir] = useState("");
  const [projectName, setProjectName] = useState("Untitled project");
  const [currentProjectPath, setCurrentProjectPath] = useState<string | null>(null);
  const fileMenuRef = useRef<HTMLDivElement | null>(null);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);

  async function refreshProjects() {
    if (!isTauri()) {
      return;
    }
    try {
      const list = await invoke<ProjectSummary[]>("list_projects");
      setProjects(list);
      const directory = await invoke<string>("projects_directory");
      setProjectsDir(directory);
    } catch {
      // Project discovery is non-critical; the app still works with autosave.
    }
  }

  async function openProjectPath(path: string) {
    try {
      const state = await invoke<{ media?: unknown[] }>("load_project_from", { path });
      await invoke("save_project_state", { state });
      window.dispatchEvent(new CustomEvent("lyree:project-loaded", { detail: state }));
      setProjectName(projectNameFromPath(path));
      setCurrentProjectPath(path);
      setFileMenuOpen(false);
      setProjectMenuOpen(false);
      await refreshProjects();
    } catch (error) {
      console.error(error);
    }
  }

  async function openProjectDialog() {
    const source = await openDialog({
      title: "Открыть проект",
      multiple: false,
      filters: [{ name: "Lyree X project", extensions: ["lyrx"] }],
    });
    if (source) {
      await openProjectPath(Array.isArray(source) ? source[0] : source);
    }
  }

  async function saveProjectAs() {
    const safeName = projectName.replace(/[\\/:*?"<>|]/g, "-");
    const target = await saveDialog({
      title: "Сохранить проект",
      defaultPath: projectsDir ? `${projectsDir}\\${safeName}.lyrx` : `${safeName}.lyrx`,
      filters: [{ name: "Lyree X project", extensions: ["lyrx"] }],
    });
    if (!target) {
      return;
    }
    try {
      const state = await invoke("load_project_state");
      await invoke("save_project_to", { path: target, state });
      setProjectName(projectNameFromPath(target));
      setCurrentProjectPath(target);
      setFileMenuOpen(false);
      setProjectMenuOpen(false);
      await refreshProjects();
    } catch (error) {
      console.error(error);
    }
  }

  async function newProject() {
    try {
      if (currentProjectPath) {
        const current = await invoke("load_project_state");
        await invoke("save_project_to", { path: currentProjectPath, state: current });
      }
      const empty = { version: 1, media: [] };
      await invoke("save_project_state", { state: empty });
      window.dispatchEvent(new CustomEvent("lyree:project-loaded", { detail: empty }));
      setProjectName("Untitled project");
      setCurrentProjectPath(null);
      setFileMenuOpen(false);
      setProjectMenuOpen(false);
      await refreshProjects();
    } catch (error) {
      console.error(error);
    }
  }

  async function saveProject() {
    if (!currentProjectPath) {
      await saveProjectAs();
      return;
    }
    try {
      const state = await invoke("load_project_state");
      await invoke("save_project_to", { path: currentProjectPath, state });
      setFileMenuOpen(false);
      setProjectMenuOpen(false);
      await refreshProjects();
    } catch (error) {
      console.error(error);
    }
  }

  function toggleFileMenu() {
    setFileMenuOpen((current) => !current);
    setProjectMenuOpen(false);
    void refreshProjects();
  }

  function toggleProjectMenu() {
    setProjectMenuOpen((current) => !current);
    setFileMenuOpen(false);
    void refreshProjects();
  }

  useEffect(() => {
    if (!fileMenuOpen && !projectMenuOpen) {
      return;
    }
    const handlePointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!fileMenuRef.current?.contains(target)) {
        setFileMenuOpen(false);
      }
      if (!projectMenuRef.current?.contains(target)) {
        setProjectMenuOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFileMenuOpen(false);
        setProjectMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handlePointer);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handlePointer);
      window.removeEventListener("keydown", handleKey);
    };
  }, [fileMenuOpen, projectMenuOpen]);

  useEffect(() => {
    void refreshProjects();
    // Discovery runs once on startup; the FILE menu refreshes it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const showMedia = () => setActiveNav("media");
    window.addEventListener("lyree:show-media", showMedia);
    return () => window.removeEventListener("lyree:show-media", showMedia);
  }, []);

  async function windowAction(action: "minimize" | "maximize" | "close") {
    if (!isTauri()) {
      return;
    }
    const appWindow = getCurrentWindow();
    if (action === "minimize") {
      await appWindow.minimize();
    } else if (action === "maximize") {
      await appWindow.toggleMaximize();
    } else {
      await appWindow.close();
    }
  }

  function renderProjectItems() {
    if (projects.length === 0) {
      return <div className="file-menu-empty">No projects yet</div>;
    }
    return projects.map((project) => (
      <button
        key={project.path}
        className={`file-menu-item file-menu-project ${
          project.path === currentProjectPath ? "current" : ""
        }`}
        type="button"
        onClick={() => void openProjectPath(project.path)}
      >
        <FadingName className="file-menu-project-name" text={project.name} />
        <span className="mono file-menu-date">
          {project.modified
            ? new Date(project.modified * 1000).toLocaleDateString("ru-RU")
            : ""}
        </span>
      </button>
    ));
  }

  function renderProjectNames() {
    if (projects.length === 0) {
      return <div className="file-menu-empty">No projects yet</div>;
    }
    return projects.map((project) => (
      <button
        key={project.path}
        className={`file-menu-item file-menu-project ${
          project.path === currentProjectPath ? "current" : ""
        }`}
        type="button"
        title={project.name}
        onClick={() => void openProjectPath(project.path)}
      >
        <FadingName className="file-menu-project-name" text={project.name} />
      </button>
    ));
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="titlebar-drag" data-tauri-drag-region />

        <nav className="app-menu" aria-label="Главное меню">
          <div className="app-menu-wrap" ref={fileMenuRef}>
            <button
              type="button"
              className={`app-menu-item ${fileMenuOpen ? "active" : ""}`}
              onClick={toggleFileMenu}
              aria-expanded={fileMenuOpen}
              aria-haspopup="dialog"
            >
              <span className="app-menu-label">FILE</span>
            </button>

            {fileMenuOpen && (
              <div className="file-menu">
                <button className="file-menu-item" type="button" onClick={() => void newProject()}>
                  New project
                </button>
                <button className="file-menu-item" type="button" onClick={() => void openProjectDialog()}>
                  Open project…
                </button>
                <button className="file-menu-item" type="button" onClick={() => void saveProject()}>
                  Save
                </button>
                <button className="file-menu-item" type="button" onClick={() => void saveProjectAs()}>
                  Save as…
                </button>
                <div className="file-menu-sep" />
                <div className="file-menu-caption">Projects</div>
                {renderProjectItems()}
              </div>
            )}
          </div>

          {menuItems
            .filter((item) => item !== "FILE")
            .map((item) => (
              <button
                key={item}
                type="button"
                className="app-menu-item"
                title={`${item} — placeholder`}
              >
                <span className="app-menu-label">{item}</span>
              </button>
            ))}
        </nav>

        <div className="project-chip-wrap" ref={projectMenuRef}>
          <button
            className={`project-chip ${projectMenuOpen ? "active" : ""}`}
            type="button"
            onClick={toggleProjectMenu}
            aria-expanded={projectMenuOpen}
            aria-haspopup="dialog"
          >
            <FadingName className="project-name" text={projectName} />
            <span className="badge">Draft</span>
            <ChevronDown size={14} />
          </button>

          {projectMenuOpen && (
            <div className="file-menu project-menu">{renderProjectNames()}</div>
          )}
        </div>

        <div className="top-actions">
          <button className="ghost compact" type="button">
            16:9 <ChevronDown size={13} />
          </button>
          <button className="primary compact" type="button">
            <Download size={15} /> Export
          </button>
        </div>

        <div className="window-controls">
          <button
            className="window-control"
            type="button"
            aria-label="Свернуть"
            onClick={() => void windowAction("minimize")}
          >
            <Minus size={14} />
          </button>
          <button
            className="window-control"
            type="button"
            aria-label="Развернуть"
            onClick={() => void windowAction("maximize")}
          >
            <Square size={12} />
          </button>
          <button
            className="window-control close"
            type="button"
            aria-label="Закрыть"
            onClick={() => void windowAction("close")}
          >
            <X size={14} />
          </button>
        </div>
      </header>

      <div className="workspace">
        <nav className="rail" aria-label="Разделы">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`rail-item ${activeNav === item.id ? "active" : ""}`}
              onClick={() => setActiveNav(item.id)}
              title={item.label}
            >
              <item.icon size={19} strokeWidth={1.5} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <aside className="context-panel">
          <div className={`context-view ${activeNav === "media" ? "" : "is-hidden"}`}>
            <MediaPanel />
          </div>
          <div className={`context-view ${activeNav === "media" ? "is-hidden" : ""}`}>
            <GeneratePanel />
          </div>
        </aside>

        <main className="center-stage">
          <section className="preview-card">
            <div className="preview-stage">
              <div className="preview-frame">
                <div className="preview-glow" />
              <div className="preview-hud">
                <span className="mono">PREVIEW · 16:9</span>
                <span className="mono">128 BPM</span>
              </div>
              <div className="lyric-composition">
                <span className="lyric-white">Я ТАК</span>
                <span className="lyric-accent">ХОЧУ</span>
              </div>
              <div className="safe-zone" />
                <div className="preview-footer">
                  <span className="mono">00:12.480 / 00:36.000</span>
                  <span className="mono muted">Bar 7 · Chorus</span>
                </div>
              </div>
            </div>

            <div className="transport">
              <div className="transport-left">
                <button className="icon-button" type="button" aria-label="В начало">
                  <SkipBack size={17} />
                </button>
                <button
                  className="play-button"
                  type="button"
                  aria-label={isPlaying ? "Пауза" : "Играть"}
                  onClick={() => setIsPlaying((value) => !value)}
                >
                  {isPlaying ? <Pause size={18} /> : <Play size={18} />}
                </button>
                <button className="icon-button" type="button" aria-label="В конец">
                  <SkipForward size={17} />
                </button>
                <span className="mono timecode">00:12.480</span>
              </div>
              <div className="transport-scrub">
                <div className="scrub-track">
                  <span className="scrub-fill" />
                  <span className="scrub-thumb" />
                </div>
                <span className="mono muted">00:36.000</span>
              </div>
              <div className="transport-right">
                <button className="icon-button" type="button" aria-label="Звук">
                  <Volume2 size={17} />
                </button>
                <button className="icon-button" type="button" aria-label="На весь экран">
                  <Maximize2 size={17} />
                </button>
              </div>
            </div>
          </section>

        </main>

        <aside className="inspector">
          <div className="inspector-tabs">
            <button type="button" className="active">
              Text
            </button>
            <button type="button">Effects</button>
            <button type="button">Settings</button>
          </div>

          <div className="inspector-body">
            <label className="field">
              <span className="field-label">Text</span>
              <textarea defaultValue="Я так хочу" rows={2} />
            </label>

            <div className="field-grid">
              <label className="field">
                <span className="field-label">Font</span>
                <select defaultValue="Unbounded">
                  <option>Unbounded</option>
                  <option>Oswald</option>
                  <option>Caveat</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">Weight</span>
                <select defaultValue="Bold">
                  <option>Bold</option>
                  <option>Black</option>
                  <option>Medium</option>
                </select>
              </label>
            </div>

            <div className="field-row compact-row">
              <span className="field-label">Color</span>
              <span className="color-swatch content-swatch" />
            </div>

            <label className="field">
              <span className="field-row">
                <span className="field-label">Size</span>
                <span className="mono muted">120%</span>
              </span>
              <input type="range" min={70} max={160} defaultValue={120} />
            </label>

            <label className="field">
              <span className="field-row">
                <span className="field-label">Position X</span>
                <span className="mono muted">50%</span>
              </span>
              <input type="range" min={0} max={100} defaultValue={50} />
            </label>

            <label className="field">
              <span className="field-row">
                <span className="field-label">Position Y</span>
                <span className="mono muted">62%</span>
              </span>
              <input type="range" min={0} max={100} defaultValue={62} />
            </label>

            <label className="field">
              <span className="field-label">Animation</span>
              <select defaultValue="Fade in">
                <option>Fade in</option>
                <option>Karaoke fill</option>
                <option>Pop</option>
                <option>Typewriter</option>
              </select>
            </label>

            <div className="inspector-divider" />

            <div className="word-style">
              <div>
                <span className="field-label">Word override</span>
                <strong>«хочу»</strong>
              </div>
              <span className="color-swatch content-swatch" />
            </div>

            <button className="ghost wide" type="button">
              Apply to all lines
            </button>
          </div>
        </aside>
      </div>

      <section className="timeline">
        <div className="timeline-toolbar">
          <div className="tool-group">
            <button className="icon-button" type="button" aria-label="Отменить">
              <Undo2 size={16} />
            </button>
            <button className="icon-button" type="button" aria-label="Повторить">
              <Redo2 size={16} />
            </button>
            <span className="tool-divider" />
            <button className="icon-button active" type="button" aria-label="Выделение">
              <MousePointer2 size={16} />
            </button>
            <button className="icon-button" type="button" aria-label="Ножницы">
              <Scissors size={16} />
            </button>
            <button className="icon-button" type="button" aria-label="Копировать">
              <Copy size={16} />
            </button>
            <button className="icon-button" type="button" aria-label="Удалить">
              <Trash2 size={16} />
            </button>
          </div>

          <div className="tool-group">
            <button className="tool-pill active" type="button">
              <Magnet size={14} /> Snap 1/4
            </button>
            <span className="tool-pill muted">Bar · Beat · Frame</span>
          </div>

          <div className="tool-group bpm-group">
            <button className="tool-pill bpm-pill" type="button" aria-label="Выбор BPM">
              <Activity size={14} />
              <span className="mono">128 BPM</span>
              <ChevronDown size={12} />
            </button>
            <button
              className="tool-pill timings-trigger"
              type="button"
              onClick={() => setTimingsOpen(true)}
            >
              <Clock3 size={14} /> Timings
            </button>
          </div>

          <div className="timeline-status">
            <span className="mono">4/4</span>
            <span className="mono muted">30 fps</span>
          </div>
        </div>

        <div className="timeline-body">
          <div className="track-labels">
            <div className="track-label ruler-spacer" />
            <div className="track-label">
              <span className="track-color track-color-text" />
              <span className="track-name">Text</span>
              <span className="track-controls">
                <button type="button" className="track-btn active" aria-label="Mute Text">M</button>
                <button type="button" className="track-btn" aria-label="Solo Text">S</button>
                <button type="button" className="track-btn" aria-label="Lock Text">L</button>
              </span>
            </div>
            <div className="track-label">
              <span className="track-color track-color-video" />
              <span className="track-name">Video</span>
              <span className="track-controls">
                <button type="button" className="track-btn" aria-label="Mute Video">M</button>
                <button type="button" className="track-btn" aria-label="Solo Video">S</button>
                <button type="button" className="track-btn" aria-label="Lock Video">L</button>
              </span>
            </div>
            <div className="track-label">
              <span className="track-color track-color-audio" />
              <span className="track-name">Audio</span>
              <span className="track-controls">
                <button type="button" className="track-btn" aria-label="Mute Audio">M</button>
                <button type="button" className="track-btn" aria-label="Solo Audio">S</button>
                <button type="button" className="track-btn" aria-label="Lock Audio">L</button>
              </span>
            </div>
          </div>

          <div className="track-area">
            <div className="ruler">
              {rulerMarks.map((mark) => (
                <span key={mark} className="mono">
                  {mark}
                </span>
              ))}
            </div>

            <div className="lane text-lane">
              <div className="clip text-clip clip-one">
                <span>Я ТАК ХОЧУ</span>
              </div>
              <div className="clip text-clip clip-two">
                <span>БЕГАТЬ</span>
              </div>
            </div>

            <div className="lane video-lane">
              {videoBlocks.map((block) => (
                <div
                  key={block.label}
                  className="clip video-clip"
                  style={{ left: `${block.left}%`, width: `${block.width}%` }}
                >
                  <span className="mono">{block.label}</span>
                </div>
              ))}
            </div>

            <div className="lane audio-lane">
              <div className="waveform" aria-hidden="true">
                {Array.from({ length: 140 }).map((_, index) => {
                  const height = 12 + Math.abs(Math.sin(index * 0.43) * 30);
                  return <i key={index} style={{ height: `${height}px` }} />;
                })}
              </div>
              <span className="audio-label mono">track_01.wav</span>
            </div>

            <div className="beat-lines" aria-hidden="true" />
            <div className="playhead" aria-hidden="true">
              <span />
            </div>
          </div>
        </div>
      </section>

      <TimingsDialog open={timingsOpen} onOpenChange={setTimingsOpen} />

      {spikeOpen && <SpikePanel onClose={() => setSpikeOpen(false)} autoRun={autoSpike} />}
    </div>
  );
}
