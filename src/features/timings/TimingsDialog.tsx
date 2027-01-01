import * as Dialog from "@radix-ui/react-dialog";
import {
  Clock3,
  Magnet,
  MoveHorizontal,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { saveProjectPatch } from "../../lib/projectStore";
import { pluralRu } from "../../lib/plural";
import { isTauri } from "../../lib/tauri";
import { formatTimecode, parseTimecode } from "../../lib/time";

type Word = {
  id: string;
  text: string;
  start: string;
  end: string;
};

type Line = {
  id: string;
  text: string;
  words: Word[];
};

const initialLines: Line[] = [
  {
    id: "line-1",
    text: "Я так хочу",
    words: [
      { id: "w-1", text: "Я", start: "00:12.480", end: "00:12.640" },
      { id: "w-2", text: "так", start: "00:12.640", end: "00:13.100" },
      { id: "w-3", text: "хочу", start: "00:13.100", end: "00:14.020" },
    ],
  },
  {
    id: "line-2",
    text: "Бегать по краю",
    words: [
      { id: "w-4", text: "Бегать", start: "00:14.300", end: "00:14.980" },
      { id: "w-5", text: "по", start: "00:14.980", end: "00:15.180" },
      { id: "w-6", text: "краю", start: "00:15.180", end: "00:15.900" },
    ],
  },
  {
    id: "line-3",
    text: "И снова в ночь",
    words: [
      { id: "w-7", text: "И", start: "00:16.200", end: "00:16.320" },
      { id: "w-8", text: "снова", start: "00:16.320", end: "00:16.960" },
      { id: "w-9", text: "в ночь", start: "00:16.960", end: "00:17.740" },
    ],
  },
  {
    id: "line-4",
    text: "Я так хочу",
    words: [
      { id: "w-10", text: "Я", start: "00:28.100", end: "00:28.240" },
      { id: "w-11", text: "так", start: "00:28.240", end: "00:28.600" },
      { id: "w-12", text: "хочу", start: "00:28.600", end: "00:29.420" },
    ],
  },
];

export function TimingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [lines, setLines] = useState<Line[]>(initialLines);
  const [selectedId, setSelectedId] = useState("line-1");
  const [loop, setLoop] = useState(true);
  const [tapIndex, setTapIndex] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selected = useMemo(
    () => lines.find((line) => line.id === selectedId) ?? lines[0],
    [lines, selectedId],
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setTapIndex(0);
    if (!isTauri()) {
      setLines(initialLines);
      setSelectedId(initialLines[0].id);
      return;
    }
    void invoke<{ timings?: { lines: Line[] } } | null>("load_project_state")
      .then((state) => {
        if (cancelled) {
          return;
        }
        const stored = state?.timings?.lines;
        if (stored && stored.length > 0) {
          setLines(stored);
          setSelectedId(stored[0].id);
        } else {
          setLines(initialLines);
          setSelectedId(initialLines[0].id);
        }
      })
      .catch(() => {
        // A missing timings block falls back to the starter lines.
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !loop) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== " ") {
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        tag === "BUTTON" ||
        target?.isContentEditable
      ) {
        return;
      }
      event.preventDefault();
      void tapNext();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loop, selected, tapIndex]);

  function requestPlayhead(): Promise<number> {
    return new Promise((resolve) => {
      let done = false;
      let timer = 0;
      const handler = (event: Event) => {
        if (done) {
          return;
        }
        done = true;
        window.clearTimeout(timer);
        window.removeEventListener("lyree:playhead-value", handler);
        resolve((event as CustomEvent<number>).detail ?? 0);
      };
      window.addEventListener("lyree:playhead-value", handler);
      window.dispatchEvent(new Event("lyree:request-playhead"));
      timer = window.setTimeout(() => {
        if (done) {
          return;
        }
        done = true;
        window.removeEventListener("lyree:playhead-value", handler);
        resolve(0);
      }, 150);
    });
  }

  async function tapNext() {
    const playhead = await requestPlayhead();
    const word = selected.words[tapIndex];
    if (!word) {
      return;
    }
    updateWord(word.id, {
      start: formatTimecode(playhead),
      end: formatTimecode(playhead + 0.3),
    });
    setTapIndex((current) =>
      selected.words.length > 0 ? (current + 1) % selected.words.length : 0,
    );
  }

  async function apply() {
    if (isTauri()) {
      await saveProjectPatch({ timings: { lines } });
    }
    onOpenChange(false);
  }

  async function importFile(file: File) {
    const text = await file.text();
    const asTime = (value: unknown) =>
      typeof value === "number"
        ? formatTimecode(value)
        : typeof value === "string" && value.trim()
          ? value.trim()
          : "00:00.000";

    let imported: Line[] = [];
    if (file.name.toLowerCase().endsWith(".json")) {
      try {
        const data = JSON.parse(text) as
          | { lines?: unknown[] }
          | unknown[];
        const rawLines = Array.isArray(data)
          ? [{ id: "line-import", text: "Imported", words: data }]
          : Array.isArray(data.lines)
            ? data.lines
            : [];
        imported = (rawLines as Array<Record<string, unknown>>)
          .map((line, lineIndex) => ({
            id: String(line.id ?? `line-import-${lineIndex}`),
            text: String(line.text ?? "Imported"),
            words: (Array.isArray(line.words) ? line.words : []).map(
              (word, wordIndex) => {
                const value = word as Record<string, unknown>;
                return {
                  id: String(value.id ?? `w-import-${lineIndex}-${wordIndex}`),
                  text: String(value.text ?? "word"),
                  start: asTime(value.start),
                  end: asTime(value.end),
                };
              },
            ),
          }))
          .filter((line) => line.words.length > 0);
      } catch {
        imported = [];
      }
    } else {
      const rows = text
        .split(/\r?\n/)
        .map((row) => row.trim())
        .filter(Boolean)
        .map((row) => row.split(",").map((cell) => cell.trim()))
        .filter(
          (row) =>
            row.length >= 3 &&
            (row[1].includes(":") || row[1].includes(".") || !Number.isNaN(Number(row[1]))),
        );
      if (rows.length > 0) {
        imported = [
          {
            id: `line-import-${Date.now()}`,
            text: "Imported",
            words: rows.map((row, index) => ({
              id: `w-import-${Date.now()}-${index}`,
              text: row[0],
              start: asTime(row[1]),
              end: asTime(row[2]),
            })),
          },
        ];
      }
    }

    if (imported.length > 0) {
      setLines(imported);
      setSelectedId(imported[0].id);
      setTapIndex(0);
    }
  }

  function updateWord(wordId: string, patch: Partial<Word>) {
    setLines((current) =>
      current.map((line) =>
        line.id === selected.id
          ? {
              ...line,
              words: line.words.map((word) =>
                word.id === wordId ? { ...word, ...patch } : word,
              ),
            }
          : line,
      ),
    );
  }

  function nudgeWord(wordId: string, deltaMs: number) {
    const word = selected.words.find((candidate) => candidate.id === wordId);
    if (!word) {
      return;
    }
    const start = parseTimecode(word.start);
    const end = parseTimecode(word.end);
    if (start === null || end === null) {
      return;
    }
    updateWord(wordId, {
      start: formatTimecode(Math.max(0, start + deltaMs / 1000)),
      end: formatTimecode(Math.max(0, end + deltaMs / 1000)),
    });
  }

  async function setAtPlayhead(wordId: string) {
    const word = selected.words.find((candidate) => candidate.id === wordId);
    if (!word) {
      return;
    }
    const start = parseTimecode(word.start);
    const end = parseTimecode(word.end);
    const duration = Math.max(0.2, start !== null && end !== null ? end - start : 0.4);
    const playhead = await requestPlayhead();
    updateWord(wordId, {
      start: formatTimecode(playhead),
      end: formatTimecode(playhead + duration),
    });
  }

  function snapWord(wordId: string) {
    const word = selected.words.find((candidate) => candidate.id === wordId);
    if (!word) {
      return;
    }
    const start = parseTimecode(word.start);
    const end = parseTimecode(word.end);
    if (start === null || end === null) {
      return;
    }
    updateWord(wordId, {
      start: formatTimecode(Number(start.toFixed(2))),
      end: formatTimecode(Number(end.toFixed(2))),
    });
  }

  function addWord() {
    const last = selected.words[selected.words.length - 1];
    const start = last ? (parseTimecode(last.end) ?? 0) : 0;
    const next: Word = {
      id: `w-${Date.now()}`,
      text: "word",
      start: formatTimecode(start),
      end: formatTimecode(start + 0.4),
    };
    setLines((current) =>
      current.map((line) =>
        line.id === selected.id ? { ...line, words: [...line.words, next] } : line,
      ),
    );
  }

  function removeWord(wordId: string) {
    setLines((current) =>
      current.map((line) =>
        line.id === selected.id
          ? { ...line, words: line.words.filter((word) => word.id !== wordId) }
          : line,
      ),
    );
  }

  function addLine() {
    const id = `line-${Date.now()}`;
    const next: Line = {
      id,
      text: "Новая строка",
      words: [
        { id: `w-${Date.now()}`, text: "word", start: "00:30.000", end: "00:30.400" },
      ],
    };
    setLines((current) => [...current, next]);
    setSelectedId(id);
  }

  const lineDuration = (() => {
    const first = selected.words[0];
    const last = selected.words[selected.words.length - 1];
    if (!first || !last) {
      return "0.00 s";
    }
    const start = parseTimecode(first.start);
    const end = parseTimecode(last.end);
    if (start === null || end === null) {
      return "0.00 s";
    }
    return `${Math.max(0, end - start).toFixed(2)} s`;
  })();

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="timing-overlay" />
        <Dialog.Content className="timing-dialog">
          <header className="timing-head">
            <div>
              <p className="eyebrow">Sync</p>
              <Dialog.Title asChild>
                <h2>Lyrics & Timings</h2>
              </Dialog.Title>
              <Dialog.Description className="timing-subtitle">
                Lines, word timings and tap sync in one place. Import a file or adjust the
                grid by ear.
              </Dialog.Description>
            </div>
            <div className="timing-head-actions">
              <span className="timing-chip mono">
                <Clock3 size={13} /> 128 BPM
              </span>
              <Dialog.Close asChild>
                <button className="icon-button" type="button" aria-label="Закрыть">
                  ×
                </button>
              </Dialog.Close>
            </div>
          </header>

          <div className="timing-body">
            <aside className="timing-lines">
              <div className="timing-section-head">
                <span>Lines</span>
                <button className="icon-button" type="button" onClick={addLine} aria-label="Добавить строку">
                  <Plus size={15} />
                </button>
              </div>
              <button
                className="timing-import"
                type="button"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} /> Import JSON / CSV
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.csv"
                hidden
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) {
                    void importFile(file);
                  }
                }}
              />
              <div className="timing-line-list">
                {lines.map((line, index) => (
                  <button
                    key={line.id}
                    type="button"
                    className={`timing-line ${line.id === selected.id ? "selected" : ""}`}
                    onClick={() => setSelectedId(line.id)}
                  >
                    <span className="mono timing-line-index">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="timing-line-text">{line.text}</span>
                    <span className="mono timing-line-count">{line.words.length}</span>
                  </button>
                ))}
              </div>
            </aside>

            <section className="timing-editor">
              <div className="timing-editor-head">
                <div>
                  <p className="eyebrow">Line {String(lines.findIndex((line) => line.id === selected.id) + 1).padStart(2, "0")}</p>
                  <h3>{selected.text}</h3>
                </div>
                <span className="mono muted">
                  {selected.words.length}{" "}
                  {pluralRu(selected.words.length, "слово", "слова", "слов")} · {lineDuration}
                </span>
              </div>

              <div className="word-table">
                <div className="word-row word-row-head">
                  <span>Word</span>
                  <span>Start</span>
                  <span>End</span>
                  <span>Nudge</span>
                  <span />
                </div>
                {selected.words.map((word) => (
                  <div className="word-row" key={word.id}>
                    <input
                      aria-label={`Слово ${word.text}`}
                      value={word.text}
                      onChange={(event) => updateWord(word.id, { text: event.target.value })}
                    />
                    <input
                      className="mono"
                      aria-label={`Начало ${word.text}`}
                      value={word.start}
                      onChange={(event) => updateWord(word.id, { start: event.target.value })}
                    />
                    <input
                      className="mono"
                      aria-label={`Конец ${word.text}`}
                      value={word.end}
                      onChange={(event) => updateWord(word.id, { end: event.target.value })}
                    />
                    <div className="word-nudge">
                      <button type="button" onClick={() => nudgeWord(word.id, -50)} aria-label="Раньше на 50 мс">
                        −50
                      </button>
                      <button type="button" onClick={() => nudgeWord(word.id, 50)} aria-label="Позже на 50 мс">
                        +50
                      </button>
                    </div>
                    <button
                      className="icon-button danger-hover"
                      type="button"
                      onClick={() => removeWord(word.id)}
                      aria-label={`Удалить ${word.text}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>

              <button className="ghost timing-add-word" type="button" onClick={addWord}>
                <Plus size={14} /> Add word
              </button>

              <div className="timing-hint">
                <MoveHorizontal size={13} /> Enter adds the next word; Tab moves through start/end.
              </div>
            </section>

            <aside className="timing-side">
              <div className="timing-card tap-card">
                <div className="timing-card-head">
                  <Clock3 size={14} />
                  <span>Tap sync</span>
                </div>
                <button
                  className={`tap-button ${loop ? "armed" : ""}`}
                  type="button"
                  onClick={() => setLoop((value) => !value)}
                >
                  <span>{loop ? "Armed" : "Tap start"}</span>
                  <kbd>Space</kbd>
                </button>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={loop}
                    onChange={(event) => setLoop(event.target.checked)}
                  />
                  Loop current line
                </label>
                <p className="timing-help">Play the track and tap Space on each word boundary.</p>
              </div>

              <div className="timing-card">
                <div className="timing-card-head">
                  <Magnet size={14} />
                  <span>Align</span>
                </div>
                <button className="ghost timing-action" type="button" onClick={() => selected.words[0] && void setAtPlayhead(selected.words[0].id)}>
                  Start = playhead
                </button>
                <button className="ghost timing-action" type="button" onClick={() => selected.words[0] && snapWord(selected.words[0].id)}>
                  Snap to onset
                </button>
                <div className="nudge-grid">
                  {[-100, -10, 10, 100].map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      onClick={() => selected.words[0] && nudgeWord(selected.words[0].id, delta)}
                    >
                      {delta > 0 ? `+${delta}` : delta}
                    </button>
                  ))}
                </div>
              </div>

              <div className="timing-card">
                <div className="timing-card-head">
                  <span>Line settings</span>
                </div>
                <label className="timing-field">
                  <span>Lead-in</span>
                  <span className="mono">120 ms</span>
                </label>
                <label className="timing-field">
                  <span>Tail</span>
                  <span className="mono">180 ms</span>
                </label>
              </div>
            </aside>
          </div>

          <footer className="timing-foot">
            <span className="mono muted">
              Line {String(lines.findIndex((line) => line.id === selected.id) + 1).padStart(2, "0")} / {String(lines.length).padStart(2, "0")} · {selected.words.length}{" "}
              {pluralRu(selected.words.length, "слово", "слова", "слов")}
            </span>
            <div className="timing-foot-actions">
              <Dialog.Close asChild>
                <button className="ghost" type="button">Cancel</button>
              </Dialog.Close>
              <button className="primary" type="button" onClick={() => void apply()}>
                Apply
              </button>
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
