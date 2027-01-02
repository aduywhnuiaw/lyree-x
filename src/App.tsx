import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { LyricsPanel } from "./features/lyrics/LyricsPanel";
import { MediaPanel } from "./features/media/MediaPanel";
import { SettingsPanel } from "./features/settings/SettingsPanel";
import {
  EffectsContextPanel,
  LyricsContextPanel,
  PresetsContextPanel,
  TextContextPanel,
} from "./features/shell/ContextPanels";
import { TextPreview } from "./features/text/TextPreview";
import { flushTextStudioSaves, useResolution } from "./features/text/textStore";
import { Timeline } from "./features/timeline/Timeline";
import { UpdateBanner } from "./features/updates/UpdateBanner";
import { isUpdateAvailable } from "./features/updates/updaterState";
import { useUpdater } from "./features/updates/useUpdater";
import {
  getEnabledMenuItems,
  handleMenuNavigation,
} from "./lib/focusNavigation";
import { DialogLoadingFallback, PanelLoadingFallback } from "./lib/lazyFallback";
import { flushProjectSaves } from "./lib/projectStore";
import { isTauri } from "./lib/tauri";

// Heavy, non-critical features are split into async chunks. The shell,
// preview, timeline and lyrics panel stay in the initial bundle.
const LazyExportDialog = lazy(() =>
  import("./features/export/ExportDialog").then((module) => ({
    default: module.ExportDialog,
  })),
);
const LazyGeneratePanel = lazy(() =>
  import("./features/generate/GeneratePanel").then((module) => ({
    default: module.GeneratePanel,
  })),
);
const LazyTextInspector = lazy(() =>
  import("./features/text/TextInspector").then((module) => ({
    default: module.TextInspector,
  })),
);
const LazyUpdateDialog = lazy(() =>
  import("./features/updates/UpdateDialog").then((module) => ({
    default: module.UpdateDialog,
  })),
);
const LazySpikePanel = lazy(() =>
  import("./features/spike/SpikePanel").then((module) => ({
    default: module.SpikePanel,
  })),
);

function prefetchExportDialog() {
  void import("./features/export/ExportDialog");
}

const menuItems = [
  "Файл",
  "Правка",
  "Добавить",
  "Паттерны",
  "Вид",
  "Опции",
  "Инструменты",
  "Справка",
] as const;

type ProjectSummary = {
  name: string;
  path: string;
  modified: number;
};

function projectNameFromPath(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "Без названия";
  return name.replace(/\.lyrx$/i, "");
}

function aspectLabel(width: number, height: number): string {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(width, height) || 1;
  return `${Math.round(width / divisor)}:${Math.round(height / divisor)}`;
}

const navItems = [
  { id: "generate", label: "Генерация", icon: Wand2 },
  { id: "media", label: "Медиа", icon: FolderOpen },
  { id: "lyrics", label: "Тайминги", icon: Music2 },
  { id: "text", label: "Текст", icon: Type },
  { id: "effects", label: "Эффекты", icon: Sparkles },
  { id: "presets", label: "Пресеты", icon: SlidersHorizontal },
  { id: "settings", label: "Настройки", icon: Settings },
] as const;

type NavId = (typeof navItems)[number]["id"];
type InspectorTab = "text" | "effects" | "settings";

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
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(element);
    } else {
      window.addEventListener("resize", measure);
    }
    return () => {
      cancelled = true;
      observer?.disconnect();
      window.removeEventListener("resize", measure);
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
  const [activeNav, setActiveNav] = useState<NavId>("generate");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("text");
  const [spikeOpen, setSpikeOpen] = useState(autoSpike);
  const [timingsOpen, setTimingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportMounted, setExportMounted] = useState(false);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const [updateDialogMounted, setUpdateDialogMounted] = useState(false);
  const updater = useUpdater();
  const [isPlaying, setIsPlaying] = useState(false);
  const resolution = useResolution();
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsDir, setProjectsDir] = useState("");
  const [projectName, setProjectName] = useState("Без названия");
  const [currentProjectPath, setCurrentProjectPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileMenuRef = useRef<HTMLDivElement | null>(null);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const fileMenuElRef = useRef<HTMLDivElement | null>(null);
  const projectMenuElRef = useRef<HTMLDivElement | null>(null);
  const fileMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const projectChipRef = useRef<HTMLButtonElement | null>(null);
  const exportButtonRef = useRef<HTMLButtonElement | null>(null);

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

  async function flushAllSaves(): Promise<void> {
    await flushTextStudioSaves();
    await flushProjectSaves();
  }

  async function preserveCurrentWork(): Promise<string | null> {
    await flushAllSaves();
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
      filters: [{ name: "Проект Lyree X", extensions: ["lyrx"] }],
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
      filters: [{ name: "Проект Lyree X", extensions: ["lyrx"] }],
    });
    if (!target) {
      return;
    }
    try {
      await flushAllSaves();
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
      setProjectName("Без названия");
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
      await flushAllSaves();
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
        const hadFileMenu = fileMenuOpen;
        const hadProjectMenu = projectMenuOpen;
        setFileMenuOpen(false);
        setProjectMenuOpen(false);
        if (hadFileMenu) {
          fileMenuButtonRef.current?.focus();
        } else if (hadProjectMenu) {
          projectChipRef.current?.focus();
        }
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
    const menu = fileMenuOpen ? fileMenuElRef.current : projectMenuElRef.current;
    if (!menu) {
      return;
    }
    getEnabledMenuItems(menu)[0]?.focus?.();
  }, [fileMenuOpen, projectMenuOpen]);

  function handleMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (handleMenuNavigation(event.currentTarget, event.key)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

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
    if (!isTauri()) {
      return;
    }
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        event.preventDefault();
        await flushAllSaves();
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
      await flushAllSaves();
      await appWindow.close();
    }
  }

  function openExportDialog() {
    setExportMounted(true);
    setExportOpen(true);
  }

  function openUpdateDialog() {
    setUpdateDialogMounted(true);
    setUpdateDialogOpen(true);
  }

  function renderProjectItems() {
    if (projects.length === 0) {
      return <div className="file-menu-empty">Проектов пока нет</div>;
    }
    return projects.map((project) => (
      <button
        key={project.path}
        className={`file-menu-item file-menu-project ${
          project.path === currentProjectPath ? "current" : ""
        }`}
        type="button"
        role="menuitem"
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
      return <div className="file-menu-empty">Проектов пока нет</div>;
    }
    return projects.map((project) => (
      <button
        key={project.path}
        className={`file-menu-item file-menu-project ${
          project.path === currentProjectPath ? "current" : ""
        }`}
        type="button"
        role="menuitem"
        title={project.name}
        onClick={() => void openProjectPath(project.path)}
      >
        <FadingName className="file-menu-project-name" text={project.name} />
      </button>
    ));
  }

  return (
    <div className="app-shell">
      <h1 className="sr-only">Lyree X — редактор лирик-видео</h1>
      <header className="topbar">
        <div className="titlebar-drag" data-tauri-drag-region />

        <nav className="app-menu" aria-label="Главное меню">
          <div className="app-menu-wrap" ref={fileMenuRef}>
            <button
              ref={fileMenuButtonRef}
              type="button"
              className={`app-menu-item ${fileMenuOpen ? "active" : ""}`}
              onClick={toggleFileMenu}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" && !fileMenuOpen) {
                  event.preventDefault();
                  toggleFileMenu();
                }
              }}
              aria-expanded={fileMenuOpen}
              aria-haspopup="menu"
            >
              <span className="app-menu-label">Файл</span>
            </button>

            {fileMenuOpen && (
              <div
                ref={fileMenuElRef}
                className="file-menu"
                role="menu"
                aria-label="Меню файла"
                onKeyDown={handleMenuKeyDown}
              >
                <button
                  className="file-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => void newProject()}
                >
                  Новый проект
                </button>
                <button
                  className="file-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => void openProjectDialog()}
                >
                  Открыть проект…
                </button>
                <button
                  className="file-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => void saveProject()}
                >
                  Сохранить
                </button>
                <button
                  className="file-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => void saveProjectAs()}
                >
                  Сохранить как…
                </button>
                <button
                  className="file-menu-item"
                  type="button"
                  role="menuitem"
                  onMouseEnter={prefetchExportDialog}
                  onFocus={prefetchExportDialog}
                  onClick={() => {
                    setFileMenuOpen(false);
                    setProjectMenuOpen(false);
                    openExportDialog();
                  }}
                >
                  Экспорт…
                </button>
                <div className="file-menu-sep" role="separator" />
                <div className="file-menu-caption">Проекты</div>
                {renderProjectItems()}
              </div>
            )}
          </div>

          {menuItems
            .filter((item) => item !== "Файл")
            .map((item) => (
              <button
                key={item}
                type="button"
                className="app-menu-item"
                title={`${item} — скоро`}
                disabled
              >
                <span className="app-menu-label">{item}</span>
              </button>
            ))}
        </nav>

        <div className="project-chip-wrap" ref={projectMenuRef}>
          <button
            ref={projectChipRef}
            className={`project-chip ${projectMenuOpen ? "active" : ""}`}
            type="button"
            onClick={toggleProjectMenu}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" && !projectMenuOpen) {
                event.preventDefault();
                toggleProjectMenu();
              }
            }}
            aria-expanded={projectMenuOpen}
            aria-haspopup="menu"
            aria-label={`Проект: ${projectName}`}
          >
            <FadingName className="project-name" text={projectName} />
            <span className="badge">Черновик</span>
            <ChevronDown size={14} />
          </button>

          {projectMenuOpen && (
            <div
              ref={projectMenuElRef}
              className="file-menu project-menu"
              role="menu"
              aria-label="Список проектов"
              onKeyDown={handleMenuKeyDown}
            >
              {renderProjectNames()}
            </div>
          )}
        </div>

        <div className="top-actions">
          <button
            className="ghost compact"
            type="button"
            disabled
            title="Соотношение сторон — скоро"
            aria-label="Соотношение сторон, 16:9 — скоро"
          >
            16:9 <ChevronDown size={13} />
          </button>
          <button
            ref={exportButtonRef}
            className="primary compact"
            type="button"
            onMouseEnter={prefetchExportDialog}
            onFocus={prefetchExportDialog}
            onClick={openExportDialog}
            title="Экспорт видео"
          >
            <Download size={15} /> Экспорт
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
              data-nav={item.id}
              className={`rail-item ${activeNav === item.id ? "active" : ""}`}
              aria-current={activeNav === item.id ? "page" : undefined}
              onClick={() => {
                setActiveNav(item.id);
                if (item.id === "lyrics") {
                  setTimingsOpen(true);
                }
                if (item.id === "text" || item.id === "presets") {
                  setInspectorTab("text");
                }
              }}
              title={item.label}
            >
              <item.icon size={19} strokeWidth={1.5} />
              <span>{item.label}</span>
              {item.id === "settings" && isUpdateAvailable(updater.state) && (
                <span className="rail-update-dot" aria-label="Доступно обновление" />
              )}
            </button>
          ))}
        </nav>

        <aside className="context-panel" aria-label="Панель раздела">
          <div className={`context-view ${activeNav === "media" ? "" : "is-hidden"}`}>
            <MediaPanel />
          </div>
          <div className={`context-view ${activeNav === "generate" ? "" : "is-hidden"}`}>
            <Suspense fallback={<PanelLoadingFallback label="Загрузка генератора…" />}>
              <LazyGeneratePanel />
            </Suspense>
          </div>
          {activeNav === "lyrics" && (
            <div className="context-view">
              <LyricsContextPanel open={timingsOpen} onOpenChange={setTimingsOpen} />
            </div>
          )}
          {activeNav === "text" && (
            <div className="context-view">
              <TextContextPanel onOpenInspector={() => setInspectorTab("text")} />
            </div>
          )}
          {activeNav === "presets" && (
            <div className="context-view">
              <PresetsContextPanel />
            </div>
          )}
          {activeNav === "effects" && (
            <div className="context-view">
              <EffectsContextPanel />
            </div>
          )}
          {activeNav === "settings" && (
            <div className="context-view">
              <SettingsPanel
                updater={updater}
                onOpenUpdate={openUpdateDialog}
              />
            </div>
          )}
        </aside>

        <main className="center-stage">
          <section className="preview-card">
            <div className="preview-stage">
              <div className="preview-frame">
                <div className="preview-glow" />
                <div className="preview-hud">
                  <span className="mono">
                    ПРЕВЬЮ · {aspectLabel(resolution.width, resolution.height)}
                  </span>
                  <span className="mono">128 BPM</span>
                </div>
                <TextPreview />
              </div>
            </div>

            <div className="transport">
              <div className="transport-left">
                <button
                  className="icon-button"
                  type="button"
                  aria-label="В начало"
                  title="Скоро"
                  disabled
                >
                  <SkipBack size={17} />
                </button>
                <button
                  className="play-button"
                  type="button"
                  aria-label={isPlaying ? "Пауза" : "Играть"}
                  aria-pressed={isPlaying}
                  onClick={() => setIsPlaying((value) => !value)}
                >
                  {isPlaying ? <Pause size={18} /> : <Play size={18} />}
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="В конец"
                  title="Скоро"
                  disabled
                >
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
                <button
                  className="icon-button"
                  type="button"
                  aria-label="Звук"
                  title="Скоро"
                  disabled
                >
                  <Volume2 size={17} />
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="На весь экран"
                  title="Скоро"
                  disabled
                >
                  <Maximize2 size={17} />
                </button>
              </div>
            </div>
          </section>

          <LyricsPanel open={timingsOpen} onOpenChange={setTimingsOpen} />
        </main>

        <aside className="inspector" aria-label="Инспектор">
          <div className="inspector-tabs" role="tablist" aria-label="Разделы инспектора">
            {(
              [
                ["text", "Текст"],
                ["effects", "Эффекты"],
                ["settings", "Настройки"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                id={`inspector-tab-${id}`}
                type="button"
                role="tab"
                data-tab={id}
                aria-selected={inspectorTab === id}
                aria-controls="inspector-panel"
                className={inspectorTab === id ? "active" : ""}
                onClick={() => setInspectorTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div
            id="inspector-panel"
            className="inspector-pane"
            role="tabpanel"
            aria-labelledby={`inspector-tab-${inspectorTab}`}
          >
            {inspectorTab === "text" && (
              <Suspense
                fallback={
                  <PanelLoadingFallback
                    label="Загрузка инспектора…"
                    className="inspector-lazy"
                  />
                }
              >
                <LazyTextInspector />
              </Suspense>
            )}
            {inspectorTab === "effects" && (
              <div className="inspector-placeholder">
                <strong>Эффекты — в инспекторе клипа</strong>
                <p>
                  Выделите клип на таймлайне и откройте «Правка → Показать
                  инспектор клипа»: там доступны скорость, цвет, трансформация и
                  переходы. Глобальные оверлеи включаются на FX-дорожке.
                </p>
              </div>
            )}
            {inspectorTab === "settings" && (
              <div className="inspector-placeholder">
                <strong>Настройки — скоро</strong>
                <p>
                  Экран настроек приложения появится в следующих обновлениях.
                  Проекты и автосохранение уже работают локально.
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>

      <Timeline
        timingsOpen={timingsOpen}
        onOpenTimings={() => setTimingsOpen((open) => !open)}
      />

      {exportMounted && (
        <Suspense fallback={<DialogLoadingFallback label="Загрузка экспорта…" />}>
          <LazyExportDialog
            open={exportOpen}
            onOpenChange={setExportOpen}
            projectName={projectName}
            returnFocusRef={exportButtonRef}
          />
        </Suspense>
      )}

      <UpdateBanner
        state={updater.state}
        onReview={openUpdateDialog}
        onDismiss={updater.dismiss}
      />
      {updateDialogMounted && (
        <Suspense fallback={<DialogLoadingFallback label="Загрузка обновления…" />}>
          <LazyUpdateDialog
            open={updateDialogOpen}
            onOpenChange={setUpdateDialogOpen}
            state={updater.state}
            onInstall={updater.install}
            onDismiss={updater.dismiss}
          />
        </Suspense>
      )}

      {spikeOpen && (
        <Suspense fallback={null}>
          <LazySpikePanel onClose={() => setSpikeOpen(false)} autoRun={autoSpike} />
        </Suspense>
      )}
    </div>
  );
}
