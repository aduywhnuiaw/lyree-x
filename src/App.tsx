import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Download,
  FolderOpen,
  Maximize2,
  Minus,
  Music2,
  Pause,
  Play,
  Settings,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Type,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { GeneratePanel } from "./features/generate/GeneratePanel";
import { LyricsPanel } from "./features/lyrics/LyricsPanel";
import { MediaPanel } from "./features/media/MediaPanel";
import { SpikePanel } from "./features/spike/SpikePanel";
import { Timeline } from "./features/timeline/Timeline";
import { flushProjectSaves } from "./lib/projectStore";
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
  const [timingsOpen, setTimingsOpen] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsDir, setProjectsDir] = useState("");
  const [projectName, setProjectName] = useState("Untitled project");
  const [currentProjectPath, setCurrentProjectPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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

  async function preserveCurrentWork(): Promise<string | null> {
    await flushProjectSaves();
    const state = await invoke<{
      media?: unknown[];
      timeline?: { clips?: unknown[]; lyrics?: { lines?: unknown[] } } | null;
    } | null>("load_project_state");
    if (!state) {
      return null;
    }
    const hasWork =
      (state.media?.length ?? 0) > 0 ||
      (state.timeline?.clips?.length ?? 0) > 0 ||
      (state.timeline?.lyrics?.lines?.length ?? 0) > 0;
    if (!hasWork) {
      return null;
    }

    if (currentProjectPath) {
      await invoke("save_project_to", { path: currentProjectPath, state });
      return null;
    }

    const directory = await invoke<string>("projects_directory");
    const path = `${directory}\\Recovered project.lyrx`;
    await invoke("save_project_to", { path, state });
    return path;
  }

  async function openProjectPath(path: string) {
    try {
      const recovery = await preserveCurrentWork();
      const state = await invoke<{ media?: unknown[] }>("load_project_from", { path });
      await invoke("save_project_state", { state });
      window.dispatchEvent(new CustomEvent("lyree:project-loaded", { detail: state }));
      setProjectName(projectNameFromPath(path));
      setCurrentProjectPath(path);
      setFileMenuOpen(false);
      setProjectMenuOpen(false);
      await refreshProjects();
      if (recovery) {
        setNotice(`Текущая работа сохранена в «${projectNameFromPath(recovery)}»`);
      }
    } catch (error) {
      setNotice(`Не удалось открыть проект: ${String(error)}`);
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
      await flushProjectSaves();
      const state = (await invoke("load_project_state")) ?? {
        version: 1,
        media: [],
        timeline: null,
        favorites: [],
        banned: [],
        timings: null,
      };
      await invoke("save_project_to", { path: target, state });
      setProjectName(projectNameFromPath(target));
      setCurrentProjectPath(target);
      setFileMenuOpen(false);
      setProjectMenuOpen(false);
      await refreshProjects();
    } catch (error) {
      setNotice(`Не удалось сохранить проект: ${String(error)}`);
    }
  }

  async function newProject() {
    try {
      const recovery = await preserveCurrentWork();
      const empty = {
        version: 1,
        media: [],
        timeline: null,
        favorites: [],
        banned: [],
        timings: null,
      };
      await invoke("save_project_state", { state: empty });
      window.dispatchEvent(new CustomEvent("lyree:project-loaded", { detail: empty }));
      setProjectName("Untitled project");
      setCurrentProjectPath(null);
      setFileMenuOpen(false);
      setProjectMenuOpen(false);
      await refreshProjects();
      if (recovery) {
        setNotice(`Текущая работа сохранена в «${projectNameFromPath(recovery)}»`);
      }
    } catch (error) {
      setNotice(`Не удалось создать проект: ${String(error)}`);
    }
  }

  async function saveProject() {
    if (!currentProjectPath) {
      await saveProjectAs();
      return;
    }
    try {
      await flushProjectSaves();
      const state = (await invoke("load_project_state")) ?? {
        version: 1,
        media: [],
        timeline: null,
        favorites: [],
        banned: [],
        timings: null,
      };
      await invoke("save_project_to", { path: currentProjectPath, state });
      setFileMenuOpen(false);
      setProjectMenuOpen(false);
      await refreshProjects();
    } catch (error) {
      setNotice(`Не удалось сохранить проект: ${String(error)}`);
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

  useEffect(() => {
    const onSaveError = (event: Event) => {
      setNotice(`Ошибка автосохранения: ${(event as CustomEvent<string>).detail}`);
    };
    window.addEventListener("lyree:save-error", onSaveError);
    return () => window.removeEventListener("lyree:save-error", onSaveError);
  }, []);

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable="true"]',
        )
      ) {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable="true"]',
        )
      ) {
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body) {
        active.blur();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") {
        return;
      }
      if (document.querySelector('[data-state="open"][role="dialog"]')) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      event.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!isTauri()) {
      return;
    }
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        event.preventDefault();
        await flushProjectSaves();
        await getCurrentWindow().destroy();
      })
      .then((stop) => {
        unlisten = stop;
      });
    return () => unlisten?.();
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
      await flushProjectSaves();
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

      {notice && (
        <div className="app-notice" role="status" aria-live="polite">
          <span>{notice}</span>
          <button
            className="icon-button"
            type="button"
            aria-label="Закрыть уведомление"
            onClick={() => setNotice(null)}
          >
            <X size={13} />
          </button>
        </div>
      )}

      <div className="workspace">
        <nav className="rail" aria-label="Разделы">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`rail-item ${activeNav === item.id ? "active" : ""}`}
              onClick={() => {
                setActiveNav(item.id);
                if (item.id === "lyrics") {
                  setTimingsOpen(true);
                }
              }}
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

          <LyricsPanel open={timingsOpen} onOpenChange={setTimingsOpen} />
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

      <Timeline onOpenTimings={() => setTimingsOpen(true)} />

      {spikeOpen && <SpikePanel onClose={() => setSpikeOpen(false)} autoRun={autoSpike} />}
    </div>
  );
}
