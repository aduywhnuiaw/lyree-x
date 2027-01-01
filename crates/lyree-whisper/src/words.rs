use crate::types::{
    ByteToken, RawSegment, RawToken, RawTranscript, TimingLine, TimingResult, TimingSource,
    TimingWord,
};

/// Confidence assigned to words reconstructed from segment text when Whisper
/// produced no token timestamps.
pub const FALLBACK_WORD_CONFIDENCE: f32 = 0.3;

/// Lowercases, strips punctuation and folds `ё` to `е` for matching lyrics
/// against Whisper output.
pub fn normalize_word(text: &str) -> String {
    let mut normalized = String::with_capacity(text.len());
    for ch in text.chars().flat_map(char::to_lowercase) {
        if ch.is_alphanumeric() {
            normalized.push(if ch == 'ё' { 'е' } else { ch });
        }
    }
    normalized
}

fn is_ascii_whitespace(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c)
}

/// True when the bytes decode to valid UTF-8 and contain no letters/digits
/// (punctuation, symbols, dashes).
fn is_punctuation_only(bytes: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    !text.is_empty() && text.chars().all(|ch| !ch.is_alphanumeric())
}

struct WordAccumulator {
    bytes: Vec<u8>,
    start: f64,
    end: f64,
    confidence_sum: f64,
    confidence_count: u32,
}

impl WordAccumulator {
    fn new(token: &ByteToken) -> Self {
        Self {
            bytes: Vec::new(),
            start: token.start,
            end: token.end,
            confidence_sum: 0.0,
            confidence_count: 0,
        }
    }

    fn push(&mut self, bytes: &[u8], token: &ByteToken) {
        self.bytes.extend_from_slice(bytes);
        self.end = self.end.max(token.end);
        self.start = self.start.min(token.start);
        self.confidence_sum += f64::from(token.confidence.clamp(0.0, 1.0));
        self.confidence_count += 1;
    }

    fn finish(self) -> Option<TimingWord> {
        let text = String::from_utf8_lossy(&self.bytes).trim().to_string();
        if text.is_empty() {
            return None;
        }
        let confidence = if self.confidence_count == 0 {
            0.0
        } else {
            (self.confidence_sum / f64::from(self.confidence_count)).clamp(0.0, 1.0) as f32
        };
        Some(TimingWord::new(
            text,
            self.start.max(0.0),
            self.end.max(self.start).max(0.0),
            confidence,
            TimingSource::Whisper,
        ))
    }
}

fn flush_word(current: &mut Option<WordAccumulator>, words: &mut Vec<TimingWord>) {
    if let Some(accumulator) = current.take() {
        if let Some(word) = accumulator.finish() {
            words.push(word);
        }
    }
}

/// Groups byte-level Whisper tokens into words.
///
/// Rules:
/// - a token starting with whitespace starts a new word;
/// - whitespace-only tokens act as separators;
/// - punctuation-only tokens attach to the previous word (or start one);
/// - sub-word tokens without leading whitespace extend the current word;
/// - a word's confidence is the mean probability of its tokens.
pub fn group_byte_tokens(tokens: &[ByteToken]) -> Vec<TimingWord> {
    let mut words: Vec<TimingWord> = Vec::new();
    let mut current: Option<WordAccumulator> = None;

    for token in tokens {
        if token.bytes.is_empty() {
            continue;
        }
        if token.bytes.iter().all(|byte| is_ascii_whitespace(*byte)) {
            flush_word(&mut current, &mut words);
            continue;
        }

        let trimmed = trim_ascii_whitespace(&token.bytes);
        if token_starts_with_space(token) && is_punctuation_only(trimmed) {
            if let Some(accumulator) = current.as_mut() {
                // Punctuation separated by a space still belongs to the
                // previous word (e.g. "Да" + " —" -> "Да —").
                if is_dash_like(trimmed) && !accumulator.bytes.is_empty() {
                    accumulator.push(b" ", token);
                }
                accumulator.push(trimmed, token);
                continue;
            }
        }

        let mut index = 0;
        let length = token.bytes.len();
        while index < length {
            let mut end = index;
            while end < length && !is_ascii_whitespace(token.bytes[end]) {
                end += 1;
            }
            if end == index {
                // Whitespace run: boundary between words.
                flush_word(&mut current, &mut words);
                while index < length && is_ascii_whitespace(token.bytes[index]) {
                    index += 1;
                }
                continue;
            }

            let piece = &token.bytes[index..end];
            let boundary_before = index > 0 || token_starts_with_space(token);
            if is_punctuation_only(piece) {
                // Attach punctuation to the previous word unless it starts a word.
                if current.is_none() {
                    current = Some(WordAccumulator::new(token));
                }
                if let Some(accumulator) = current.as_mut() {
                    accumulator.push(piece, token);
                }
            } else {
                if boundary_before {
                    flush_word(&mut current, &mut words);
                }
                if current.is_none() {
                    current = Some(WordAccumulator::new(token));
                }
                if let Some(accumulator) = current.as_mut() {
                    accumulator.push(piece, token);
                }
            }
            index = end;
        }
    }

    flush_word(&mut current, &mut words);
    words
}

fn trim_ascii_whitespace(bytes: &[u8]) -> &[u8] {
    let start = bytes
        .iter()
        .position(|byte| !is_ascii_whitespace(*byte))
        .unwrap_or(bytes.len());
    let end = bytes
        .iter()
        .rposition(|byte| !is_ascii_whitespace(*byte))
        .map(|index| index + 1)
        .unwrap_or(start);
    &bytes[start..end]
}

fn is_dash_like(bytes: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    !text.is_empty() && text.chars().all(|ch| matches!(ch, '-' | '–' | '—'))
}

fn token_starts_with_space(token: &ByteToken) -> bool {
    token
        .bytes
        .first()
        .is_some_and(|byte| is_ascii_whitespace(*byte))
}

/// Convenience wrapper over [`group_byte_tokens`] for string tokens.
pub fn group_tokens(tokens: &[RawToken]) -> Vec<TimingWord> {
    let byte_tokens: Vec<ByteToken> = tokens
        .iter()
        .map(|token| ByteToken {
            bytes: token.text.as_bytes().to_vec(),
            start: token.start,
            end: token.end,
            confidence: token.confidence,
        })
        .collect();
    group_byte_tokens(&byte_tokens)
}

fn distribute_span(words: &mut [TimingWord], start: f64, end: f64) {
    if words.is_empty() {
        return;
    }
    let start = start.max(0.0);
    let end = end.max(start);
    let span = end - start;
    let count = words.len();
    let total_weight: f64 = words
        .iter()
        .map(|word| (word.text.chars().count().max(1)) as f64)
        .sum();
    let mut cursor = start;
    for (index, word) in words.iter_mut().enumerate() {
        let weight = (word.text.chars().count().max(1)) as f64;
        let word_end = if index + 1 == count {
            end
        } else {
            cursor + span * weight / total_weight
        };
        word.start = cursor;
        word.end = word_end.max(cursor);
        cursor = word.end;
    }
}

/// Re-distributes words evenly (weighted by character count) across a span.
/// Used when token timestamps are missing or fall back to segment text.
pub fn redistribute_words(words: &mut [TimingWord], start: f64, end: f64) {
    distribute_span(words, start, end);
}

/// Splits segment text into words and spreads them across the segment.
pub fn fallback_words_from_segment(
    text: &str,
    start: f64,
    end: f64,
    confidence: f32,
) -> Vec<TimingWord> {
    let tokens: Vec<&str> = text.split_whitespace().collect();
    if tokens.is_empty() {
        return Vec::new();
    }
    let mut words: Vec<TimingWord> = tokens
        .iter()
        .map(|token| {
            TimingWord::new(
                (*token).to_string(),
                start.max(0.0),
                start.max(0.0),
                confidence,
                TimingSource::Whisper,
            )
        })
        .collect();
    distribute_span(&mut words, start, end);
    words
}

/// Rebuilds usable word timings for a segment (falls back to segment text
/// when token words are missing, and fixes all-zero token timestamps).
pub fn segment_words(segment: &RawSegment) -> Vec<TimingWord> {
    let seg_start = if segment.start.is_finite() {
        segment.start.max(0.0)
    } else {
        0.0
    };
    let seg_end = if segment.end.is_finite() {
        segment.end.max(seg_start)
    } else {
        seg_start
    };

    let mut words: Vec<TimingWord> = segment
        .words
        .iter()
        .filter(|word| !word.text.trim().is_empty())
        .map(|word| {
            let mut word = word.clone();
            if !word.start.is_finite() || word.start < 0.0 {
                word.start = seg_start;
            }
            if !word.end.is_finite() || word.end < word.start {
                word.end = word.start;
            }
            word.confidence = word.confidence.clamp(0.0, 1.0);
            word
        })
        .collect();

    if words.is_empty() {
        return fallback_words_from_segment(
            &segment.text,
            seg_start,
            seg_end,
            FALLBACK_WORD_CONFIDENCE,
        );
    }

    if words.iter().all(|word| word.end <= word.start) {
        redistribute_words(&mut words, seg_start, seg_end);
    }

    words.sort_by(|left, right| {
        left.start
            .partial_cmp(&right.start)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    words
}

/// Mean confidence of a word list, clamped to `0..=1`.
pub fn mean_confidence(words: &[TimingWord]) -> f32 {
    if words.is_empty() {
        return 0.0;
    }
    let sum: f64 = words
        .iter()
        .map(|word| f64::from(word.confidence.clamp(0.0, 1.0)))
        .sum();
    (sum / words.len() as f64).clamp(0.0, 1.0) as f32
}

/// Converts a raw Whisper transcript into timing lines without lyrics.
pub fn segments_to_result(raw: &RawTranscript) -> TimingResult {
    let mut lines: Vec<TimingLine> = Vec::new();
    for segment in &raw.segments {
        let words = segment_words(segment);
        if words.is_empty() {
            continue;
        }
        let start = words[0].start;
        let end = words
            .iter()
            .map(|word| word.end)
            .fold(start, f64::max)
            .max(start);
        let confidence = mean_confidence(&words);
        let text = if segment.text.trim().is_empty() {
            words
                .iter()
                .map(|word| word.text.as_str())
                .collect::<Vec<_>>()
                .join(" ")
        } else {
            collapse_whitespace(&segment.text)
        };
        lines.push(TimingLine {
            text,
            start,
            end,
            confidence,
            words,
        });
    }
    TimingResult::new(raw.language.clone(), lines)
}

pub fn collapse_whitespace(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{TimingSource, TIMINGS_VERSION};

    fn token(text: &str, start: f64, end: f64, confidence: f32) -> RawToken {
        RawToken {
            text: text.to_string(),
            start,
            end,
            confidence,
        }
    }

    #[test]
    fn normalizes_case_punctuation_and_yo() {
        assert_eq!(normalize_word("Ёлка,"), "елка");
        assert_eq!(normalize_word("зелёная!"), "зеленая");
        assert_eq!(normalize_word("  Hello—WORLD  "), "helloworld");
        assert_eq!(normalize_word("???"), "");
    }

    #[test]
    fn groups_subwords_spaces_and_punctuation_into_words() {
        let tokens = vec![
            token(" При", 0.0, 0.2, 0.9),
            token("вет", 0.2, 0.4, 0.7),
            token(",", 0.4, 0.4, 0.8),
            token(" ми", 0.4, 0.7, 0.6),
            token("р", 0.7, 0.9, 0.8),
            token("!", 0.9, 0.9, 0.5),
        ];
        let words = group_tokens(&tokens);
        let texts: Vec<&str> = words.iter().map(|word| word.text.as_str()).collect();
        assert_eq!(texts, vec!["Привет,", "мир!"]);
        assert!((words[0].start - 0.0).abs() < 1e-9);
        assert!((words[0].end - 0.4).abs() < 1e-9);
        assert!((words[0].confidence - 0.8).abs() < 1e-5);
        assert!((words[1].start - 0.4).abs() < 1e-9);
        assert!((words[1].end - 0.9).abs() < 1e-9);
        assert!((words[1].confidence - (0.6 + 0.8 + 0.5) / 3.0).abs() < 1e-5);
        assert!(words
            .iter()
            .all(|word| word.source == TimingSource::Whisper));
    }

    #[test]
    fn joins_split_multibyte_bytes_into_valid_text() {
        // "да" in UTF-8 is [D0 B4][D0 B0]; the first character is split
        // across two tokens and the second starts inside the next token.
        let bytes = vec![
            ByteToken {
                bytes: vec![0xd0],
                start: 0.0,
                end: 0.1,
                confidence: 0.9,
            },
            ByteToken {
                bytes: vec![0xb4, b' ', 0xd0],
                start: 0.1,
                end: 0.2,
                confidence: 0.9,
            },
            ByteToken {
                bytes: vec![0xb0],
                start: 0.2,
                end: 0.3,
                confidence: 0.9,
            },
        ];
        let words = group_byte_tokens(&bytes);
        let texts: Vec<&str> = words.iter().map(|word| word.text.as_str()).collect();
        assert_eq!(texts, vec!["д", "а"]);
    }

    #[test]
    fn standalone_punctuation_does_not_create_extra_word() {
        let tokens = vec![
            token(" Да", 0.0, 0.3, 0.8),
            token(" —", 0.3, 0.4, 0.8),
            token(" нет", 0.4, 0.8, 0.8),
        ];
        let words = group_tokens(&tokens);
        let texts: Vec<&str> = words.iter().map(|word| word.text.as_str()).collect();
        assert_eq!(texts, vec!["Да —", "нет"]);
    }

    #[test]
    fn fallback_spreads_segment_text_by_character_weight() {
        let words = fallback_words_from_segment("раз два", 2.0, 4.0, 0.3);
        assert_eq!(words.len(), 2);
        assert!((words[0].start - 2.0).abs() < 1e-9);
        assert!((words[1].end - 4.0).abs() < 1e-9);
        // "раз" is 3 chars, "два" is 3 chars -> split in half.
        assert!((words[0].end - 3.0).abs() < 1e-9);
        assert!(words
            .iter()
            .all(|word| (word.confidence - 0.3).abs() < 1e-6));
    }

    #[test]
    fn segment_words_repairs_zero_timestamps_and_empty_words() {
        let segment = RawSegment {
            text: "один два".to_string(),
            start: 1.0,
            end: 3.0,
            words: vec![
                TimingWord::new("раз", 0.0, 0.0, 0.7, TimingSource::Whisper),
                TimingWord::new("два", 0.0, 0.0, 0.7, TimingSource::Whisper),
            ],
        };
        let words = segment_words(&segment);
        assert_eq!(words.len(), 2);
        assert!((words[0].start - 1.0).abs() < 1e-9);
        assert!((words[0].end - 2.0).abs() < 1e-9);
        assert!((words[1].start - 2.0).abs() < 1e-9);
        assert!((words[1].end - 3.0).abs() < 1e-9);

        let empty_words = RawSegment {
            text: "три четыре".to_string(),
            start: 4.0,
            end: 6.0,
            words: Vec::new(),
        };
        let words = segment_words(&empty_words);
        assert_eq!(words.len(), 2);
        assert!((words[0].start - 4.0).abs() < 1e-9);
        assert!((words[1].end - 6.0).abs() < 1e-9);
    }

    #[test]
    fn segments_to_result_builds_lines_with_mean_confidence() {
        let raw = RawTranscript::new(
            Some("ru".to_string()),
            10.0,
            vec![RawSegment {
                text: "  Привет,   мир! ".to_string(),
                start: 1.0,
                end: 2.0,
                words: vec![
                    TimingWord::new("Привет,", 1.0, 1.5, 0.9, TimingSource::Whisper),
                    TimingWord::new("мир!", 1.5, 2.0, 0.5, TimingSource::Whisper),
                ],
            }],
        );
        let result = segments_to_result(&raw);
        assert_eq!(result.version, TIMINGS_VERSION);
        assert_eq!(result.language.as_deref(), Some("ru"));
        assert_eq!(result.lines.len(), 1);
        let line = &result.lines[0];
        assert_eq!(line.text, "Привет, мир!");
        assert_eq!((line.start, line.end), (1.0, 2.0));
        assert!((line.confidence - 0.7).abs() < 1e-5);
        assert_eq!(line.words.len(), 2);
    }
}
