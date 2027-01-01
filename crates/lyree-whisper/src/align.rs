use crate::types::{
    RawTranscript, TimingLine, TimingResult, TimingSource, TimingWord, TIMINGS_VERSION,
};
use crate::words::{mean_confidence, normalize_word, segment_words, segments_to_result};

const MATCH_EXACT: f32 = 3.0;
const FUZZY_SCALE: f32 = 2.2;
const FUZZY_MIN: f32 = 0.55;
const MISMATCH: f32 = -0.5;
const GAP: f32 = -0.75;
/// Above this many DP cells the alignment falls back to proportional mapping
/// instead of allocating a huge traceback matrix (~1M words).
const MAX_ALIGN_CELLS: u64 = 16_000_000;

const DIR_STOP: u8 = 0;
const DIR_DIAGONAL: u8 = 1;
const DIR_UP: u8 = 2;
const DIR_LEFT: u8 = 3;

struct LyricWordDraft {
    text: String,
    normalized: String,
}

struct LyricLineDraft {
    text: String,
    words: Vec<usize>,
}

struct RawWord {
    normalized: String,
    start: f64,
    end: f64,
    confidence: f32,
}

struct AssignedWord {
    text: String,
    start: Option<f64>,
    end: Option<f64>,
    confidence: f32,
    source: TimingSource,
}

/// Turns raw Whisper output into a timing result. With non-empty `lyrics`
/// the output is aligned to those lyrics; otherwise raw Whisper lines are
/// returned as-is.
pub fn build_result(raw: &RawTranscript, lyrics: Option<&str>, duration: f64) -> TimingResult {
    match lyrics.map(str::trim).filter(|text| !text.is_empty()) {
        Some(lyrics) => align_lyrics(raw, lyrics, duration),
        None => segments_to_result(raw),
    }
}

/// Aligns provided lyrics to raw Whisper words.
///
/// - Lyric words get the timing of the Whisper word they align to (exact or
///   fuzzy), with confidence scaled by similarity and Whisper probability.
/// - Lyric words that do not match any Whisper word are filled by
///   interpolating between the nearest matched neighbours (or around the
///   line/segment bounds when there is no neighbour).
/// - Extra Whisper words that are not in the lyrics are ignored.
/// - Words aligned only by position to a different-sounding Whisper word are
///   marked `Substituted` with low confidence.
/// - Output text always follows the provided lyrics, never Whisper.
pub fn align_lyrics(raw: &RawTranscript, lyrics: &str, duration: f64) -> TimingResult {
    let (lyric_lines, lyric_words) = parse_lyrics(lyrics);
    if lyric_words.is_empty() {
        return TimingResult::new(raw.language.clone(), Vec::new());
    }

    let max_time = if duration.is_finite() && duration > 0.0 {
        duration
    } else {
        f64::INFINITY
    };
    let raw_words = flatten_raw_words(raw, max_time);
    let mapping = align_sequence(&lyric_words, &raw_words);

    let mut assigned: Vec<AssignedWord> = Vec::with_capacity(lyric_words.len());
    for (index, lyric) in lyric_words.iter().enumerate() {
        match mapping[index] {
            Some(raw_index) => {
                let raw_word = &raw_words[raw_index];
                let similarity = if lyric.normalized == raw_word.normalized {
                    1.0
                } else {
                    similarity_normalized(&lyric.normalized, &raw_word.normalized)
                };
                let (source, confidence) = if similarity >= FUZZY_MIN {
                    (
                        TimingSource::Aligned,
                        (raw_word.confidence * similarity).clamp(0.0, 1.0),
                    )
                } else {
                    (
                        TimingSource::Substituted,
                        (raw_word.confidence * similarity * 0.8).clamp(0.0, 1.0),
                    )
                };
                assigned.push(AssignedWord {
                    text: lyric.text.clone(),
                    start: Some(raw_word.start),
                    end: Some(raw_word.end),
                    confidence,
                    source,
                });
            }
            None => assigned.push(AssignedWord {
                text: lyric.text.clone(),
                start: None,
                end: None,
                confidence: 0.0,
                source: TimingSource::Interpolated,
            }),
        }
    }

    fill_missing_words(&mut assigned, duration, max_time);
    let timed = sanitize_words(assigned, max_time);

    let mut lines: Vec<TimingLine> = Vec::with_capacity(lyric_lines.len());
    for line in &lyric_lines {
        let words: Vec<TimingWord> = line
            .words
            .iter()
            .filter_map(|&index| timed.get(index).cloned())
            .collect();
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
        lines.push(TimingLine {
            text: line.text.clone(),
            start,
            end,
            confidence,
            words,
        });
    }

    TimingResult {
        version: TIMINGS_VERSION,
        language: raw.language.clone(),
        lines,
    }
}

fn parse_lyrics(lyrics: &str) -> (Vec<LyricLineDraft>, Vec<LyricWordDraft>) {
    let mut lines = Vec::new();
    let mut words = Vec::new();
    for raw_line in lyrics.lines() {
        // Pasted or imported lyric files often start with a UTF-8 BOM.
        let raw_line = raw_line.trim_start_matches('\u{feff}');
        let tokens: Vec<&str> = raw_line.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }
        let mut line_words = Vec::with_capacity(tokens.len());
        for token in &tokens {
            let index = words.len();
            words.push(LyricWordDraft {
                text: (*token).to_string(),
                normalized: normalize_word(token),
            });
            line_words.push(index);
        }
        lines.push(LyricLineDraft {
            text: tokens.join(" "),
            words: line_words,
        });
    }
    (lines, words)
}

fn flatten_raw_words(raw: &RawTranscript, max_time: f64) -> Vec<RawWord> {
    let mut words = Vec::new();
    for segment in &raw.segments {
        for word in segment_words(segment) {
            let normalized = normalize_word(&word.text);
            if normalized.is_empty() {
                continue;
            }
            let start = word.start.max(0.0).min(max_time);
            let end = word.end.max(word.start).max(0.0).min(max_time).max(start);
            words.push(RawWord {
                normalized,
                start,
                end,
                confidence: word.confidence.clamp(0.0, 1.0),
            });
        }
    }
    words.sort_by(|left, right| {
        left.start
            .partial_cmp(&right.start)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    words
}

fn pair_score(lyric: &str, raw: &str) -> f32 {
    if lyric.is_empty() || raw.is_empty() {
        return -2.0;
    }
    if lyric == raw {
        return MATCH_EXACT;
    }
    let similarity = similarity_normalized(lyric, raw);
    if similarity >= FUZZY_MIN {
        FUZZY_SCALE * similarity
    } else {
        MISMATCH
    }
}

/// Global Needleman-Wunsch alignment between lyric words and Whisper words.
/// Returns for every lyric word the index of the matched Whisper word.
fn align_sequence(lyrics: &[LyricWordDraft], raw: &[RawWord]) -> Vec<Option<usize>> {
    let n = lyrics.len();
    let m = raw.len();
    let mut mapping: Vec<Option<usize>> = vec![None; n];
    if n == 0 || m == 0 {
        return mapping;
    }

    let cells = (n as u64 + 1).saturating_mul(m as u64 + 1);
    if cells > MAX_ALIGN_CELLS {
        // Very large inputs: monotonic proportional mapping keeps order and
        // stays O(n + m); alignment quality is best-effort.
        if n >= m {
            for j in 0..m {
                mapping[j * n / m] = Some(j);
            }
        } else {
            for (i, slot) in mapping.iter_mut().enumerate() {
                *slot = Some(i * m / n);
            }
        }
        return mapping;
    }

    let cols = m + 1;
    let mut previous = vec![0.0_f32; cols];
    let mut current = vec![0.0_f32; cols];
    let mut trace = vec![DIR_STOP; (n + 1) * cols];

    for (j, slot) in previous.iter_mut().enumerate() {
        *slot = j as f32 * GAP;
        trace[j] = DIR_LEFT;
    }
    trace[0] = DIR_STOP;

    for i in 1..=n {
        current[0] = i as f32 * GAP;
        trace[i * cols] = DIR_UP;
        let lyric = &lyrics[i - 1].normalized;
        for j in 1..=m {
            let score = pair_score(lyric, &raw[j - 1].normalized);
            let diagonal = previous[j - 1] + score;
            let up = previous[j] + GAP;
            let left = current[j - 1] + GAP;
            let (best, direction) = if diagonal >= up && diagonal >= left {
                (diagonal, DIR_DIAGONAL)
            } else if up >= left {
                (up, DIR_UP)
            } else {
                (left, DIR_LEFT)
            };
            current[j] = best;
            trace[i * cols + j] = direction;
        }
        std::mem::swap(&mut previous, &mut current);
    }

    let mut i = n;
    let mut j = m;
    while i > 0 || j > 0 {
        match trace[i * cols + j] {
            DIR_DIAGONAL => {
                mapping[i - 1] = Some(j - 1);
                i -= 1;
                j -= 1;
            }
            DIR_UP => i -= 1,
            DIR_LEFT => j -= 1,
            _ => break,
        }
    }

    mapping
}

fn fill_missing_words(assigned: &mut [AssignedWord], duration: f64, max_time: f64) {
    let n = assigned.len();
    if n == 0 {
        return;
    }

    // Typical spoken word duration from matched anchors; used to avoid
    // stretching a missing leading/trailing run across the whole track.
    let mut durations: Vec<f64> = assigned
        .iter()
        .filter_map(|word| match (word.start, word.end) {
            (Some(start), Some(end)) if end - start > 0.01 => Some(end - start),
            _ => None,
        })
        .collect();
    let average_duration = if durations.is_empty() {
        0.45
    } else {
        durations
            .sort_by(|left, right| left.partial_cmp(right).unwrap_or(std::cmp::Ordering::Equal));
        (durations[durations.len() / 2]).clamp(0.15, 1.2)
    };

    let mut index = 0;
    while index < n {
        if assigned[index].start.is_some() {
            index += 1;
            continue;
        }
        let run_start = index;
        while index < n && assigned[index].start.is_none() {
            index += 1;
        }
        let run_end = index;
        let previous = (0..run_start).rev().find(|&k| assigned[k].start.is_some());
        let next = (run_end..n).find(|&k| assigned[k].start.is_some());
        let count = run_end - run_start;

        let (span_start, span_end) = match (previous, next) {
            (Some(previous), Some(next)) => {
                let previous_end = assigned[previous].end.unwrap_or(0.0).max(0.0);
                let next_start = assigned[next]
                    .start
                    .unwrap_or(previous_end)
                    .max(previous_end);
                (previous_end, next_start)
            }
            (None, Some(next)) => {
                let next_start = assigned[next].start.unwrap_or(0.0).max(0.0);
                let desired = count as f64 * average_duration * 1.5;
                ((next_start - desired.min(next_start)).max(0.0), next_start)
            }
            (Some(previous), None) => {
                let previous_end = assigned[previous].end.unwrap_or(0.0).max(0.0);
                let desired = count as f64 * average_duration * 1.5;
                let end = if max_time.is_finite() {
                    (previous_end + desired).min(max_time)
                } else {
                    previous_end + desired
                };
                (previous_end, end.max(previous_end))
            }
            (None, None) => {
                let end = if duration.is_finite() && duration > 0.0 {
                    duration
                } else {
                    0.0
                };
                (0.0, end)
            }
        };

        let confidence = match (previous, next) {
            (Some(previous), Some(next)) => {
                ((assigned[previous].confidence + assigned[next].confidence) * 0.5 * 0.25)
                    .clamp(0.05, 0.25)
            }
            (Some(previous), None) => (assigned[previous].confidence * 0.2).clamp(0.02, 0.2),
            (None, Some(next)) => (assigned[next].confidence * 0.2).clamp(0.02, 0.2),
            (None, None) => 0.0,
        };

        let span = (span_end - span_start).max(0.0);
        let weights: Vec<f64> = (run_start..run_end)
            .map(|k| assigned[k].text.chars().count().max(1) as f64)
            .collect();
        let total_weight: f64 = weights.iter().sum();
        let mut cursor = span_start;
        for (offset, k) in (run_start..run_end).enumerate() {
            let word_end = if offset + 1 == count {
                span_end
            } else {
                cursor + span * weights[offset] / total_weight
            };
            assigned[k].start = Some(cursor);
            assigned[k].end = Some(word_end.max(cursor));
            assigned[k].confidence = confidence;
            assigned[k].source = TimingSource::Interpolated;
            cursor = word_end;
        }
    }
}

fn sanitize_words(assigned: Vec<AssignedWord>, max_time: f64) -> Vec<TimingWord> {
    let mut previous_start = 0.0;
    let mut words = Vec::with_capacity(assigned.len());
    for word in assigned {
        let mut start = word.start.unwrap_or(previous_start);
        let mut end = word.end.unwrap_or(start);
        if !start.is_finite() {
            start = previous_start;
        }
        if !end.is_finite() {
            end = start;
        }
        if max_time.is_finite() {
            start = start.min(max_time);
            end = end.min(max_time);
        }
        start = start.max(0.0);
        if start < previous_start {
            start = previous_start;
        }
        if end < start {
            end = start;
        }
        previous_start = start;
        words.push(TimingWord::new(
            word.text,
            start,
            end,
            word.confidence,
            word.source,
        ));
    }
    words
}

fn similarity_normalized(left: &str, right: &str) -> f32 {
    if left == right {
        return if left.is_empty() { 0.0 } else { 1.0 };
    }
    let a: Vec<char> = left.chars().collect();
    let b: Vec<char> = right.chars().collect();
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let max_len = a.len().max(b.len());
    let mut previous: Vec<usize> = (0..=b.len()).collect();
    let mut current = vec![0usize; b.len() + 1];
    for (i, a_char) in a.iter().enumerate() {
        current[0] = i + 1;
        for (j, b_char) in b.iter().enumerate() {
            let cost = usize::from(a_char != b_char);
            let deletion = previous[j + 1] + 1;
            let insertion = current[j] + 1;
            let substitution = previous[j] + cost;
            current[j + 1] = deletion.min(insertion).min(substitution);
        }
        std::mem::swap(&mut previous, &mut current);
    }
    let distance = previous[b.len()];
    (1.0 - distance as f32 / max_len as f32).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::RawSegment;

    fn raw_from(words: &[(&str, f64, f64, f32)], duration: f64) -> RawTranscript {
        let segments = words
            .iter()
            .map(|(text, start, end, confidence)| RawSegment {
                text: (*text).to_string(),
                start: *start,
                end: *end,
                words: vec![TimingWord::new(
                    *text,
                    *start,
                    *end,
                    *confidence,
                    TimingSource::Whisper,
                )],
            })
            .collect();
        RawTranscript::new(Some("ru".to_string()), duration, segments)
    }

    fn assert_valid_times(result: &TimingResult, duration: f64) {
        let mut previous = 0.0;
        for line in &result.lines {
            for word in &line.words {
                assert!(word.start.is_finite());
                assert!(word.end.is_finite());
                assert!(word.start >= 0.0 && word.start <= duration + 1e-9);
                assert!(word.end >= word.start && word.end <= duration + 1e-9);
                assert!(word.start + 1e-9 >= previous);
                assert!(word.confidence >= 0.0 && word.confidence <= 1.0);
                previous = word.start;
            }
            assert!(line.end >= line.start);
        }
    }

    #[test]
    fn similarity_is_symmetric_and_bounded() {
        assert_eq!(similarity_normalized("хочу", "хочу"), 1.0);
        assert_eq!(similarity_normalized("", "a"), 0.0);
        let forward = similarity_normalized("хочу", "хочет");
        let backward = similarity_normalized("хочет", "хочу");
        assert!((forward - backward).abs() < 1e-6);
        assert!(forward >= FUZZY_MIN);
        assert!(similarity_normalized("кот", "собака") < FUZZY_MIN);
    }

    #[test]
    fn exact_lyrics_align_to_whisper_words() {
        let raw = raw_from(
            &[
                ("Я", 0.5, 0.7, 0.9),
                ("так", 0.7, 1.0, 0.8),
                ("хочу", 1.0, 1.6, 0.95),
            ],
            5.0,
        );
        let result = align_lyrics(&raw, "Я так хочу", 5.0);
        assert_eq!(result.version, TIMINGS_VERSION);
        assert_eq!(result.language.as_deref(), Some("ru"));
        assert_eq!(result.lines.len(), 1);
        let line = &result.lines[0];
        assert_eq!(line.text, "Я так хочу");
        assert_eq!(line.words.len(), 3);
        assert!(line
            .words
            .iter()
            .all(|word| word.source == TimingSource::Aligned));
        assert!((line.words[0].start - 0.5).abs() < 1e-9);
        assert!((line.words[2].end - 1.6).abs() < 1e-9);
        assert!((line.words[0].confidence - 0.9).abs() < 1e-5);
        assert!((line.words[2].confidence - 0.95).abs() < 1e-5);
        assert!((line.start - 0.5).abs() < 1e-9);
        assert!((line.end - 1.6).abs() < 1e-9);
    }

    #[test]
    fn normalizes_case_punctuation_and_yo() {
        let raw = raw_from(&[("Елка", 1.0, 1.4, 0.8), ("зеленая", 1.4, 2.0, 0.8)], 3.0);
        let result = align_lyrics(&raw, "Ёлка, зелёная!", 3.0);
        let line = &result.lines[0];
        assert_eq!(line.text, "Ёлка, зелёная!");
        assert_eq!(line.words[0].source, TimingSource::Aligned);
        assert_eq!(line.words[1].source, TimingSource::Aligned);
        assert!((line.words[0].confidence - 0.8).abs() < 1e-5);
    }

    #[test]
    fn fuzzy_match_reduces_confidence() {
        let raw = raw_from(&[("хочет", 1.0, 1.5, 0.8)], 3.0);
        let result = align_lyrics(&raw, "хочу", 3.0);
        let word = &result.lines[0].words[0];
        assert_eq!(word.source, TimingSource::Aligned);
        assert!((word.start - 1.0).abs() < 1e-9);
        assert!(word.confidence > 0.3 && word.confidence < 0.8);
    }

    #[test]
    fn skips_extra_whisper_words_and_interpolates_missing_lyrics() {
        let raw = raw_from(
            &[
                ("вступление", 0.1, 0.5, 0.7),
                ("я", 1.0, 1.2, 0.9),
                ("хочу", 2.0, 2.4, 0.9),
                ("ещё", 3.0, 3.2, 0.9),
            ],
            4.0,
        );
        let result = align_lyrics(&raw, "Я очень хочу", 4.0);
        let line = &result.lines[0];
        assert_eq!(line.words.len(), 3);

        assert_eq!(line.words[0].source, TimingSource::Aligned);
        assert!((line.words[0].start - 1.0).abs() < 1e-9);
        assert!((line.words[0].end - 1.2).abs() < 1e-9);

        assert_eq!(line.words[1].source, TimingSource::Interpolated);
        assert_eq!(line.words[1].text, "очень");
        assert!((line.words[1].start - 1.2).abs() < 1e-9);
        assert!((line.words[1].end - 2.0).abs() < 1e-9);
        assert!(line.words[1].confidence < 0.3);

        assert_eq!(line.words[2].source, TimingSource::Aligned);
        assert!((line.words[2].start - 2.0).abs() < 1e-9);
        assert!((line.words[2].end - 2.4).abs() < 1e-9);
        assert_valid_times(&result, 4.0);
    }

    #[test]
    fn fills_leading_and_trailing_missing_words_without_covering_the_track() {
        let raw = raw_from(&[("середина", 5.0, 5.5, 0.8)], 20.0);
        let result = align_lyrics(&raw, "первое слово середина последнее слово", 20.0);
        let words = &result.lines[0].words;
        assert_eq!(words.len(), 5);
        // "середина" is lyric word index 2.
        assert_eq!(words[2].source, TimingSource::Aligned);
        assert!((words[2].start - 5.0).abs() < 1e-9);
        assert!((words[2].end - 5.5).abs() < 1e-9);

        // Leading run ends at the anchor (5.0) and starts at a plausible
        // word-distance before it instead of stretching from 0.
        assert_eq!(words[0].source, TimingSource::Interpolated);
        assert_eq!(words[1].source, TimingSource::Interpolated);
        assert!((words[1].end - 5.0).abs() < 1e-9);
        assert!(words[0].start >= 3.0);
        assert!(words[0].confidence < 0.3);
        assert!(words[1].start >= words[0].end - 1e-9);

        // Trailing run starts at the anchor end and is bounded by the
        // average word length instead of running to the track end.
        assert_eq!(words[3].source, TimingSource::Interpolated);
        assert_eq!(words[4].source, TimingSource::Interpolated);
        assert!((words[3].start - 5.5).abs() < 1e-9);
        assert!(words[4].end < 10.0);
        assert_valid_times(&result, 20.0);
    }

    #[test]
    fn mismatched_text_is_handled_gracefully() {
        let raw = raw_from(
            &[
                ("совсем", 0.5, 0.9, 0.8),
                ("другие", 0.9, 1.4, 0.7),
                ("слова", 1.4, 1.9, 0.6),
            ],
            6.0,
        );
        let result = align_lyrics(&raw, "Я так хочу\nИ снова в ночь", 6.0);
        assert_eq!(result.lines.len(), 2);
        assert_eq!(result.lines[0].text, "Я так хочу");
        assert_eq!(result.lines[1].text, "И снова в ночь");
        let total_words: usize = result.lines.iter().map(|line| line.words.len()).sum();
        assert_eq!(total_words, 7);

        // Substituted or interpolated: any coincidence aside, never trusted highly.
        for line in &result.lines {
            for word in &line.words {
                assert!(word.source != TimingSource::Whisper);
                assert!(
                    word.confidence < 0.6,
                    "word {:?} confidence {}",
                    word.text,
                    word.confidence
                );
            }
            assert!(line.confidence < 0.6);
        }
        assert_valid_times(&result, 6.0);
    }

    #[test]
    fn empty_raw_interpolates_every_lyric_word() {
        let raw = RawTranscript::new(None, 10.0, Vec::new());
        let result = align_lyrics(&raw, "Первая строка\nВторая строка", 10.0);
        assert_eq!(result.lines.len(), 2);
        assert_eq!(result.lines[0].words.len(), 2);
        assert_eq!(result.lines[1].words.len(), 2);
        for line in &result.lines {
            for word in &line.words {
                assert_eq!(word.source, TimingSource::Interpolated);
                assert_eq!(word.confidence, 0.0);
            }
        }
        assert_valid_times(&result, 10.0);
        let first = &result.lines[0].words[0];
        let last = &result.lines[1].words[1];
        assert!((first.start - 0.0).abs() < 1e-9);
        assert!((last.end - 10.0).abs() < 1e-9);
    }

    #[test]
    fn strips_utf8_bom_from_lyrics() {
        let raw = raw_from(&[("привет", 1.0, 1.5, 0.9)], 3.0);
        let result = align_lyrics(&raw, "\u{feff}Привет мир", 3.0);
        assert_eq!(result.lines[0].text, "Привет мир");
        assert_eq!(result.lines[0].words[0].text, "Привет");
        assert_eq!(result.lines[0].words[0].source, TimingSource::Aligned);
        assert_valid_times(&result, 3.0);
    }

    #[test]
    fn blank_lines_are_dropped_and_lines_keep_internal_spaces() {
        let raw = raw_from(&[("привет", 1.0, 1.5, 0.9)], 3.0);
        let result = align_lyrics(&raw, "\n  Привет   мир  \n\n", 3.0);
        assert_eq!(result.lines.len(), 1);
        assert_eq!(result.lines[0].text, "Привет мир");
        assert_eq!(result.lines[0].words.len(), 2);
        assert_eq!(result.lines[0].words[1].source, TimingSource::Interpolated);
        assert_valid_times(&result, 3.0);
    }

    #[test]
    fn without_lyrics_build_result_returns_raw_segments() {
        let raw = raw_from(&[("привет", 1.0, 1.5, 0.9), ("мир", 1.5, 2.0, 0.7)], 3.0);
        let result = build_result(&raw, Some("   "), 3.0);
        assert_eq!(result.lines.len(), 2);
        assert_eq!(result.lines[0].text, "привет");
        assert_eq!(result.lines[0].words[0].source, TimingSource::Whisper);
        assert_eq!(result.lines[1].text, "мир");
    }

    #[test]
    fn clamps_timings_to_duration_and_stays_monotonic() {
        let raw = raw_from(
            &[
                ("раз", 0.0, 0.5, 0.8),
                ("два", 0.3, 0.9, 0.8),
                ("три", 9.0, 12.0, 0.8),
            ],
            5.0,
        );
        let result = align_lyrics(&raw, "раз два три", 5.0);
        assert_valid_times(&result, 5.0);
        let last = result.lines[0].words.last().unwrap();
        assert!((last.start - 5.0).abs() < 1e-9);
        assert!((last.end - 5.0).abs() < 1e-9);
    }
}
