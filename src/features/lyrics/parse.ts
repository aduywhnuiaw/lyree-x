import {
  LYRICS_VERSION,
  createLyricLine,
  lineWordText,
  normalizeLyrics,
  roundMs,
  type LyricLine,
  type LyricWord,
  type LyricsDoc,
} from "./model";

export type ImportFormat = "json" | "csv" | "lrc" | "srt";

export type CsvRole = "ignore" | "word" | "text" | "line" | "start" | "end";

export type CsvMapping = {
  delimiter: string;
  hasHeader: boolean;
  roles: CsvRole[];
};

export type ParseSuccess = {
  ok: true;
  format: ImportFormat;
  doc: LyricsDoc;
  warnings: string[];
};

export type ParseFailure = {
  ok: false;
  format: ImportFormat | null;
  error: string;
  warnings: string[];
};

export type ParseResult = ParseSuccess | ParseFailure;

export type CsvPreview = {
  ok: boolean;
  delimiter: string;
  hasHeader: boolean;
  headers: string[];
  sampleRows: string[][];
  mapping: CsvMapping;
  lineCount: number;
  wordCount: number;
  sampleLines: { text: string; start: number; end: number; words: number }[];
  warnings: string[];
  error?: string;
};

export const CSV_ROLE_LABELS: { value: CsvRole; label: string }[] = [
  { value: "word", label: "Слово" },
  { value: "text", label: "Текст строки" },
  { value: "line", label: "Строка (группа)" },
  { value: "start", label: "Начало" },
  { value: "end", label: "Конец" },
  { value: "ignore", label: "Игнорировать" },
];

const MAX_WARNINGS = 40;
const AUTO_LINE_GAP = 1.0;
const AUTO_LINE_MAX_WORDS = 10;

function cleanText(text: string): string {
  return text.replace(/^\uFEFF/, "");
}

/** Parse a lyric time value into milliseconds-precise seconds. */
export function parseLyricTime(value: unknown, fps = 30): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? roundMs(value) : null;
  }
  if (typeof value !== "string") {
    return null;
  }
  let raw = value.trim().replace(/\u00a0/g, " ");
  if (!raw) {
    return null;
  }
  raw = raw.replace(/,/g, ".");
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;

  const frames = /^(-?\d+(?:\.\d+)?)\s*(f|fr|frames?|к|кадр(?:ов|а)?)$/i.exec(raw);
  if (frames) {
    const count = Number(frames[1]);
    return Number.isFinite(count) && count >= 0 ? roundMs(count / safeFps) : null;
  }
  const milliseconds = /^(-?\d+(?:\.\d+)?)\s*ms$/i.exec(raw);
  if (milliseconds) {
    const count = Number(milliseconds[1]);
    return Number.isFinite(count) && count >= 0 ? roundMs(count / 1000) : null;
  }
  const seconds = /^(-?\d+(?:\.\d+)?)\s*(s|sec|secs|seconds|с|сек)?$/i.exec(raw);
  if (seconds) {
    const count = Number(seconds[1]);
    return Number.isFinite(count) && count >= 0 ? roundMs(count) : null;
  }

  if (raw.includes(":")) {
    const parts = raw.split(":").map((part) => part.trim());
    if (parts.length < 2 || parts.length > 3) {
      return null;
    }
    const numeric: number[] = [];
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      if (index < parts.length - 1) {
        if (!/^\d+$/.test(part)) {
          return null;
        }
      } else if (!/^\d+(?:\.\d+)?$/.test(part)) {
        return null;
      }
      numeric.push(Number(part));
    }
    const secs = numeric[numeric.length - 1];
    const minutes = numeric[numeric.length - 2];
    const hours = numeric.length === 3 ? numeric[0] : 0;
    const total = hours * 3600 + minutes * 60 + secs;
    return Number.isFinite(total) && total >= 0 ? roundMs(total) : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

function countOutsideQuotes(line: string, delimiter: string): number {
  let count = 0;
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === delimiter && !quoted) {
      count += 1;
    }
  }
  return count;
}

export function detectDelimiter(text: string): string {
  const lines = cleanText(text)
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");
  if (lines.length === 0) {
    return ",";
  }
  const first = lines[0];
  const candidates = ["\t", ";", ","];
  let best = ",";
  let bestScore = 0;
  for (const candidate of candidates) {
    const score = countOutsideQuotes(first, candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  if (bestScore > 0) {
    return best;
  }
  const sample = lines.slice(0, 6);
  for (const candidate of candidates) {
    const score = sample.reduce((sum, line) => sum + countOutsideQuotes(line, candidate), 0);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

export function parseCsvRows(text: string, delimiter: string): string[][] {
  const source = cleanText(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let index = 0;
  const pushRow = () => {
    const trimmed = cell.trim();
    cell = "";
    row.push(trimmed);
    if (row.some((value) => value !== "")) {
      rows.push(row);
    }
    row = [];
  };
  while (index < source.length) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 2;
          continue;
        }
        quoted = false;
        index += 1;
        continue;
      }
      cell += char;
      index += 1;
      continue;
    }
    if (char === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
      index += 1;
      continue;
    }
    if (char === delimiter) {
      row.push(cell.trim());
      cell = "";
      index += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && source[index + 1] === "\n") {
        index += 1;
      }
      pushRow();
      index += 1;
      continue;
    }
    cell += char;
    index += 1;
  }
  if (cell.length > 0 || row.length > 0) {
    pushRow();
  }
  return rows;
}

const HEADER_ALIASES: Record<Exclude<CsvRole, "ignore">, string[]> = {
  word: [
    "word",
    "words",
    "token",
    "tokenword",
    "слово",
    "слова",
    "словоформы",
    "текстслова",
  ],
  text: [
    "text",
    "linetext",
    "lyric",
    "lyrics",
    "phrase",
    "sentence",
    "текст",
    "строка",
    "фраза",
    "текстстроки",
  ],
  line: [
    "line",
    "lineid",
    "linenumber",
    "lineno",
    "lineindex",
    "linegroup",
    "group",
    "номер",
    "номерстроки",
    "строкаid",
    "строканомер",
    "группа",
  ],
  start: [
    "start",
    "begin",
    "from",
    "starttime",
    "begintime",
    "time",
    "timestart",
    "startsec",
    "startseconds",
    "начало",
    "старт",
    "время",
    "началовремя",
  ],
  end: [
    "end",
    "finish",
    "to",
    "endtime",
    "finishtime",
    "timeend",
    "endsec",
    "endseconds",
    "конец",
    "финиш",
    "времяокончания",
    "конецвремя",
  ],
};

function normalizeHeaderName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[\s_\-./()]+/g, "");
}

function roleFromHeader(value: string): CsvRole | null {
  const normalized = normalizeHeaderName(value);
  if (!normalized) {
    return null;
  }
  for (const role of Object.keys(HEADER_ALIASES) as Exclude<CsvRole, "ignore">[]) {
    if (HEADER_ALIASES[role].includes(normalized)) {
      return role;
    }
  }
  // Loose suffix checks: start_ms / end_ms are still start/end columns.
  if (/^(start|begin|начало)/.test(normalized) && !normalized.startsWith("startframe")) {
    return "start";
  }
  if (/^(end|finish|конец)/.test(normalized) && !normalized.startsWith("endframe")) {
    return "end";
  }
  return null;
}

function detectHasHeader(firstRow: string[]): boolean {
  const recognized = firstRow.filter((cell) => roleFromHeader(cell) !== null).length;
  if (recognized >= 2) {
    return true;
  }
  if (recognized >= 1) {
    const hasTimeValue = firstRow.some(
      (cell) => cell.trim() !== "" && parseLyricTime(cell) !== null,
    );
    return !hasTimeValue;
  }
  return false;
}

function normalizeColumns(rows: string[][]): string[][] {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  return rows.map((row) => {
    if (row.length === width) {
      return row;
    }
    return [...row, ...Array.from({ length: width - row.length }, () => "")];
  });
}

function detectRoles(headers: string[], dataRows: string[][], hasHeader: boolean): CsvRole[] {
  const columnCount = Math.max(
    headers.length,
    dataRows.reduce((max, row) => Math.max(max, row.length), 0),
  );
  const roles: CsvRole[] = Array.from({ length: columnCount }, () => "ignore");
  if (columnCount === 0) {
    return roles;
  }
  if (hasHeader) {
    for (let index = 0; index < headers.length; index += 1) {
      roles[index] = roleFromHeader(headers[index]) ?? "ignore";
    }
    // "line" headers are occasionally a line text column when no word column exists.
    if (!roles.includes("word") && !roles.includes("text")) {
      const textLike = headers.findIndex((header) =>
        /^(line|строка)$/.test(normalizeHeaderName(header)),
      );
      if (textLike >= 0) {
        roles[textLike] = "text";
      }
    }
    return roles;
  }

  const sample = dataRows.slice(0, 16);
  const timeColumns: { index: number; ratio: number }[] = [];
  for (let column = 0; column < columnCount; column += 1) {
    let nonEmpty = 0;
    let timeLike = 0;
    for (const row of sample) {
      const cell = row[column] ?? "";
      if (!cell.trim()) {
        continue;
      }
      nonEmpty += 1;
      if (parseLyricTime(cell) !== null) {
        timeLike += 1;
      }
    }
    const ratio = nonEmpty > 0 ? timeLike / nonEmpty : 0;
    if (ratio >= 0.6) {
      timeColumns.push({ index: column, ratio });
    }
  }
  if (timeColumns.length >= 2) {
    const sortedByColumn = [...timeColumns].sort((a, b) => a.index - b.index);
    // Prefer the pair of time-like columns separated by non-time columns
    // (word/start/end); if there are extra numeric columns, take the last two
    // only when their time ratio is high.
    const startColumn = sortedByColumn[0];
    const endColumn = sortedByColumn[sortedByColumn.length - 1];
    roles[startColumn.index] = "start";
    roles[endColumn.index] = "end";
  } else if (timeColumns.length === 1) {
    roles[timeColumns[0].index] = "start";
  }

  const textColumns: number[] = [];
  for (let column = 0; column < columnCount; column += 1) {
    if (roles[column] === "ignore") {
      textColumns.push(column);
    }
  }
  if (textColumns.length === 1) {
    roles[textColumns[0]] = "word";
  } else if (textColumns.length >= 2) {
    roles[textColumns[0]] = "line";
    roles[textColumns[1]] = "word";
  }
  return roles;
}

type RawRow = {
  word?: string;
  text?: string;
  key?: string;
  hasKey: boolean;
  start: number;
  end: number;
};

function buildLinesFromRecords(records: RawRow[]): LyricLine[] {
  if (records.length === 0) {
    return [];
  }
  const wordMode = records.some((record) => record.word !== undefined);
  const hasKey = records.some((record) => record.hasKey);

  if (wordMode && hasKey) {
    type Group = { key: string; lineText: string; words: LyricWord[] };
    const groups = new Map<string, Group>();
    const order: string[] = [];
    for (const record of records) {
      const key = record.key ?? "";
      let group = groups.get(key);
      if (!group) {
        group = { key, lineText: record.text ?? "", words: [] };
        groups.set(key, group);
        order.push(key);
      } else if (!group.lineText && record.text) {
        group.lineText = record.text;
      }
      group.words.push({
        id: `import-w-${order.length}-${group.words.length}`,
        text: record.word ?? "",
        start: record.start,
        end: record.end,
      });
    }
    return order.map((key, index) => {
      const group = groups.get(key)!;
      const line = createLyricLine({
        text: group.lineText || undefined,
        start: group.words[0].start,
        end: group.words.reduce((max, word) => Math.max(max, word.end), 0),
        words: group.words,
      });
      return { ...line, id: `import-line-${index}` };
    });
  }

  if (wordMode) {
    type Group = { words: LyricWord[]; lineText: string };
    const groups: Group[] = [];
    let current: Group | null = null;
    let previousEnd = 0;
    let previousStart = 0;
    for (const record of records) {
      const text = record.word ?? "";
      const startsNew =
        !current ||
        current.words.length >= AUTO_LINE_MAX_WORDS ||
        record.start - previousEnd > AUTO_LINE_GAP ||
        record.start < previousStart - 0.05;
      if (startsNew) {
        current = { words: [], lineText: record.text ?? "" };
        groups.push(current);
      }
      current!.words.push({
        id: `import-w-${groups.length - 1}-${current!.words.length}`,
        text,
        start: record.start,
        end: record.end,
      });
      previousEnd = record.end;
      previousStart = record.start;
    }
    return groups.map((group, index) => {
      const line = createLyricLine({
        text: group.lineText || undefined,
        start: group.words[0].start,
        end: group.words.reduce((max, word) => Math.max(max, word.end), 0),
        words: group.words,
      });
      return { ...line, id: `import-line-${index}` };
    });
  }

  // Line-level rows (text column without a word column).
  if (hasKey) {
    type Group = { key: string; textParts: string[]; words: LyricWord[] };
    const groups = new Map<string, Group>();
    const order: string[] = [];
    for (const record of records) {
      const key = record.key ?? "";
      let group = groups.get(key);
      if (!group) {
        group = { key, textParts: [], words: [] };
        groups.set(key, group);
        order.push(key);
      }
      const text = record.text ?? "";
      if (text) {
        group.textParts.push(text);
      }
      group.words.push({
        id: `import-w-${order.length}-${group.words.length}`,
        text,
        start: record.start,
        end: record.end,
      });
    }
    return order.map((key, index) => {
      const group = groups.get(key)!;
      const line = createLyricLine({
        text: group.textParts.join(" ") || undefined,
        start: group.words[0]?.start ?? 0,
        end: group.words.reduce((max, word) => Math.max(max, word.end), 0),
        words: group.words,
      });
      return { ...line, id: `import-line-${index}` };
    });
  }

  return records.map((record, index) => {
    const text = record.text ?? "";
    const start = record.start;
    const end = record.end;
    const line = createLyricLine({
      text,
      start,
      end,
      words: [{ id: `import-w-${index}-0`, text, start, end }],
    });
    return { ...line, id: `import-line-${index}` };
  });
}

type CsvBuildResult = {
  doc: LyricsDoc;
  warnings: string[];
  error?: string;
  lineCount: number;
  wordCount: number;
};

function buildCsvDoc(
  rows: string[][],
  mapping: CsvMapping,
  fps: number,
): CsvBuildResult {
  const roles = mapping.roles;
  const columnCount = Math.max(roles.length, rows.reduce((max, row) => Math.max(max, row.length), 0));
  const findRole = (role: CsvRole) => roles.indexOf(role);
  const wordColumn = findRole("word");
  const textColumn = findRole("text");
  const lineColumn = findRole("line");
  const startColumn = findRole("start");
  const endColumn = findRole("end");

  const normalizeRows = (source: string[][]) =>
    source.map((row) => {
      if (row.length === columnCount) {
        return row;
      }
      return [...row, ...Array.from({ length: Math.max(0, columnCount - row.length) }, () => "")];
    });

  const headerOffset = mapping.hasHeader ? 1 : 0;
  const dataRows = normalizeRows(mapping.hasHeader ? rows.slice(1) : rows);
  const warnings: string[] = [];
  const warn = (message: string) => {
    if (warnings.length < MAX_WARNINGS) {
      warnings.push(message);
    }
  };

  if (startColumn < 0 || endColumn < 0) {
    return {
      doc: normalizeLyrics(null),
      warnings,
      error:
        startColumn < 0 && endColumn < 0
          ? "Не найдены колонки начала и окончания"
          : startColumn < 0
            ? "Не найдена колонка начала (start)"
            : "Не найдена колонка окончания (end)",
      lineCount: 0,
      wordCount: 0,
    };
  }
  if (wordColumn < 0 && textColumn < 0) {
    return {
      doc: normalizeLyrics(null),
      warnings,
      error: "Не назначена колонка слова или текста",
      lineCount: 0,
      wordCount: 0,
    };
  }

  const records: RawRow[] = [];
  for (let index = 0; index < dataRows.length; index += 1) {
    const row = dataRows[index];
    const rowNumber = index + headerOffset + 1;
    const start = parseLyricTime(row[startColumn] ?? "", fps);
    const endRaw = parseLyricTime(row[endColumn] ?? "", fps);
    if (start === null || endRaw === null) {
      warn(`Строка ${rowNumber}: некорректное время — строка пропущена`);
      continue;
    }
    let end = endRaw;
    if (end < start) {
      warn(`Строка ${rowNumber}: конец раньше начала — исправлено`);
      end = start;
    }
    const wordValue = wordColumn >= 0 ? (row[wordColumn] ?? "").trim() : "";
    const textValue = textColumn >= 0 ? (row[textColumn] ?? "").trim() : "";
    const hasKey = lineColumn >= 0 || (wordColumn >= 0 && textColumn >= 0);
    const keyValue =
      lineColumn >= 0
        ? (row[lineColumn] ?? "").trim()
        : textColumn >= 0 && wordColumn >= 0
          ? textValue
          : undefined;

    if (wordColumn >= 0) {
      const word = wordValue || (textColumn >= 0 && lineColumn < 0 ? textValue : "");
      if (!word) {
        warn(`Строка ${rowNumber}: пустое слово — строка пропущена`);
        continue;
      }
      records.push({
        word,
        text: textColumn >= 0 ? textValue : undefined,
        key: keyValue,
        hasKey,
        start,
        end,
      });
    } else {
      if (!textValue) {
        warn(`Строка ${rowNumber}: пустой текст — строка пропущена`);
        continue;
      }
      records.push({
        text: textValue,
        key: lineColumn >= 0 ? keyValue : undefined,
        hasKey: lineColumn >= 0,
        start,
        end,
      });
    }
  }

  if (records.length === 0) {
    return {
      doc: normalizeLyrics(null),
      warnings,
      error: "Не найдено ни одной строки с корректными таймингами",
      lineCount: 0,
      wordCount: 0,
    };
  }

  const lines = buildLinesFromRecords(records);
  const doc = normalizeLyrics({ version: LYRICS_VERSION, lines });
  return {
    doc,
    warnings,
    lineCount: doc.lines.length,
    wordCount: doc.lines.reduce((count, line) => count + line.words.length, 0),
  };
}

export function previewCsv(
  text: string,
  options: {
    mapping?: CsvMapping;
    fps?: number;
    delimiter?: string;
    hasHeader?: boolean;
  } = {},
): CsvPreview {
  const fps = options.fps ?? 30;
  const source = cleanText(text);
  const delimiter =
    options.mapping?.delimiter || options.delimiter || detectDelimiter(source);
  const rawRows = parseCsvRows(source, delimiter);
  const fallbackHeader = options.mapping?.hasHeader ?? options.hasHeader ?? true;
  if (rawRows.length === 0) {
    return {
      ok: false,
      delimiter,
      hasHeader: fallbackHeader,
      headers: [],
      sampleRows: [],
      mapping: { delimiter, hasHeader: fallbackHeader, roles: [] },
      lineCount: 0,
      wordCount: 0,
      sampleLines: [],
      warnings: [],
      error: "Файл пуст",
    };
  }
  const hasHeader =
    options.mapping?.hasHeader ?? options.hasHeader ?? detectHasHeader(rawRows[0]);
  const normalized = normalizeColumns(rawRows);
  const columnCount = normalized[0]?.length ?? 0;
  const headers = hasHeader
    ? normalized[0].map((cell, index) => cell.trim() || `Колонка ${index + 1}`)
    : Array.from({ length: columnCount }, (_, index) => `Колонка ${index + 1}`);
  const dataRows = hasHeader ? normalized.slice(1) : normalized;
  let roles: CsvRole[];
  if (options.mapping) {
    roles = Array.from({ length: columnCount }, (_, index) => {
      const role = options.mapping?.roles[index] ?? "ignore";
      return role;
    });
  } else {
    roles = detectRoles(headers, dataRows, hasHeader);
  }
  const mapping: CsvMapping = { delimiter, hasHeader, roles };
  const built = buildCsvDoc(normalized, mapping, fps);
  return {
    ok: !built.error,
    delimiter,
    hasHeader,
    headers,
    sampleRows: dataRows.slice(0, 6),
    mapping,
    lineCount: built.lineCount,
    wordCount: built.wordCount,
    sampleLines: built.doc.lines.slice(0, 4).map((line) => ({
      text: line.text,
      start: line.start,
      end: line.end,
      words: line.words.length,
    })),
    warnings: built.warnings,
    error: built.error,
  };
}

export function applyCsvMapping(
  text: string,
  mapping: CsvMapping,
  fps = 30,
): ParseResult {
  const rawRows = parseCsvRows(cleanText(text), mapping.delimiter);
  if (rawRows.length === 0) {
    return { ok: false, format: "csv", error: "Файл пуст", warnings: [] };
  }
  const normalized = normalizeColumns(rawRows);
  const built = buildCsvDoc(normalized, mapping, fps);
  if (built.error) {
    return { ok: false, format: "csv", error: built.error, warnings: built.warnings };
  }
  return { ok: true, format: "csv", doc: built.doc, warnings: built.warnings };
}

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

function cellText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseJsonLines(data: unknown, warnings: string[]): LyricsDoc | string {
  const warn = (message: string) => {
    if (warnings.length < MAX_WARNINGS) {
      warnings.push(message);
    }
  };
  let rawLines: unknown[];
  let language: string | undefined;
  if (Array.isArray(data)) {
    rawLines = data;
  } else if (data && typeof data === "object") {
    const object = data as Record<string, unknown>;
    if (typeof object.language === "string" && object.language.trim()) {
      language = object.language.trim();
    }
    if (Array.isArray(object.lines)) {
      rawLines = object.lines;
    } else if (Array.isArray(object.words)) {
      rawLines = object.words as unknown[];
      // A bare word list: convert through the shared word grouping.
      const records: RawRow[] = [];
      for (const entry of rawLines) {
        if (!entry || typeof entry !== "object") {
          continue;
        }
        const value = entry as Record<string, unknown>;
        const start = parseLyricTime(value.start ?? value.begin);
        const end = parseLyricTime(value.end ?? value.finish);
        const word = cellText(value.word) || cellText(value.text);
        if (!word || start === null || end === null) {
          warn("Пропущено слово с некорректными данными");
          continue;
        }
        records.push({
          word,
          start,
          end: Math.max(start, end),
          key: value.line !== undefined ? String(value.line) : undefined,
          hasKey: value.line !== undefined,
        });
      }
      if (records.length === 0) {
        return "Не удалось найти корректные слова с таймингами";
      }
      const lines = buildLinesFromRecords(records);
      return finalizeDoc(lines, language);
    } else {
      return "В JSON не найден массив lines";
    }
  } else {
    return "JSON должен содержать объект или массив строк";
  }

  if (rawLines.length === 0) {
    return "Файл не содержит строк с таймингами";
  }

  const objects = rawLines.filter(
    (item): item is Record<string, unknown> => !!item && typeof item === "object",
  );
  if (objects.length === 0) {
    return "Файл не содержит строк с таймингами";
  }

  const looksLikeLines = objects.some((item) => Array.isArray(item.words));
  const looksLikeWordRows =
    !looksLikeLines &&
    objects.some((item) => item.word !== undefined || item.line !== undefined);

  if (looksLikeWordRows) {
    const records: RawRow[] = [];
    objects.forEach((item, index) => {
      const start = parseLyricTime(item.start ?? item.begin);
      const end = parseLyricTime(item.end ?? item.finish);
      const word = cellText(item.word) || cellText(item.text);
      if (!word || start === null || end === null) {
        warn(`Слово ${index + 1}: некорректные данные — пропущено`);
        return;
      }
      records.push({
        word,
        text: cellText(item.lineText) || undefined,
        start,
        end: Math.max(start, end),
        key: item.line !== undefined ? String(item.line) : undefined,
        hasKey: item.line !== undefined,
      });
    });
    if (records.length === 0) {
      return "Не удалось найти корректные слова с таймингами";
    }
    return finalizeDoc(buildLinesFromRecords(records), language);
  }

  const lines: LyricLine[] = [];
  objects.forEach((item, index) => {
    const lineText =
      typeof item.text === "string"
        ? item.text
        : typeof item.line === "string"
          ? item.line
          : "";
    const wordsRaw = Array.isArray(item.words) ? item.words : [];
    const words: LyricWord[] = [];
    for (const rawWord of wordsRaw) {
      if (!rawWord || typeof rawWord !== "object") {
        continue;
      }
      const value = rawWord as Record<string, unknown>;
      const text = cellText(value.text) || cellText(value.word);
      const start = parseLyricTime(value.start ?? value.begin);
      const endRaw = parseLyricTime(value.end ?? value.finish);
      if (!text || start === null || endRaw === null) {
        warn(`Строка ${index + 1}: слово с некорректными данными пропущено`);
        continue;
      }
      let end = endRaw;
      if (end < start) {
        warn(`Строка ${index + 1}: конец слова раньше начала — исправлено`);
        end = start;
      }
      words.push({
        id: typeof value.id === "string" ? value.id : `import-w-${index}-${words.length}`,
        text,
        start,
        end,
      });
    }

    if (words.length === 0) {
      const startRaw = parseLyricTime(item.start ?? item.begin);
      const endRaw = parseLyricTime(item.end ?? item.finish);
      if (startRaw === null || endRaw === null) {
        warn(`Строка ${index + 1}: нет слов и корректного времени — пропущена`);
        return;
      }
      const end = Math.max(startRaw, endRaw);
      words.push({
        id: `import-w-${index}-0`,
        text: lineText,
        start: startRaw,
        end,
      });
    }

    const line = createLyricLine({
      id: typeof item.id === "string" ? item.id : `import-line-${index}`,
      text: lineText || undefined,
      start: words[0].start,
      end: words.reduce((max, word) => Math.max(max, word.end), 0),
      words,
    });
    lines.push(line);
  });

  if (lines.length === 0) {
    return "Не удалось найти корректные строки с таймингами";
  }
  return finalizeDoc(lines, language);
}

function finalizeDoc(
  lines: LyricLine[],
  language?: string,
): LyricsDoc {
  return normalizeLyrics({
    version: LYRICS_VERSION,
    ...(language ? { language } : {}),
    lines,
  });
}

// ---------------------------------------------------------------------------
// LRC
// ---------------------------------------------------------------------------

function parseLrcStamp(minutes: string, seconds: string, fraction?: string): number {
  const mins = Number(minutes);
  const secs = Number(seconds);
  let ms = 0;
  if (fraction) {
    ms = Number(fraction.padEnd(3, "0").slice(0, 3));
  }
  return roundMs(mins * 60 + secs + ms / 1000);
}

function parseLrc(text: string): ParseResult {
  const source = cleanText(text);
  const warnings: string[] = [];
  const warn = (message: string) => {
    if (warnings.length < MAX_WARNINGS) {
      warnings.push(message);
    }
  };
  let offsetMs = 0;
  const entries: { time: number; text: string; words?: LyricWord[] }[] = [];
  const stampPattern = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;

  for (const rawLine of source.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) {
      continue;
    }
    const offsetMatch = /^\[offset:([+-]?\d+)\]$/i.exec(line);
    if (offsetMatch) {
      const parsed = Number(offsetMatch[1]);
      if (Number.isFinite(parsed)) {
        offsetMs = parsed;
      }
      continue;
    }
    const times: number[] = [];
    while (line.startsWith("[")) {
      const match = stampPattern.exec(line);
      if (!match) {
        break;
      }
      times.push(parseLrcStamp(match[1], match[2], match[3]));
      line = line.slice(match[0].length).trimStart();
    }
    if (times.length === 0) {
      continue;
    }
    if (!line) {
      continue;
    }

    // Enhanced LRC word tags: <mm:ss.xx>word ...
    const enhancedPattern = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
    const tags: { index: number; end: number; time: number }[] = [];
    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = enhancedPattern.exec(line)) !== null) {
      tags.push({
        index: tagMatch.index,
        end: tagMatch.index + tagMatch[0].length,
        time: parseLrcStamp(tagMatch[1], tagMatch[2], tagMatch[3]),
      });
    }
    if (tags.length > 0) {
      const words: LyricWord[] = [];
      for (let index = 0; index < tags.length; index += 1) {
        const tag = tags[index];
        const next = tags[index + 1];
        const wordText = line.slice(tag.end, next ? next.index : line.length).trim();
        if (!wordText) {
          continue;
        }
        const start = Math.max(0, roundMs(tag.time - offsetMs / 1000));
        const endRaw = next ? Math.max(0, roundMs(next.time - offsetMs / 1000)) : roundMs(start + 0.4);
        words.push({
          id: `import-w-${entries.length}-${words.length}`,
          text: wordText,
          start,
          end: Math.max(start, endRaw),
        });
      }
      if (words.length > 0) {
        const time = Math.max(0, roundMs(times[0] - offsetMs / 1000));
        entries.push({ time, text: words.map((word) => word.text).join(" "), words });
      }
      continue;
    }

    for (const stamp of times) {
      entries.push({
        time: Math.max(0, roundMs(stamp - offsetMs / 1000)),
        text: line,
      });
    }
  }

  if (entries.length === 0) {
    return {
      ok: false,
      format: "lrc",
      error: "В LRC не найдено строк с таймкодами",
      warnings,
    };
  }

  entries.sort((a, b) => a.time - b.time);
  const lines: LyricLine[] = entries.map((entry, index) => {
    if (entry.words && entry.words.length > 0) {
      const line = createLyricLine({
        id: `import-line-${index}`,
        text: entry.text,
        start: entry.words[0].start,
        end: entry.words.reduce((max, word) => Math.max(max, word.end), 0),
        words: entry.words.map((word, wordIndex) => ({
          ...word,
          id: `import-w-${index}-${wordIndex}`,
        })),
      });
      return line;
    }
    const next = entries[index + 1];
    let end: number;
    if (next && next.time > entry.time) {
      end = next.time;
    } else if (next) {
      end = roundMs(entry.time + 0.5);
    } else {
      end = roundMs(entry.time + 2);
    }
    const line = createLyricLine({
      id: `import-line-${index}`,
      text: entry.text,
      start: entry.time,
      end,
      words: [
        {
          id: `import-w-${index}-0`,
          text: entry.text,
          start: entry.time,
          end,
        },
      ],
    });
    return line;
  });

  if (warnings.length === 0 && entries.some((entry) => !entry.text.trim())) {
    warn("Пропущены строки без текста");
  }
  return { ok: true, format: "lrc", doc: finalizeDoc(lines), warnings };
}

// ---------------------------------------------------------------------------
// SRT
// ---------------------------------------------------------------------------

function parseSrtStamp(hours: string, minutes: string, seconds: string, fraction: string): number {
  const h = Number(hours);
  const m = Number(minutes);
  const s = Number(seconds);
  const ms = Number(fraction.padEnd(3, "0").slice(0, 3));
  return roundMs(h * 3600 + m * 60 + s + ms / 1000);
}

/**
 * Removes SRT formatting tags (`<i>`, `<b>`, `<font ...>`) without regex
 * replacement. Scans once and drops every angle-bracketed segment plus any
 * stray `<` / `>` characters, so malformed or nested markup cannot survive.
 */
function stripSrtTags(value: string): string {
  let result = "";
  let inTag = false;
  for (const char of value) {
    if (char === "<") {
      inTag = true;
    } else if (char === ">") {
      inTag = false;
    } else if (!inTag) {
      result += char;
    }
  }
  return result.trim();
}

function parseSrt(text: string): ParseResult {
  const source = cleanText(text).replace(/\r\n/g, "\n");
  const warnings: string[] = [];
  const warn = (message: string) => {
    if (warnings.length < MAX_WARNINGS) {
      warnings.push(message);
    }
  };
  const blocks = source.split(/\n\s*\n/);
  const timingPattern =
    /^(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})/;
  const lines: LyricLine[] = [];

  for (const block of blocks) {
    const rawLines = block
      .split("\n")
      .map((line) => line.trimEnd())
      .filter((line) => line.trim() !== "");
    if (rawLines.length === 0) {
      continue;
    }
    const timingIndex = rawLines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) {
      warn("Пропущен блок SRT без таймкода");
      continue;
    }
    const match = timingPattern.exec(rawLines[timingIndex].trim());
    if (!match) {
      warn("Пропущен блок SRT с некорректным таймкодом");
      continue;
    }
    const start = parseSrtStamp(match[1], match[2], match[3], match[4]);
    let end = parseSrtStamp(match[5], match[6], match[7], match[8]);
    if (end < start) {
      warn("В блоке SRT конец раньше начала — исправлено");
      end = start;
    }
    const text = stripSrtTags(rawLines.slice(timingIndex + 1).join(" "));
    if (!text) {
      warn("Пропущен пустой блок SRT");
      continue;
    }
    const line = createLyricLine({
      id: `import-line-${lines.length}`,
      text,
      start,
      end,
      words: [
        {
          id: `import-w-${lines.length}-0`,
          text,
          start,
          end,
        },
      ],
    });
    lines.push(line);
  }

  if (lines.length === 0) {
    return {
      ok: false,
      format: "srt",
      error: "В SRT не найдено корректных субтитров",
      warnings,
    };
  }
  return { ok: true, format: "srt", doc: finalizeDoc(lines), warnings };
}

// ---------------------------------------------------------------------------
// Format detection and legacy migration
// ---------------------------------------------------------------------------

export function detectFormat(text: string, fileName?: string): ImportFormat | null {
  const lower = (fileName ?? "").toLowerCase();
  if (lower.endsWith(".json")) {
    return "json";
  }
  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) {
    return "csv";
  }
  if (lower.endsWith(".lrc")) {
    return "lrc";
  }
  if (lower.endsWith(".srt")) {
    return "srt";
  }
  const trimmed = cleanText(text).trim();
  if (!trimmed) {
    return null;
  }
  if (/^\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(trimmed)) {
    // Could still be a JSON array of timestamps? Those are not valid lyrics;
    // bracket timecodes are LRC.
    if (!trimmed.startsWith("[{")) {
      return "lrc";
    }
  }
  if (trimmed.includes("-->")) {
    return "srt";
  }
  if (/^\[[a-z]+:/i.test(trimmed)) {
    return "lrc";
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return "json";
  }
  return "csv";
}

export function parseLyricsText(
  text: string,
  options: { fileName?: string; fps?: number; mapping?: CsvMapping } = {},
): ParseResult {
  const fps = options.fps ?? 30;
  if (!cleanText(text).trim()) {
    return { ok: false, format: null, error: "Текст пуст", warnings: [] };
  }
  const format = detectFormat(text, options.fileName);
  if (format === null) {
    return { ok: false, format: null, error: "Не удалось определить формат", warnings: [] };
  }
  if (format === "csv") {
    if (options.mapping) {
      return applyCsvMapping(text, options.mapping, fps);
    }
    const preview = previewCsv(text, { fps });
    if (!preview.ok) {
      return {
        ok: false,
        format: "csv",
        error: preview.error ?? "Не удалось разобрать CSV",
        warnings: preview.warnings,
      };
    }
    return applyCsvMapping(text, preview.mapping, fps);
  }
  if (format === "lrc") {
    return parseLrc(text);
  }
  if (format === "srt") {
    return parseSrt(text);
  }
  if (format === "json") {
    let data: unknown;
    try {
      data = JSON.parse(cleanText(text));
    } catch (error) {
      return {
        ok: false,
        format: "json",
        error: `Некорректный JSON: ${error instanceof Error ? error.message : String(error)}`,
        warnings: [],
      };
    }
    const warnings: string[] = [];
    const result = parseJsonLines(data, warnings);
    if (typeof result === "string") {
      return { ok: false, format: "json", error: result, warnings };
    }
    return { ok: true, format: "json", doc: result, warnings };
  }
  return { ok: false, format: null, error: "Неподдерживаемый формат", warnings: [] };
}

/**
 * Migrate the old Stage 1 `timings` block saved by TimingsDialog so opening a
 * project created before Stage 5 does not lose lyric text or word timings.
 */
export function fromLegacyTimings(raw: unknown): LyricsDoc | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const object = raw as Record<string, unknown>;
  if (!Array.isArray(object.lines)) {
    return null;
  }
  const rawLines: Record<string, unknown>[] = [];
  for (const item of object.lines) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const line = item as Record<string, unknown>;
    const rawWords = Array.isArray(line.words) ? line.words : [];
    const words = rawWords
      .map((entry) => {
        if (!entry || typeof entry !== "object") {
          return null;
        }
        const value = entry as Record<string, unknown>;
        const start = parseLyricTime(value.start);
        const end = parseLyricTime(value.end);
        const text = cellText(value.text) || cellText(value.word);
        if (!text || start === null || end === null) {
          return null;
        }
        return {
          id: typeof value.id === "string" ? value.id : undefined,
          text,
          start,
          end: Math.max(start, end),
        };
      })
      .filter((word): word is NonNullable<typeof word> => word !== null);
    if (words.length === 0) {
      continue;
    }
    rawLines.push({
      id: typeof line.id === "string" ? line.id : undefined,
      text: typeof line.text === "string" ? line.text : lineWordText(
        words.map((word) => ({ ...word, id: word.id ?? "w" })),
      ),
      words,
    });
  }
  if (rawLines.length === 0) {
    return null;
  }
  return finalizeDoc(
    rawLines.map((line, index) => {
      const words = (line.words as { id?: string; text: string; start: number; end: number }[]).map(
        (word, wordIndex) => ({
          id: word.id ?? `legacy-w-${index}-${wordIndex}`,
          text: word.text,
          start: word.start,
          end: word.end,
        }),
      );
      return createLyricLine({
        id: typeof line.id === "string" ? line.id : `legacy-line-${index}`,
        text: typeof line.text === "string" ? line.text : undefined,
        start: words[0].start,
        end: words.reduce((max, word) => Math.max(max, word.end), 0),
        words,
      });
    }),
  );
}

export const JSON_EXAMPLE = JSON.stringify(
  {
    version: 1,
    language: "ru",
    lines: [
      {
        text: "Я так хочу",
        start: 12.48,
        end: 14.02,
        words: [
          { text: "Я", start: 12.48, end: 12.64 },
          { text: "так", start: 12.64, end: 13.1 },
          { text: "хочу", start: 13.1, end: 14.02 },
        ],
      },
      {
        text: "Бегать по краю",
        start: 14.3,
        end: 15.9,
        words: [
          { text: "Бегать", start: 14.3, end: 14.98 },
          { text: "по", start: 14.98, end: 15.18 },
          { text: "краю", start: 15.18, end: 15.9 },
        ],
      },
    ],
  },
  null,
  2,
);
