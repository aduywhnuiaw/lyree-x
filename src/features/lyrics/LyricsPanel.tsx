import {
  ChevronDown,
  Clock3,
  Link2,
  Magnet,
  Mic,
  Plus,
  Repeat,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { formatTimecode } from "../../lib/time";
import { isTauri } from "../../lib/tauri";
import {
  getLyricsSnapshot,
  lyricsActions,
  useLyricsSnapshot,
} from "./bridge";
import {
  exportExtension,
  exportLyrics,
  exportMime,
  type ExportFormat,
} from "./export";
import { LyricsTable } from "./LyricsTable";
import { DraftInput } from "./LyricsField";
import {
  addLyricLine,
  addLyricWord,
  findLine,
  findWord,
  lineDuration,
  lyricId,
  mergeLyricLineWithNext,
  moveLineEnd,
  moveLineStart,
  nudgeLyricWord,
  removeLyricLine,
  removeLyricWord,
  rescaleLyricLine,
  roundMs,
  shiftAllLyrics,
  snapLineToOnset,
  snapWordToOnset,
  splitLyricLineAtWord,
  totalWordCount,
  updateLyricWord,
  updateLyricsLine,
  validateLyrics,
  type LyricLine,
  type LyricWord,
  type LyricsDoc,
} from "./model";
import { parseLyricTime } from "./parse";
import type { WhisperAppliedInfo } from "../whisper/types";
import { DialogLoadingFallback } from "../../lib/lazyFallback";

const LazyLyricsImportDialog = lazy(() =>
  import("./LyricsImportDialog").then((module) => ({
    default: module.LyricsImportDialog,
  })),
);
const LazyWhisperDialog = lazy(() =>
  import("../whisper/WhisperDialog").then((module) => ({
    default: module.WhisperDialog,
  })),
);

function prefetchImportDialog() {
  void import("./LyricsImportDialog");
}

function prefetchWhisperDialog() {
  void import("../whisper/WhisperDialog");
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

type Tab = "lines" | "table";
type TapMode = "word" | "line";
type TapPrev =
  | { mode: "word"; lineId: string; wordId: string; start: number }
  | { mode: "line"; lineId: string; start: number };

type FieldName = "text" | "start" | "end";

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) {
    return false;
  }
  const tag = element.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    element.isContentEditable
  );
}

type LineWordRowProps = {
  word: LyricWord;
  lineId: string;
  selected: boolean;
  onSelectWord: (lineId: string, wordId: string) => void;
  onCommitField: (lineId: string, wordId: string, field: FieldName, value: string) => boolean;
  onDeleteWord: (lineId: string, wordId: string) => void;
};

const LineWordRow = memo(function LineWordRow({
  word,
  lineId,
  selected,
  onSelectWord,
  onCommitField,
  onDeleteWord,
}: LineWordRowProps) {
  const focus = () => onSelectWord(lineId, word.id);
  return (
    <div className={`lyr-word-row${selected ? " selected" : ""}`} data-word-id={word.id}>
      <DraftInput
        value={word.text}
        ariaLabel={`Слово ${word.text}`}
        onFocus={focus}
        onCommit={(value) => onCommitField(lineId, word.id, "text", value)}
      />
      <DraftInput
        value={formatTimecode(word.start)}
        className="mono"
        ariaLabel={`Начало ${word.text}`}
        onFocus={focus}
        onCommit={(value) => onCommitField(lineId, word.id, "start", value)}
      />
      <DraftInput
        value={formatTimecode(word.end)}
        className="mono"
        ariaLabel={`Конец ${word.text}`}
        onFocus={focus}
        onCommit={(value) => onCommitField(lineId, word.id, "end", value)}
      />
      <button
        className="icon-button danger-hover lyr-row-delete"
        type="button"
        tabIndex={-1}
        aria-label={`Удалить ${word.text}`}
        title="Удалить слово"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onDeleteWord(lineId, word.id)}
      >
        <Trash2 size={12} />
      </button>
    </div>
  );
});

export function LyricsPanel({ open, onOpenChange }: Props) {
  const snapshot = useLyricsSnapshot();
  const lyrics = snapshot.lyrics;
  const [tab, setTab] = useState<Tab>("lines");
  const [importOpen, setImportOpen] = useState(false);
  const [importMounted, setImportMounted] = useState(false);
  const [whisperOpen, setWhisperOpen] = useState(false);
  const [whisperMounted, setWhisperMounted] = useState(false);
  const [whisperNote, setWhisperNote] = useState<string | null>(null);
  const [selectedWordId, setSelectedWordId] = useState<string | null>(null);
  const selectedWordIdRef = useRef<string | null>(null);
  selectedWordIdRef.current = selectedWordId;

  const [quickWord, setQuickWord] = useState("");
  const [quickStart, setQuickStart] = useState("");
  const [quickEnd, setQuickEnd] = useState("");
  const [quickError, setQuickError] = useState<string | null>(null);
  const quickWordRef = useRef<HTMLInputElement | null>(null);

  const [shiftMs, setShiftMs] = useState("100");
  const [tapMode, setTapMode] = useState<TapMode>("word");
  const tapModeRef = useRef<TapMode>("word");
  tapModeRef.current = tapMode;
  const [tapArmed, setTapArmed] = useState(false);
  const [tapStatus, setTapStatus] = useState("");
  const [loopLineId, setLoopLineId] = useState<string | null>(null);
  const tapPrevRef = useRef<TapPrev | null>(null);

  const [exportStatus, setExportStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!whisperNote) {
      return;
    }
    const timer = window.setTimeout(() => setWhisperNote(null), 7000);
    return () => window.clearTimeout(timer);
  }, [whisperNote]);

  const issues = useMemo(() => validateLyrics(lyrics), [lyrics]);
  const activeLine: LyricLine | null = useMemo(
    () => findLine(lyrics, snapshot.selectedLineId) ?? lyrics.lines[0] ?? null,
    [lyrics, snapshot.selectedLineId],
  );
  const activeLineId = activeLine?.id ?? null;
  const activeWord: LyricWord | null = activeLine
    ? (findWord(activeLine, selectedWordId) ?? activeLine.words[0] ?? null)
    : null;
  const activeWordIndex =
    activeLine && activeWord
      ? activeLine.words.findIndex((word) => word.id === activeWord.id)
      : -1;
  const activeLineIndex = activeLine
    ? lyrics.lines.findIndex((line) => line.id === activeLine.id)
    : -1;
  const activeSection = useMemo(() => {
    const sections = snapshot.sections;
    if (sections.length === 0) {
      return null;
    }
    const time = activeLine?.start ?? lyricsActions.getPlayhead();
    return (
      sections.find((section) => time >= section.start && time < section.end) ??
      sections.find((section) => {
        const playhead = lyricsActions.getPlayhead();
        return playhead >= section.start && playhead < section.end;
      }) ??
      null
    );
  }, [snapshot.sections, activeLine, lyrics]);

  // Keep a valid word selected for the active line.
  useEffect(() => {
    if (!activeLine) {
      if (selectedWordIdRef.current !== null) {
        selectedWordIdRef.current = null;
        setSelectedWordId(null);
      }
      return;
    }
    if (!activeLine.words.some((word) => word.id === selectedWordIdRef.current)) {
      const next = activeLine.words[0]?.id ?? null;
      selectedWordIdRef.current = next;
      setSelectedWordId(next);
    }
  }, [activeLine]);

  const resetTapSequence = useCallback(() => {
    tapPrevRef.current = null;
    setTapStatus("");
  }, []);

  const selectLine = useCallback(
    (line: LyricLine) => {
      resetTapSequence();
      lyricsActions.selectLine(line.id);
      const first = line.words[0]?.id ?? null;
      selectedWordIdRef.current = first;
      setSelectedWordId(first);
    },
    [resetTapSequence],
  );

  const handleSelectWord = useCallback((lineId: string, wordId: string) => {
    resetTapSequence();
    const snapshotNow = getLyricsSnapshot();
    if (snapshotNow.selectedLineId !== lineId) {
      lyricsActions.selectLine(lineId);
    }
    selectedWordIdRef.current = wordId;
    setSelectedWordId(wordId);
  }, [resetTapSequence]);

  const commitWordField = useCallback(
    (lineId: string, wordId: string, field: FieldName, value: string): boolean => {
      if (field === "text") {
        lyricsActions.updateLyrics((doc) =>
          updateLyricWord(doc, lineId, wordId, { text: value }),
        );
        return true;
      }
      const parsed = parseLyricTime(value, getLyricsSnapshot().fps);
      if (parsed === null) {
        return false;
      }
      lyricsActions.updateLyrics((doc) =>
        updateLyricWord(doc, lineId, wordId, field === "start" ? { start: parsed } : { end: parsed }),
      );
      return true;
    },
    [],
  );

  const handleDeleteWord = useCallback((lineId: string, wordId: string) => {
    resetTapSequence();
    lyricsActions.updateLyrics((doc) => removeLyricWord(doc, lineId, wordId));
  }, [resetTapSequence]);

  function handleLineSelectFromTable(lineId: string) {
    resetTapSequence();
    if (getLyricsSnapshot().selectedLineId !== lineId) {
      lyricsActions.selectLine(lineId);
    }
  }

  function handleWordSelectFromTable(lineId: string, wordId: string) {
    resetTapSequence();
    if (getLyricsSnapshot().selectedLineId !== lineId) {
      lyricsActions.selectLine(lineId);
    }
    selectedWordIdRef.current = wordId;
    setSelectedWordId(wordId);
  }

  function handleTableCommitWord(
    lineId: string,
    wordId: string,
    patch: { text?: string; start?: number; end?: number },
  ) {
    lyricsActions.updateLyrics((doc) => updateLyricWord(doc, lineId, wordId, patch));
  }

  function handleAddLine() {
    resetTapSequence();
    const lineId = lyricId("line");
    const playhead = roundMs(lyricsActions.getPlayhead());
    const lastEnd = lyrics.lines.reduce((max, line) => Math.max(max, line.end), 0);
    const start = playhead > 0 ? playhead : roundMs(lastEnd > 0 ? lastEnd + 0.25 : 0);
    lyricsActions.updateLyrics(
      (doc) =>
        addLyricLine(doc, {
          id: lineId,
          text: "Новая строка",
          start,
          end: roundMs(start + 1),
        }).doc,
      { createClips: true },
    );
    lyricsActions.selectLine(lineId);
    selectedWordIdRef.current = null;
    setSelectedWordId(null);
    setTab("lines");
  }

  function handleDeleteLine() {
    if (!activeLineId) {
      return;
    }
    resetTapSequence();
    lyricsActions.updateLyrics((doc) => removeLyricLine(doc, activeLineId));
    selectedWordIdRef.current = null;
    setSelectedWordId(null);
  }

  function handleSplitLine() {
    if (!activeLineId || !activeWord || activeWordIndex <= 0) {
      return;
    }
    let newLineId: string | null = null;
    lyricsActions.updateLyrics(
      (doc) => {
        const result = splitLyricLineAtWord(doc, activeLineId, activeWord.id);
        if (!result) {
          return doc;
        }
        newLineId = result.newLineId;
        return result.doc;
      },
      { createClips: true },
    );
    if (newLineId) {
      resetTapSequence();
      lyricsActions.selectLine(newLineId);
      selectedWordIdRef.current = activeWord.id;
      setSelectedWordId(activeWord.id);
    }
  }

  function handleMergeLine() {
    if (!activeLineId) {
      return;
    }
    const merged = mergeLyricLineWithNext(lyrics, activeLineId);
    if (!merged) {
      return;
    }
    resetTapSequence();
    lyricsActions.updateLyrics(() => merged);
  }

  function handleAddWordSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const wordText = quickWord.trim();
    if (!wordText) {
      setQuickError("Введите слово");
      quickWordRef.current?.focus();
      return;
    }
    const playhead = roundMs(lyricsActions.getPlayhead());
    let start: number;
    if (quickStart.trim()) {
      const parsed = parseLyricTime(quickStart, snapshot.fps);
      if (parsed === null) {
        setQuickError("Неверное время начала");
        return;
      }
      start = parsed;
    } else {
      start = playhead;
    }
    let end: number;
    if (quickEnd.trim()) {
      const parsed = parseLyricTime(quickEnd, snapshot.fps);
      if (parsed === null) {
        setQuickError("Неверное время окончания");
        return;
      }
      end = parsed;
    } else {
      end = roundMs(start + 0.4);
    }
    if (end < start) {
      setQuickError("Конец раньше начала");
      return;
    }
    setQuickError(null);
    resetTapSequence();

    if (activeLineId) {
      const wordId = lyricId("word");
      lyricsActions.updateLyrics((doc) =>
        addLyricWord(doc, activeLineId, { id: wordId, text: wordText, start, end }).doc,
      );
      if (snapshot.selectedLineId !== activeLineId) {
        lyricsActions.selectLine(activeLineId);
      }
      selectedWordIdRef.current = wordId;
      setSelectedWordId(wordId);
    } else {
      const lineId = lyricId("line");
      lyricsActions.updateLyrics(
        (doc) =>
          addLyricLine(doc, { id: lineId, text: wordText, start, end }).doc,
        { createClips: true },
      );
      lyricsActions.selectLine(lineId);
      selectedWordIdRef.current = null;
      setSelectedWordId(null);
    }
    setQuickWord("");
    setQuickStart(formatTimecode(end));
    setQuickEnd("");
    quickWordRef.current?.focus();
  }

  function updateActiveWord(patch: { text?: string; start?: number; end?: number }) {
    if (!activeLineId || !activeWord) {
      return;
    }
    lyricsActions.updateLyrics((doc) =>
      updateLyricWord(doc, activeLineId, activeWord.id, patch, { textMode: "keep" }),
    );
  }

  function nudgeActiveWord(deltaMs: number) {
    if (!activeLineId || !activeWord) {
      return;
    }
    lyricsActions.updateLyrics((doc) =>
      nudgeLyricWord(doc, activeLineId, activeWord.id, deltaMs / 1000),
    );
  }

  function setActiveWordStart() {
    updateActiveWord({ start: roundMs(lyricsActions.getPlayhead()) });
  }

  function setActiveWordEnd() {
    updateActiveWord({ end: roundMs(lyricsActions.getPlayhead()) });
  }

  function snapActiveWordToOnset() {
    if (!activeLineId || !activeWord) {
      return;
    }
    const onsets = getLyricsSnapshot().timelineOnsets;
    if (onsets.length === 0) {
      return;
    }
    lyricsActions.updateLyrics((doc) =>
      snapWordToOnset(doc, activeLineId, activeWord.id, onsets),
    );
  }

  function setLineStartFromPlayhead() {
    if (!activeLineId) {
      return;
    }
    const time = roundMs(lyricsActions.getPlayhead());
    lyricsActions.updateLyrics((doc) => moveLineStart(doc, activeLineId, time));
  }

  function setLineEndFromPlayhead() {
    if (!activeLineId) {
      return;
    }
    const time = roundMs(lyricsActions.getPlayhead());
    lyricsActions.updateLyrics((doc) => moveLineEnd(doc, activeLineId, time));
  }

  function snapActiveLineToOnset() {
    if (!activeLineId) {
      return;
    }
    const onsets = getLyricsSnapshot().timelineOnsets;
    if (onsets.length === 0) {
      return;
    }
    lyricsActions.updateLyrics((doc) => snapLineToOnset(doc, activeLineId, onsets));
  }

  function applyShiftAll(sign: number) {
    const parsed = Number(shiftMs.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return;
    }
    const delta = (parsed / 1000) * sign;
    lyricsActions.updateLyrics((doc) => shiftAllLyrics(doc, delta));
  }

  function handleLoopLine() {
    if (!activeLine) {
      return;
    }
    lyricsActions.playRange(activeLine.start, activeLine.end);
    setLoopLineId(activeLine.id);
  }

  function handleLoopSection() {
    if (!activeSection) {
      return;
    }
    lyricsActions.playRange(activeSection.start, activeSection.end);
    setLoopLineId(null);
  }

  function handleStop() {
    lyricsActions.stop();
    setLoopLineId(null);
  }

  function handleSyncTextClips() {
    resetTapSequence();
    lyricsActions.updateLyrics((doc) => doc, { createClips: true });
    setExportStatus("Текстовые клипы синхронизированы");
  }

  function handleWhisperApplied(info: WhisperAppliedInfo) {
    resetTapSequence();
    setWhisperOpen(false);
    if (info.firstLineId) {
      lyricsActions.selectLine(info.firstLineId);
    }
    const firstLine = info.firstLineId
      ? info.doc.lines.find((line) => line.id === info.firstLineId)
      : undefined;
    const firstWord = firstLine?.words[0] ?? null;
    selectedWordIdRef.current = firstWord?.id ?? null;
    setSelectedWordId(firstWord?.id ?? null);
    setTab("lines");
    const prefix =
      info.mode === "restore"
        ? "Тайминги Whisper восстановлены"
        : info.mode === "merge"
          ? "Whisper · объединение"
          : "Whisper · замена";
    setWhisperNote(`${prefix}: ${info.lines} строк, ${info.words} слов`);
  }

  function openImportDialog() {
    setImportMounted(true);
    setImportOpen(true);
  }

  function openWhisperDialog() {
    setWhisperMounted(true);
    setWhisperOpen(true);
  }

  function handleImportApply(doc: LyricsDoc, options: { createClips: boolean }) {
    resetTapSequence();
    lyricsActions.replaceLyrics(doc, { createClips: options.createClips });
    const first = doc.lines[0];
    if (first) {
      lyricsActions.selectLine(first.id);
      selectedWordIdRef.current = first.words[0]?.id ?? null;
      setSelectedWordId(first.words[0]?.id ?? null);
      setTab("lines");
    } else {
      selectedWordIdRef.current = null;
      setSelectedWordId(null);
    }
    setExportStatus(
      `Импортировано: строк ${doc.lines.length}, слов ${totalWordCount(doc)}`,
    );
  }

  function handleTap() {
    if (tapModeRef.current === "line") {
      tapLine();
    } else {
      tapWord();
    }
  }

  function tapWord() {
    const snapshotNow = getLyricsSnapshot();
    const doc = snapshotNow.lyrics;
    const line = findLine(doc, snapshotNow.selectedLineId) ?? doc.lines[0];
    if (!line || line.words.length === 0) {
      return;
    }
    let wordIndex = line.words.findIndex((word) => word.id === selectedWordIdRef.current);
    if (wordIndex < 0) {
      wordIndex = 0;
    }
    const word = line.words[wordIndex];
    const time = roundMs(lyricsActions.getPlayhead());
    const prev = tapPrevRef.current;

    if (prev?.mode === "word" && prev.lineId === line.id && prev.wordId === word.id) {
      // Second tap on the same word finalizes its end.
      lyricsActions.updateLyrics((current) =>
        updateLyricWord(current, line.id, word.id, { end: Math.max(word.start, time) }, { textMode: "keep" }),
      );
      tapPrevRef.current = null;
      setTapStatus(`Конец «${word.text}» → ${formatTimecode(time)}`);
      return;
    }

    lyricsActions.updateLyrics((current) => {
      let next = current;
      if (prev?.mode === "word") {
        const prevLine = findLine(next, prev.lineId);
        const prevWord = prevLine ? findWord(prevLine, prev.wordId) : undefined;
        if (prevWord) {
          next = updateLyricWord(
            next,
            prev.lineId,
            prev.wordId,
            { end: Math.max(prevWord.start, time) },
            { textMode: "keep" },
          );
        }
      }
      const currentLine = findLine(next, line.id);
      const currentWord = currentLine ? findWord(currentLine, word.id) : undefined;
      if (!currentWord) {
        return next;
      }
      const duration = Math.max(0.05, roundMs(currentWord.end - currentWord.start));
      const end =
        currentWord.end > time ? currentWord.end : roundMs(time + duration);
      next = updateLyricWord(
        next,
        line.id,
        word.id,
        { start: time, end: Math.max(time, end) },
        { textMode: "keep" },
      );
      return next;
    });
    tapPrevRef.current = { mode: "word", lineId: line.id, wordId: word.id, start: time };
    setTapStatus(`Тап: «${word.text}» → ${formatTimecode(time)}`);

    let nextLine = line;
    let nextIndex = wordIndex + 1;
    if (nextIndex >= line.words.length) {
      const lineIndex = doc.lines.findIndex((candidate) => candidate.id === line.id);
      const following = doc.lines[lineIndex + 1];
      if (following && following.words.length > 0) {
        nextLine = following;
        nextIndex = 0;
      } else {
        nextIndex = line.words.length - 1;
      }
    }
    const nextWord = nextLine.words[nextIndex];
    if (nextWord) {
      if (nextLine.id !== line.id) {
        lyricsActions.selectLine(nextLine.id);
      }
      selectedWordIdRef.current = nextWord.id;
      setSelectedWordId(nextWord.id);
    }
  }

  function tapLine() {
    const snapshotNow = getLyricsSnapshot();
    const doc = snapshotNow.lyrics;
    const line = findLine(doc, snapshotNow.selectedLineId) ?? doc.lines[0];
    if (!line) {
      return;
    }
    const time = roundMs(lyricsActions.getPlayhead());
    const prev = tapPrevRef.current;

    if (prev?.mode === "line" && prev.lineId === line.id) {
      lyricsActions.updateLyrics((current) =>
        updateLyricsLine(current, line.id, (target) => {
          const start = target.start;
          const end = Math.max(roundMs(start + 0.05), time);
          return rescaleLyricLine(target, start, end);
        }),
      );
      tapPrevRef.current = null;
      setTapStatus(`Конец строки → ${formatTimecode(time)}`);
      return;
    }

    lyricsActions.updateLyrics((current) => {
      let next = current;
      if (prev?.mode === "line" && prev.lineId !== line.id) {
        next = updateLyricsLine(next, prev.lineId, (prevLine) => {
          const end = Math.max(roundMs(prevLine.start + 0.05), time);
          return rescaleLyricLine(prevLine, prevLine.start, end);
        });
      }
      next = updateLyricsLine(next, line.id, (target) => {
        const duration = Math.max(0.1, lineDuration(target));
        return rescaleLyricLine(target, time, roundMs(time + duration));
      });
      return next;
    });
    tapPrevRef.current = { mode: "line", lineId: line.id, start: time };
    setTapStatus(`Строка ${activeLineIndex + 1} → ${formatTimecode(time)}`);

    const lineIndex = doc.lines.findIndex((candidate) => candidate.id === line.id);
    const following = doc.lines[lineIndex + 1];
    if (following) {
      lyricsActions.selectLine(following.id);
      const first = following.words[0]?.id ?? null;
      selectedWordIdRef.current = first;
      setSelectedWordId(first);
    }
  }

  useEffect(() => {
    if (!open || !tapArmed) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (isTypingTarget(event.target)) {
        return;
      }
      if (document.querySelector('[data-state="open"][role="dialog"]')) {
        return;
      }
      const key = event.key.toLowerCase();
      if (event.code === "KeyT" || key === "t" || key === "е") {
        event.preventDefault();
        event.stopPropagation();
        handleTap();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // handleTap reads the bridge snapshot and refs; the listener stays stable while armed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tapArmed]);

  async function saveExport(format: ExportFormat) {
    const snapshotNow = getLyricsSnapshot();
    if (snapshotNow.lyrics.lines.length === 0) {
      return;
    }
    const content = exportLyrics(snapshotNow.lyrics, format);
    const extension = exportExtension(format);
    const filename = `timings.${extension}`;
    setExportStatus(`Сохранение ${filename}…`);
    try {
      if (isTauri()) {
        const target = await saveDialog({
          title: "Экспорт таймингов",
          defaultPath: filename,
          filters: [{ name: format.toUpperCase(), extensions: [extension] }],
        });
        if (!target) {
          setExportStatus(null);
          return;
        }
        await invoke("write_text_file", { path: target, contents: content });
        setExportStatus(`Экспортировано: ${filename}`);
      } else {
        const blob = new Blob([content], { type: exportMime(format) });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
        setExportStatus(`Экспортировано: ${filename}`);
      }
    } catch (error) {
      setExportStatus(`Ошибка экспорта: ${String(error)}`);
    }
  }

  const lineIssues = issues.filter(
    (issue) =>
      !activeLine ||
      issue.lineId === activeLine.id ||
      issue.otherLineId === activeLine.id,
  );
  const activeWordForOnset = activeWord;
  const onsets = snapshot.timelineOnsets;
  const hasNextLine = activeLineIndex >= 0 && activeLineIndex < lyrics.lines.length - 1;
  const canSplit = !!activeWord && activeWordIndex > 0;
  const lineDurationValue = activeLine ? lineDuration(activeLine) : 0;

  return (
    <section
      id="lyrics-panel"
      className={`lyr-panel${open ? "" : " is-hidden"}`}
      aria-label="Редактор таймингов"
    >
      <header className="lyr-head">
        <div className="lyr-title-wrap">
          <span className="eyebrow">Лирика</span>
          <h3>Тайминги</h3>
        </div>
        <div className="lyr-tabs" role="tablist" aria-label="Режим редактора таймингов">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "lines"}
            className={`lyr-tab${tab === "lines" ? " active" : ""}`}
            onClick={() => setTab("lines")}
          >
            Строки
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "table"}
            className={`lyr-tab${tab === "table" ? " active" : ""}`}
            onClick={() => setTab("table")}
          >
            Таблица
          </button>
        </div>
        {issues.length > 0 ? (
          <span
            className="lyr-issue-chip"
            title={issues
              .slice(0, 6)
              .map((issue) => issue.message)
              .join("\n")}
          >
            Проблемы: {issues.length}
          </span>
        ) : lyrics.lines.length > 0 ? (
          <span className="lyr-ok-chip mono">OK</span>
        ) : null}
        {exportStatus && (
          <span
            className="lyr-status mono"
            role="status"
            aria-live="polite"
            title={exportStatus}
          >
            {exportStatus}
          </span>
        )}
        <div className="lyr-head-actions">
          <button
            className="ghost lyr-btn whisper-lyr-trigger"
            type="button"
            onMouseEnter={prefetchWhisperDialog}
            onFocus={prefetchWhisperDialog}
            onClick={openWhisperDialog}
            title="Локальное распознавание речи и выравнивание по тексту"
          >
            <Mic size={12} /> Извлечь тайминги
          </button>
          <button
            className="ghost lyr-btn"
            type="button"
            onMouseEnter={prefetchImportDialog}
            onFocus={prefetchImportDialog}
            onClick={openImportDialog}
            title="Импорт JSON, CSV, LRC или SRT"
          >
            <Upload size={12} /> Импорт
          </button>
          <button
            className="ghost lyr-btn"
            type="button"
            disabled={lyrics.lines.length === 0}
            onClick={handleSyncTextClips}
            title="Создать или обновить связанные текстовые клипы на таймлайне"
          >
            <Link2 size={12} /> Клипы
          </button>
          <span className="lyr-export-group" role="group" aria-label="Экспорт таймингов">
            {(["lrc", "srt", "json", "csv"] as const).map((format) => (
              <button
                key={format}
                className="ghost lyr-export"
                type="button"
                disabled={lyrics.lines.length === 0}
                title={`Экспорт ${format.toUpperCase()}`}
                onClick={() => void saveExport(format)}
              >
                {format.toUpperCase()}
              </button>
            ))}
          </span>
          <button
            className="icon-button lyr-collapse"
            type="button"
            aria-label="Свернуть панель таймингов"
            title="Свернуть"
            onClick={() => onOpenChange(false)}
          >
            <ChevronDown size={15} />
          </button>
        </div>
      </header>

      {whisperNote && (
        <div className="lyr-whisper-note" role="status" aria-live="polite">
          {whisperNote}
        </div>
      )}

      {tab === "table" ? (
        <div className="lyr-table-body">
          <div className="lyr-table-top">
            <span className="mono muted">
              Строк: {lyrics.lines.length} · Слов: {totalWordCount(lyrics)}
            </span>
            <span className="mono muted">
              {loopLineId ? "Цикл: строка" : "Выберите ячейку и правьте значение"}
            </span>
          </div>
          <LyricsTable
            lyrics={lyrics}
            selectedLineId={activeLineId}
            selectedWordId={activeWord?.id ?? null}
            onSelectLine={handleLineSelectFromTable}
            onSelectWord={handleWordSelectFromTable}
            onCommitWord={handleTableCommitWord}
            onDeleteWord={handleDeleteWord}
            fps={snapshot.fps}
          />
        </div>
      ) : lyrics.lines.length === 0 || !activeLine ? (
        <div className="lyr-empty">
          <div>
            <strong>Таймингов пока нет</strong>
            <span>
              Импортируйте JSON/CSV/LRC/SRT или добавьте первую строку вручную.
            </span>
          </div>
          <div className="lyr-empty-actions">
            <button
              className="ghost whisper-lyr-trigger"
              type="button"
              onMouseEnter={prefetchWhisperDialog}
              onFocus={prefetchWhisperDialog}
              onClick={openWhisperDialog}
              title="Локальное распознавание речи и выравнивание по тексту"
            >
              <Mic size={13} /> Извлечь тайминги
            </button>
            <button
              className="ghost"
              type="button"
              onMouseEnter={prefetchImportDialog}
              onFocus={prefetchImportDialog}
              onClick={openImportDialog}
            >
              <Upload size={13} /> Импорт таймингов
            </button>
            <button className="primary" type="button" onClick={handleAddLine}>
              <Plus size={13} /> Добавить строку
            </button>
          </div>
        </div>
      ) : (
        <div className="lyr-lines-body">
          <aside className="lyr-line-list" aria-label="Список строк">
            <div className="lyr-list-head">
              <span>Строки · {lyrics.lines.length}</span>
              <button
                className="icon-button lyr-add-line"
                type="button"
                aria-label="Добавить строку"
                title="Добавить строку"
                onClick={handleAddLine}
              >
                <Plus size={13} />
              </button>
            </div>
            <div className="lyr-line-scroll">
              {lyrics.lines.map((line, index) => {
                const selected = line.id === activeLine.id;
                const linked = snapshot.linkedLineIds.includes(line.id);
                const hasIssue = issues.some(
                  (issue) => issue.lineId === line.id || issue.otherLineId === line.id,
                );
                return (
                  <button
                    key={line.id}
                    type="button"
                    className={`lyr-line-item${selected ? " selected" : ""}${
                      hasIssue ? " has-issue" : ""
                    }`}
                    onClick={() => selectLine(line)}
                    title={`${line.text} · ${formatTimecode(line.start)} — ${formatTimecode(line.end)}`}
                  >
                    <span className="mono lyr-line-index">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="lyr-line-text">{line.text || "—"}</span>
                    {linked && <Link2 size={10} className="lyr-line-link" aria-label="Есть клип" />}
                    <span className="mono lyr-line-meta">{formatTimecode(line.start)}</span>
                  </button>
                );
              })}
            </div>
          </aside>

          <section className="lyr-editor">
            <div className="lyr-editor-head">
              <strong className="lyr-editor-title" title={activeLine.text}>
                {activeLine.text || "—"}
              </strong>
              <span className="mono muted lyr-editor-meta">
                {String(activeLineIndex + 1).padStart(2, "0")} · {activeLine.words.length} сл. ·{" "}
                {lineDurationValue.toFixed(2)} с
              </span>
            </div>

            <div className="lyr-action-row">
              <button className="lyr-mini" type="button" onClick={handleSplitLine} disabled={!canSplit} title="Разделить строку перед выбранным словом">
                Разделить
              </button>
              <button className="lyr-mini" type="button" onClick={handleMergeLine} disabled={!hasNextLine} title="Объединить со следующей строкой">
                Объединить
              </button>
              <button className="lyr-mini danger" type="button" onClick={handleDeleteLine} title="Удалить строку (Ctrl+Z отменит)">
                Удалить строку
              </button>
              <span className="lyr-action-sep" />
              <button className="lyr-mini" type="button" onClick={setLineStartFromPlayhead} title="Начало строки = позиция плейхеда">
                Строка ← ПХ
              </button>
              <button className="lyr-mini" type="button" onClick={setLineEndFromPlayhead} title="Конец строки = позиция плейхеда">
                Конец ← ПХ
              </button>
              <button
                className="lyr-mini"
                type="button"
                onClick={snapActiveLineToOnset}
                disabled={onsets.length === 0}
                title={onsets.length === 0 ? "Нет анализа онсетов" : "Привязать начало строки к ближайшему онсету"}
              >
                <Magnet size={11} /> Строка
              </button>
            </div>

            <div className="lyr-word-tools">
              <span className="lyr-word-tools-label" title={activeWordForOnset?.text}>
                {activeWordForOnset ? `«${activeWordForOnset.text}»` : "—"}
              </span>
              <button className="lyr-mini" type="button" disabled={!activeWord} onClick={setActiveWordStart} title="Начало слова = позиция плейхеда">
                Начало ← ПХ
              </button>
              <button className="lyr-mini" type="button" disabled={!activeWord} onClick={setActiveWordEnd} title="Конец слова = позиция плейхеда">
                Конец ← ПХ
              </button>
              <button
                className="lyr-mini"
                type="button"
                disabled={!activeWord || onsets.length === 0}
                onClick={snapActiveWordToOnset}
                title={onsets.length === 0 ? "Нет анализа онсетов" : "Привязать слово к ближайшему онсету"}
              >
                <Magnet size={11} /> Онсет
              </button>
              <span className="lyr-nudge">
                {[-100, -10, 10, 100].map((delta) => (
                  <button
                    key={delta}
                    className="lyr-mini"
                    type="button"
                    disabled={!activeWord}
                    onClick={() => nudgeActiveWord(delta)}
                    title={`Сдвиг ${delta > 0 ? "+" : ""}${delta} мс`}
                  >
                    {delta > 0 ? `+${delta}` : delta}
                  </button>
                ))}
              </span>
            </div>

            <div className="lyr-word-table">
              <div className="lyr-word-head">
                <span>Слово</span>
                <span>Начало</span>
                <span>Конец</span>
                <span />
              </div>
              <div className="lyr-word-scroll">
                {activeLine.words.map((word) => (
                  <LineWordRow
                    key={word.id}
                    word={word}
                    lineId={activeLine.id}
                    selected={word.id === activeWord?.id}
                    onSelectWord={handleSelectWord}
                    onCommitField={commitWordField}
                    onDeleteWord={handleDeleteWord}
                  />
                ))}
              </div>
            </div>

            <form className="lyr-quick" onSubmit={handleAddWordSubmit}>
              <input
                ref={quickWordRef}
                className="lyr-input lyr-quick-word"
                value={quickWord}
                onChange={(event) => {
                  setQuickWord(event.target.value);
                  setQuickError(null);
                }}
                placeholder="слово"
                aria-label="Новое слово"
                spellCheck={false}
              />
              <input
                className="lyr-input mono"
                value={quickStart}
                onChange={(event) => {
                  setQuickStart(event.target.value);
                  setQuickError(null);
                }}
                placeholder="начало"
                aria-label="Начало нового слова"
                spellCheck={false}
              />
              <input
                className="lyr-input mono"
                value={quickEnd}
                onChange={(event) => {
                  setQuickEnd(event.target.value);
                  setQuickError(null);
                }}
                placeholder="конец"
                aria-label="Конец нового слова"
                spellCheck={false}
              />
              <button className="primary lyr-quick-add" type="submit" title="Добавить слово в строку">
                <Plus size={12} /> Добавить
              </button>
            </form>
            {quickError && (
              <div className="lyr-error" role="alert">
                {quickError}
              </div>
            )}
          </section>

          <aside className="lyr-side">
            <div className="lyr-side-card">
              <div className="lyr-side-title">
                <Clock3 size={12} /> Тап-синк
              </div>
              <div className="lyr-seg" role="group" aria-label="Режим тап-синка">
                <button
                  type="button"
                  className={tapMode === "word" ? "active" : ""}
                  onClick={() => {
                    setTapMode("word");
                    resetTapSequence();
                  }}
                >
                  Слова
                </button>
                <button
                  type="button"
                  className={tapMode === "line" ? "active" : ""}
                  onClick={() => {
                    setTapMode("line");
                    resetTapSequence();
                  }}
                >
                  Строки
                </button>
              </div>
              <div className="lyr-tap-row">
                <button
                  type="button"
                  className="lyr-tap"
                  onClick={handleTap}
                  title="Поставить тайминг по текущему плейхеду"
                >
                  ТАП <kbd>T</kbd>
                </button>
                <button
                  type="button"
                  className={`lyr-arm${tapArmed ? " active" : ""}`}
                  aria-pressed={tapArmed}
                  onClick={() => setTapArmed((value) => !value)}
                  title="Включить горячую клавишу T для тапа (когда фокус не в поле ввода)"
                >
                  {tapArmed ? "T вкл" : "T выкл"}
                </button>
              </div>
              <div className="lyr-mini-row">
                <button
                  type="button"
                  className={`lyr-mini${loopLineId === activeLine.id ? " active" : ""}`}
                  onClick={handleLoopLine}
                  title="Циклить выбранную строку и играть"
                >
                  <Repeat size={11} /> Строка
                </button>
                <button
                  type="button"
                  className="lyr-mini"
                  onClick={handleLoopSection}
                  disabled={!activeSection}
                  title={activeSection ? `Циклить секцию ${activeSection.label}` : "Нет секций анализа"}
                >
                  <Repeat size={11} /> Секция
                </button>
                <button type="button" className="lyr-mini" onClick={handleStop} title="Остановить воспроизведение">
                  <Square size={10} /> Стоп
                </button>
              </div>
              <div className="lyr-tap-hint" role="status">
                {tapStatus || "Включи воспроизведение и жми ТАП на границе слов или строк"}
              </div>
            </div>

            <div className="lyr-side-card">
              <div className="lyr-side-title">Сдвиг всех</div>
              <div className="lyr-shift-row">
                <input
                  className="lyr-input mono"
                  type="number"
                  min={1}
                  max={60000}
                  step={10}
                  value={shiftMs}
                  aria-label="Сдвиг всех таймингов в миллисекундах"
                  onChange={(event) => setShiftMs(event.target.value)}
                />
                <span className="muted">мс</span>
                <button className="lyr-mini" type="button" onClick={() => applyShiftAll(-1)} title="Сдвинуть все тайминги раньше">
                  −
                </button>
                <button className="lyr-mini" type="button" onClick={() => applyShiftAll(1)} title="Сдвинуть все тайминги позже">
                  +
                </button>
              </div>
            </div>

            {lineIssues.length > 0 && (
              <div className="lyr-side-card lyr-issues">
                <div className="lyr-side-title">Проверка · {lineIssues.length}</div>
                {lineIssues.slice(0, 5).map((issue) => (
                  <div className="lyr-issue-line" key={issue.id}>
                    {issue.message}
                  </div>
                ))}
                {lineIssues.length > 5 && (
                  <div className="lyr-issue-line muted">…и ещё {lineIssues.length - 5}</div>
                )}
              </div>
            )}
          </aside>
        </div>
      )}

      {importMounted && (
        <Suspense fallback={<DialogLoadingFallback label="Загрузка импорта…" />}>
          <LazyLyricsImportDialog
            open={importOpen}
            onOpenChange={setImportOpen}
            fps={snapshot.fps}
            onApply={handleImportApply}
          />
        </Suspense>
      )}
      {whisperMounted && (
        <Suspense fallback={<DialogLoadingFallback label="Загрузка Whisper…" />}>
          <LazyWhisperDialog
            open={whisperOpen}
            onOpenChange={setWhisperOpen}
            onApplied={handleWhisperApplied}
          />
        </Suspense>
      )}
    </section>
  );
}
