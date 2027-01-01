use std::time::Duration;

use crate::engine::{CancelToken, EngineProgressFn, TranscribeOptions, TranscriptionEngine};
use crate::error::WhisperError;
use crate::types::{
    RawSegment, RawTranscript, TimingSource, TimingWord, RAW_TRANSCRIPT_VERSION,
    WHISPER_SAMPLE_RATE,
};

const MOCK_PHRASES: [[&str; 3]; 3] = [
    ["демо", "слово", "раз"],
    ["второе", "слово", "здесь"],
    ["третья", "строка", "звучит"],
];

/// Deterministic offline engine used when Lyree X is built with the `mock`
/// feature (UI development, tests, demos without a ggml model). It never
/// touches the network or model files and produces a stable transcript from
/// the audio duration and language.
pub struct MockEngine {
    step_delay: Duration,
}

impl Default for MockEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl MockEngine {
    pub fn new() -> Self {
        Self {
            step_delay: Duration::from_millis(15),
        }
    }

    pub fn with_delay(step_delay: Duration) -> Self {
        Self { step_delay }
    }
}

impl TranscriptionEngine for MockEngine {
    fn backend_name(&self) -> &'static str {
        "mock"
    }

    fn transcribe(
        &mut self,
        samples: &[f32],
        options: &TranscribeOptions,
        cancel: &CancelToken,
        progress: &EngineProgressFn,
    ) -> Result<RawTranscript, WhisperError> {
        let language = options.validated_language()?;
        let steps = 12;
        for step in 0..=steps {
            if cancel.is_cancelled() {
                return Err(WhisperError::Cancelled);
            }
            if !self.step_delay.is_zero() {
                std::thread::sleep(self.step_delay);
            }
            progress(step as f32 / steps as f32);
        }
        if cancel.is_cancelled() {
            return Err(WhisperError::Cancelled);
        }

        let duration = samples.len() as f64 / f64::from(WHISPER_SAMPLE_RATE);
        let mut segments = Vec::new();
        let mut cursor = 0.5_f64;
        let mut phrase_index = 0usize;
        while cursor + 1.2 <= duration.max(0.0) && phrase_index < 256 {
            let start = cursor;
            let end = (start + 1.5).min(duration);
            let tokens = MOCK_PHRASES[phrase_index % MOCK_PHRASES.len()];
            let words: Vec<TimingWord> = tokens
                .iter()
                .enumerate()
                .map(|(index, text)| {
                    let word_start = start + index as f64 * 0.5;
                    let word_end = (word_start + 0.45).min(end);
                    TimingWord::new(
                        *text,
                        word_start,
                        word_end,
                        0.82 - index as f32 * 0.04,
                        TimingSource::Whisper,
                    )
                })
                .collect();
            segments.push(RawSegment {
                text: tokens.join(" "),
                start,
                end,
                words,
            });
            cursor += 3.0;
            phrase_index += 1;
        }

        Ok(RawTranscript {
            version: RAW_TRANSCRIPT_VERSION,
            language: Some(language.unwrap_or_else(|| "ru".to_string())),
            duration,
            segments,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn mock_engine_is_deterministic_and_cancellable() {
        let samples = vec![0.0_f32; 16_000 * 7];
        let options = TranscribeOptions {
            language: Some("ru".to_string()),
            ..Default::default()
        };
        let progress: EngineProgressFn = Arc::new(|_fraction: f32| {});
        let mut first = MockEngine::with_delay(Duration::ZERO);
        let mut second = MockEngine::with_delay(Duration::ZERO);
        let cancel = CancelToken::new();
        let a = first
            .transcribe(&samples, &options, &cancel, &progress)
            .unwrap();
        let b = second
            .transcribe(&samples, &options, &cancel, &progress)
            .unwrap();
        assert_eq!(a, b);
        assert_eq!(a.language.as_deref(), Some("ru"));
        assert!(!a.segments.is_empty());
        assert!(a.segments.iter().all(|segment| segment.end <= 7.0));

        cancel.cancel();
        let error = first
            .transcribe(&samples, &options, &cancel, &progress)
            .unwrap_err();
        assert_eq!(error, WhisperError::Cancelled);
    }

    #[test]
    fn mock_engine_auto_language_reports_ru() {
        let samples = vec![0.0_f32; 16_000 * 2];
        let options = TranscribeOptions::default();
        let progress: EngineProgressFn = Arc::new(|_fraction: f32| {});
        let mut engine = MockEngine::with_delay(Duration::ZERO);
        let transcript = engine
            .transcribe(&samples, &options, &CancelToken::new(), &progress)
            .unwrap();
        assert_eq!(transcript.language.as_deref(), Some("ru"));
    }
}
