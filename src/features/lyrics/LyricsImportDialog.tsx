import * as Dialog from "@radix-ui/react-dialog";
import { Check, FileText, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { LyricLine, LyricsDoc } from "./model";
import { formatTimecode } from "../../lib/time";
import { useDialogReturnFocus } from "../../lib/dialogFocus";
import {
  CSV_ROLE_LABELS,
  JSON_EXAMPLE,
  applyCsvMapping,
  detectFormat,
  parseLyricsText,
  previewCsv,
  type CsvPreview,
  type CsvRole,
  type ImportFormat,
  type ParseResult,
} from "./parse";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fps: number;
  onApply: (doc: LyricsDoc, options: { createClips: boolean }) => void;
};

const FORMAT_LABELS: Record<ImportFormat, string> = {
  json: "JSON",
  csv: "CSV",
  lrc: "LRC",
  srt: "SRT",
};

function PreviewLines({ lines }: { lines: LyricLine[] }) {
  if (lines.length === 0) {
    return <div className="lyr-import-empty">Нет строк для предпросмотра</div>;
  }
  return (
    <div className="lyr-import-lines">
      {lines.slice(0, 5).map((line, index) => (
        <div className="lyr-import-line" key={`${line.id}-${index}`}>
          <span className="mono lyr-import-time">
            {formatTimecode(line.start)} — {formatTimecode(line.end)}
          </span>
          <span className="lyr-import-text">{line.text || "—"}</span>
          <span className="mono muted">{line.words.length} сл.</span>
        </div>
      ))}
      {lines.length > 5 && (
        <div className="lyr-import-more mono muted">…и ещё {lines.length - 5}</div>
      )}
    </div>
  );
}

export function LyricsImportDialog({ open, onOpenChange, fps, onApply }: Props) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [format, setFormat] = useState<ImportFormat | null>(null);
  const [result, setResult] = useState<ParseResult | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvPreview | null>(null);
  const [createClips, setCreateClips] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onCloseAutoFocus = useDialogReturnFocus(
    open,
    '.lyr-head-actions .lyr-btn[title^="Импорт"]',
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    setText("");
    setFileName("");
    setFormat(null);
    setResult(null);
    setCsvPreview(null);
    setCreateClips(true);
  }, [open]);

  function analyze(source: string, name: string) {
    if (!source.trim()) {
      setFormat(null);
      setResult({ ok: false, format: null, error: "Файл пуст", warnings: [] });
      setCsvPreview(null);
      return;
    }
    const detected = detectFormat(source, name || undefined);
    setFormat(detected);
    if (detected === "csv") {
      const preview = previewCsv(source, { fps });
      setCsvPreview(preview);
      setResult(null);
      return;
    }
    setCsvPreview(null);
    setResult(parseLyricsText(source, { fileName: name || undefined, fps }));
  }

  function handleFile(file: File) {
    void file.text().then((content) => {
      setText(content);
      setFileName(file.name);
      analyze(content, file.name);
    });
  }

  function updateCsvMapping(patch: Partial<CsvPreview["mapping"]>) {
    if (!csvPreview) {
      return;
    }
    const mapping = { ...csvPreview.mapping, ...patch };
    setCsvPreview(previewCsv(text, { fps, mapping }));
  }

  function updateDelimiter(delimiter: string) {
    if (!csvPreview) {
      return;
    }
    setCsvPreview(
      previewCsv(text, {
        fps,
        delimiter,
        hasHeader: csvPreview.hasHeader,
      }),
    );
  }

  function updateHasHeader(hasHeader: boolean) {
    if (!csvPreview) {
      return;
    }
    setCsvPreview(
      previewCsv(text, {
        fps,
        mapping: { ...csvPreview.mapping, hasHeader },
      }),
    );
  }

  function updateRole(column: number, role: CsvRole) {
    if (!csvPreview) {
      return;
    }
    const roles = csvPreview.mapping.roles.map((current, index) =>
      index === column ? role : current,
    );
    updateCsvMapping({ roles });
  }

  function applyImport() {
    if (csvPreview) {
      if (!csvPreview.ok) {
        return;
      }
      const parsed = applyCsvMapping(text, csvPreview.mapping, fps);
      if (!parsed.ok) {
        setCsvPreview({
          ...csvPreview,
          ok: false,
          error: parsed.error,
          warnings: parsed.warnings,
        });
        return;
      }
      onApply(parsed.doc, { createClips });
      onOpenChange(false);
      return;
    }
    if (result?.ok) {
      onApply(result.doc, { createClips });
      onOpenChange(false);
    }
  }

  const previewDoc = result?.ok ? result.doc : null;
  const warnings = csvPreview ? csvPreview.warnings : (result?.warnings ?? []);
  const error = csvPreview ? csvPreview.error : result && !result.ok ? result.error : undefined;
  const canApply = csvPreview ? csvPreview.ok : !!previewDoc;
  const lineCount = csvPreview ? csvPreview.lineCount : (previewDoc?.lines.length ?? 0);
  const wordCount = csvPreview
    ? csvPreview.wordCount
    : (previewDoc?.lines.reduce((count, line) => count + line.words.length, 0) ?? 0);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="timing-overlay" />
        <Dialog.Content
          className="timing-dialog lyr-import-dialog"
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <header className="timing-head">
            <div>
              <p className="eyebrow">Импорт</p>
              <Dialog.Title asChild>
                <h2>Импорт таймингов</h2>
              </Dialog.Title>
              <Dialog.Description className="timing-subtitle">
                JSON (каноническая схема), CSV с выбором колонок, LRC или SRT.
                Формат определяется автоматически. Применение можно отменить через Ctrl+Z.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button className="icon-button" type="button" aria-label="Закрыть">
                <X size={15} />
              </button>
            </Dialog.Close>
          </header>

          <div className="lyr-import-body">
            <div className="lyr-import-source">
              <div className="lyr-import-file-row">
                <button
                  className="ghost lyr-import-file-button"
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={14} /> Выбрать файл
                </button>
                <span className="lyr-import-filename" title={fileName}>
                  {fileName || "файл не выбран"}
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.csv,.tsv,.lrc,.srt,.txt"
                  hidden
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (file) {
                      handleFile(file);
                    }
                  }}
                />
                <button
                  className="ghost lyr-import-example"
                  type="button"
                  onClick={() => {
                    setText(JSON_EXAMPLE);
                    setFileName("");
                    analyze(JSON_EXAMPLE, "");
                  }}
                >
                  <FileText size={13} /> Пример JSON
                </button>
              </div>
              <textarea
                className="lyr-import-textarea mono"
                rows={4}
                spellCheck={false}
                placeholder="Или вставьте содержимое файла сюда и нажмите «Разобрать»…"
                value={text}
                aria-label="Содержимое файла таймингов"
                onChange={(event) => {
                  setText(event.target.value);
                  setFileName("");
                  setFormat(null);
                  setResult(null);
                  setCsvPreview(null);
                }}
              />
              <div className="lyr-import-source-actions">
                <button
                  className="ghost"
                  type="button"
                  disabled={!text.trim()}
                  onClick={() => analyze(text, "")}
                >
                  Разобрать
                </button>
                <button
                  className="ghost"
                  type="button"
                  disabled={!text.trim()}
                  onClick={() => {
                    setText("");
                    setFileName("");
                    setFormat(null);
                    setResult(null);
                    setCsvPreview(null);
                  }}
                >
                  Очистить
                </button>
              </div>
            </div>

            {format && (
              <div className="lyr-import-summary">
                <span className="lyr-badge mono">{FORMAT_LABELS[format]}</span>
                {format === "csv" && csvPreview && (
                  <>
                    <span className="mono muted">
                      разделитель{" "}
                      {csvPreview.delimiter === "\t"
                        ? "Tab"
                        : `«${csvPreview.delimiter}»`}
                    </span>
                    <span className="mono muted">
                      {csvPreview.hasHeader ? "с заголовком" : "без заголовка"}
                    </span>
                  </>
                )}
                {canApply && (
                  <span className="mono lyr-import-counts">
                    Строк: {lineCount} · Слов: {wordCount}
                  </span>
                )}
              </div>
            )}

            {csvPreview && (
              <>
                <div className="lyr-import-mapping-controls">
                  <label className="lyr-import-control">
                    <span>Разделитель</span>
                    <select
                      value={csvPreview.delimiter}
                      onChange={(event) => updateDelimiter(event.target.value)}
                    >
                      <option value=",">Запятая (,)</option>
                      <option value=";">Точка с запятой (;)</option>
                      <option value="\t">Табуляция (Tab)</option>
                    </select>
                  </label>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={csvPreview.hasHeader}
                      onChange={(event) => updateHasHeader(event.target.checked)}
                    />
                    Первая строка — заголовки
                  </label>
                  <span className="mono muted lyr-import-mapping-hint">
                    Колонки: {csvPreview.headers.join(" · ")}
                  </span>
                </div>

                <div className="lyr-import-mapping-wrap">
                  <div className="lyr-import-role-head">Назначение колонок</div>
                  <div className="lyr-import-mapping">
                    {csvPreview.headers.map((header, column) => (
                      <div className="lyr-import-role-row" key={`${column}-${header}`}>
                        <span className="lyr-import-role-name" title={header}>
                          {header}
                        </span>
                        <select
                          value={csvPreview.mapping.roles[column] ?? "ignore"}
                          aria-label={`Назначение колонки ${header}`}
                          onChange={(event) =>
                            updateRole(column, event.target.value as CsvRole)
                          }
                        >
                          {CSV_ROLE_LABELS.map((role) => (
                            <option key={role.value} value={role.value}>
                              {role.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>

                {csvPreview.sampleRows.length > 0 && (
                  <div className="lyr-import-table-wrap">
                    <table className="lyr-import-table mono">
                      <thead>
                        <tr>
                          {csvPreview.headers.map((header, index) => (
                            <th key={`${index}-${header}`}>{header}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {csvPreview.sampleRows.slice(0, 4).map((row, rowIndex) => (
                          <tr key={rowIndex}>
                            {csvPreview.headers.map((_, column) => (
                              <td key={column}>{row[column] ?? ""}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {csvPreview.ok && (
                  <div className="lyr-import-preview">
                    <div className="lyr-import-preview-head">Предпросмотр строк</div>
                    <PreviewLines
                      lines={csvPreview.sampleLines.map((line, index) => ({
                        id: `sample-${index}`,
                        text: line.text,
                        start: line.start,
                        end: line.end,
                        words: Array.from({ length: line.words }, (_, wordIndex) => ({
                          id: `sample-w-${index}-${wordIndex}`,
                          text: "",
                          start: line.start,
                          end: line.end,
                        })),
                      }))}
                    />
                  </div>
                )}
              </>
            )}

            {!csvPreview && previewDoc && (
              <div className="lyr-import-preview">
                <div className="lyr-import-preview-head">Предпросмотр строк</div>
                <PreviewLines lines={previewDoc.lines} />
              </div>
            )}

            {error && (
              <div className="lyr-import-error" role="alert">
                {error}
              </div>
            )}

            {warnings.length > 0 && (
              <div className="lyr-import-warnings">
                <div className="lyr-import-warning-head">
                  Предупреждения ({warnings.length})
                </div>
                {warnings.slice(0, 4).map((warning, index) => (
                  <div className="lyr-import-warning" key={index}>
                    {warning}
                  </div>
                ))}
                {warnings.length > 4 && (
                  <div className="lyr-import-warning muted">
                    …и ещё {warnings.length - 4}
                  </div>
                )}
              </div>
            )}
          </div>

          <footer className="timing-foot">
            <label className="check-row">
              <input
                type="checkbox"
                checked={createClips}
                onChange={(event) => setCreateClips(event.target.checked)}
              />
              Создать текстовые клипы на таймлайне
            </label>
            <div className="timing-foot-actions">
              <Dialog.Close asChild>
                <button className="ghost" type="button">
                  Отмена
                </button>
              </Dialog.Close>
              <button
                className="primary lyr-import-apply"
                type="button"
                disabled={!canApply}
                onClick={applyImport}
              >
                <Check size={14} /> Применить
              </button>
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
