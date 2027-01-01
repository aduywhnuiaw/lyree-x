import { Trash2 } from "lucide-react";
import { memo, useCallback, useMemo, useRef } from "react";
import { formatTimecode } from "../../lib/time";
import type { LyricWord, LyricsDoc } from "./model";
import { DraftInput } from "./LyricsField";
import { parseLyricTime } from "./parse";

type Props = {
  lyrics: LyricsDoc;
  selectedLineId: string | null;
  selectedWordId: string | null;
  onSelectLine: (lineId: string) => void;
  onSelectWord: (lineId: string, wordId: string) => void;
  onCommitWord: (
    lineId: string,
    wordId: string,
    patch: { text?: string; start?: number; end?: number },
  ) => void;
  onDeleteWord: (lineId: string, wordId: string) => void;
  fps: number;
};

type NavigateAction = "up" | "down" | "left" | "right" | "next" | "prev" | "commit-down";

type RowProps = {
  word: LyricWord;
  lineId: string;
  lineIndex: number;
  rowIndex: number;
  lineSelected: boolean;
  wordSelected: boolean;
  onFocusCell: (lineId: string, wordId: string) => void;
  onCommitField: (lineId: string, wordId: string, field: "text" | "start" | "end", value: string) => boolean;
  onDeleteWord: (lineId: string, wordId: string) => void;
  onNavigate: (
    action: NavigateAction,
    row: number,
    col: number,
    input: HTMLInputElement,
  ) => void;
};

const TableRow = memo(function TableRow({
  word,
  lineId,
  lineIndex,
  rowIndex,
  lineSelected,
  wordSelected,
  onFocusCell,
  onCommitField,
  onDeleteWord,
  onNavigate,
}: RowProps) {
  const focus = () => onFocusCell(lineId, word.id);
  const handleKeyDown = (col: number) => (event: React.KeyboardEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const { key } = event;
    if (key === "ArrowUp") {
      event.preventDefault();
      onNavigate("up", rowIndex, col, input);
      return;
    }
    if (key === "ArrowDown") {
      event.preventDefault();
      onNavigate("down", rowIndex, col, input);
      return;
    }
    if (key === "Enter") {
      event.preventDefault();
      onNavigate(event.shiftKey ? "up" : "commit-down", rowIndex, col, input);
      return;
    }
    if (key === "Tab") {
      event.preventDefault();
      onNavigate(event.shiftKey ? "prev" : "next", rowIndex, col, input);
      return;
    }
    if (key === "ArrowLeft") {
      if (input.selectionStart === 0 && input.selectionEnd === 0) {
        event.preventDefault();
        onNavigate("left", rowIndex, col, input);
      }
      return;
    }
    if (key === "ArrowRight") {
      if (
        input.selectionStart === input.value.length &&
        input.selectionEnd === input.value.length
      ) {
        event.preventDefault();
        onNavigate("right", rowIndex, col, input);
      }
    }
  };

  return (
    <div
      className={`lyr-table-row${lineSelected ? " line-selected" : ""}${
        wordSelected ? " word-selected" : ""
      }`}
      data-word-id={word.id}
    >
      <span className="mono lyr-table-line" title={`Строка ${lineIndex + 1}`}>
        {lineIndex + 1}
      </span>
      <DraftInput
        value={word.text}
        ariaLabel={`Слово ${word.text}`}
        cellRow={rowIndex}
        cellCol={0}
        onFocus={focus}
        onCommit={(value) => onCommitField(lineId, word.id, "text", value)}
        onKeyDown={handleKeyDown(0)}
      />
      <DraftInput
        value={formatTimecode(word.start)}
        className="mono"
        ariaLabel={`Начало ${word.text}`}
        cellRow={rowIndex}
        cellCol={1}
        onFocus={focus}
        onCommit={(value) => onCommitField(lineId, word.id, "start", value)}
        onKeyDown={handleKeyDown(1)}
      />
      <DraftInput
        value={formatTimecode(word.end)}
        className="mono"
        ariaLabel={`Конец ${word.text}`}
        cellRow={rowIndex}
        cellCol={2}
        onFocus={focus}
        onCommit={(value) => onCommitField(lineId, word.id, "end", value)}
        onKeyDown={handleKeyDown(2)}
      />
      <button
        className="icon-button danger-hover lyr-table-delete"
        type="button"
        tabIndex={-1}
        aria-label={`Удалить ${word.text}`}
        title="Удалить слово"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onDeleteWord(lineId, word.id)}
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
});

export function LyricsTable({
  lyrics,
  selectedLineId,
  selectedWordId,
  onSelectLine,
  onSelectWord,
  onCommitWord,
  onDeleteWord,
  fps,
}: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fpsRef = useRef(fps);
  fpsRef.current = fps;

  const rows = useMemo(() => {
    const list: {
      lineId: string;
      lineIndex: number;
      word: LyricWord;
    }[] = [];
    lyrics.lines.forEach((line, lineIndex) => {
      for (const word of line.words) {
        list.push({ lineId: line.id, lineIndex, word });
      }
    });
    return list;
  }, [lyrics]);

  const rowCountRef = useRef(rows.length);
  rowCountRef.current = rows.length;
  const callbacksRef = useRef({ onSelectLine, onSelectWord, onCommitWord, onDeleteWord });
  callbacksRef.current = { onSelectLine, onSelectWord, onCommitWord, onDeleteWord };

  const handleFocusCell = useCallback((lineId: string, wordId: string) => {
    callbacksRef.current.onSelectLine(lineId);
    callbacksRef.current.onSelectWord(lineId, wordId);
  }, []);

  const handleCommitField = useCallback(
    (lineId: string, wordId: string, field: "text" | "start" | "end", value: string): boolean => {
      if (field === "text") {
        callbacksRef.current.onCommitWord(lineId, wordId, { text: value });
        return true;
      }
      const parsed = parseLyricTime(value, fpsRef.current);
      if (parsed === null) {
        return false;
      }
      callbacksRef.current.onCommitWord(
        lineId,
        wordId,
        field === "start" ? { start: parsed } : { end: parsed },
      );
      return true;
    },
    [],
  );

  const handleDeleteWord = useCallback((lineId: string, wordId: string) => {
    callbacksRef.current.onDeleteWord(lineId, wordId);
  }, []);

  const handleNavigate = useCallback(
    (action: NavigateAction, row: number, col: number, input: HTMLInputElement) => {
      const total = rowCountRef.current;
      const focusCell = (targetRow: number, targetCol: number): boolean => {
        if (targetRow < 0 || targetRow >= total || targetCol < 0 || targetCol > 2) {
          return false;
        }
        const target = scrollRef.current?.querySelector<HTMLInputElement>(
          `input[data-cell-row="${targetRow}"][data-cell-col="${targetCol}"]`,
        );
        if (!target) {
          return false;
        }
        target.focus();
        return true;
      };
      let moved = false;
      switch (action) {
        case "up":
          moved = focusCell(row - 1, col);
          break;
        case "down":
          moved = focusCell(row + 1, col);
          break;
        case "left":
          moved = focusCell(row, col - 1);
          break;
        case "right":
          moved = focusCell(row, col + 1);
          break;
        case "next":
          if (col < 2) {
            moved = focusCell(row, col + 1);
          } else {
            moved = focusCell(row + 1, 0);
          }
          if (!moved) {
            input.blur();
          }
          break;
        case "prev":
          if (col > 0) {
            moved = focusCell(row, col - 1);
          } else {
            moved = focusCell(row - 1, 2);
          }
          if (!moved) {
            input.blur();
          }
          break;
        case "commit-down":
          moved = focusCell(row + 1, col);
          if (!moved) {
            input.blur();
          }
          break;
      }
    },
    [],
  );

  if (rows.length === 0) {
    return (
      <div className="lyr-empty lyr-table-empty">
        Нет слов для редактирования. Импортируйте тайминги или добавьте строку.
      </div>
    );
  }

  return (
    <div className="lyr-table-wrap">
      <div className="lyr-table-head">
        <span>#</span>
        <span>Слово</span>
        <span>Начало</span>
        <span>Конец</span>
        <span />
      </div>
      <div
        className="lyr-table-scroll"
        ref={scrollRef}
        role="grid"
        aria-label="Таблица слов и таймингов"
      >
        {rows.map((row, rowIndex) => (
          <TableRow
            key={row.word.id}
            word={row.word}
            lineId={row.lineId}
            lineIndex={row.lineIndex}
            rowIndex={rowIndex}
            lineSelected={row.lineId === selectedLineId}
            wordSelected={row.word.id === selectedWordId}
            onFocusCell={handleFocusCell}
            onCommitField={handleCommitField}
            onDeleteWord={handleDeleteWord}
            onNavigate={handleNavigate}
          />
        ))}
      </div>
      <div className="lyr-table-hint mono">
        Стрелки — переход · Enter — вниз · Tab — следующая ячейка · Esc — отмена правки
      </div>
    </div>
  );
}
