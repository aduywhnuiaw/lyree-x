use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::align::build_result;
use crate::error::WhisperError;
use crate::types::{
    ExtractionPhase, ExtractionProgress, RawTranscript, TimingResult, WHISPER_SAMPLE_RATE,
};

pub const ENGINE_NATIVE: &str = "whisper-rs";
pub const ENGINE_MOCK: &str = "mock";
pub const ENGINE_NONE: &str = "none";

/// Shared cancellation flag. Safe to cancel from another thread (Tauri
/// command) while the engine is running.
#[derive(Debug, Clone, Default)]
pub struct CancelToken {
    flag: Arc<AtomicBool>,
}

impl CancelToken {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        self.flag.store(true, Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::SeqCst)
    }

    /// Raw pointer to the shared flag, for whisper.cpp's C abort callback.
    /// The pointer is valid for as long as this token (or a clone) is alive.
    pub fn flag_ptr(&self) -> *const AtomicBool {
        Arc::as_ptr(&self.flag)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeOptions {
    /// `None` or `"auto"` auto-detects the language.
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub translate: bool,
    /// Worker threads; defaults to min(available parallelism, 8).
    #[serde(default)]
    pub threads: Option<u32>,
    /// Optional initial prompt (max ~200 tokens of lyrics) to bias decoding.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initial_prompt: Option<String>,
}

impl TranscribeOptions {
    pub fn validated_language(&self) -> Result<Option<String>, WhisperError> {
        crate::models::normalize_language(self.language.as_deref())
    }
}

/// Engine-reported progress of the transcription stage in `0..=1`.
pub type EngineProgressFn = Arc<dyn Fn(f32) + Send + Sync>;

/// Progress callback used by the extraction pipeline (overall job 0..=1).
pub type ProgressFn = Arc<dyn Fn(ExtractionProgress) + Send + Sync>;

/// Pluggable transcription backend. The real implementation wraps
/// whisper-rs; tests use a deterministic fake, and the `mock` feature ships a
/// deterministic offline engine.
pub trait TranscriptionEngine: Send {
    fn backend_name(&self) -> &'static str;

    fn transcribe(
        &mut self,
        samples: &[f32],
        options: &TranscribeOptions,
        cancel: &CancelToken,
        progress: &EngineProgressFn,
    ) -> Result<RawTranscript, WhisperError>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EngineInfo {
    pub engine: &'static str,
    pub label: &'static str,
    pub available: bool,
    pub vulkan: bool,
    pub device: &'static str,
}

#[derive(Debug)]
pub struct ExtractionOutput {
    pub result: TimingResult,
    pub raw: RawTranscript,
    pub duration: f64,
}

/// Inputs for one extraction pipeline run.
pub struct ExtractRequest<'a> {
    pub samples: &'a [f32],
    pub options: TranscribeOptions,
    pub lyrics: Option<&'a str>,
    pub duration: f64,
}

impl<'a> ExtractRequest<'a> {
    pub fn new(samples: &'a [f32], duration: f64) -> Self {
        Self {
            samples,
            options: TranscribeOptions::default(),
            lyrics: None,
            duration,
        }
    }
}

fn emit_progress(
    progress: &ProgressFn,
    last: &AtomicU32,
    phase: ExtractionPhase,
    fraction: f32,
    detail: Option<String>,
) {
    if !fraction.is_finite() {
        return;
    }
    let clamped = fraction.clamp(0.0, 1.0);
    let previous = last.fetch_max(clamped.to_bits(), Ordering::SeqCst);
    let value = f32::from_bits(previous.max(clamped.to_bits()));
    progress(ExtractionProgress {
        phase,
        progress: value,
        detail,
    });
}

/// Runs the full transcription pipeline around the injected engine:
/// engine transcription (0.02..0.92) → lyric alignment (0.94) → done (1.0).
/// Progress is monotonic, cancellation is checked before, during (via the
/// engine) and after transcription, and a cancelled run returns
/// [`WhisperError::Cancelled`] instead of partial output.
pub fn extract(
    engine: &mut dyn TranscriptionEngine,
    request: &ExtractRequest<'_>,
    cancel: &CancelToken,
    progress: &ProgressFn,
) -> Result<ExtractionOutput, WhisperError> {
    if request.samples.is_empty() {
        return Err(WhisperError::InvalidAudio(
            "audio has no samples".to_string(),
        ));
    }
    if !request.samples.iter().all(|sample| sample.is_finite()) {
        return Err(WhisperError::InvalidAudio(
            "audio contains non-finite samples".to_string(),
        ));
    }
    if cancel.is_cancelled() {
        return Err(WhisperError::Cancelled);
    }

    let duration = if request.duration.is_finite() && request.duration > 0.0 {
        request.duration
    } else {
        request.samples.len() as f64 / f64::from(WHISPER_SAMPLE_RATE)
    };

    let last = Arc::new(AtomicU32::new(0));
    emit_progress(progress, &last, ExtractionPhase::Transcribe, 0.02, None);

    let engine_progress: EngineProgressFn = {
        let progress = progress.clone();
        let last = last.clone();
        Arc::new(move |fraction: f32| {
            let mapped = 0.02 + 0.90 * fraction.clamp(0.0, 1.0);
            emit_progress(&progress, &last, ExtractionPhase::Transcribe, mapped, None);
        })
    };

    let mut raw =
        match engine.transcribe(request.samples, &request.options, cancel, &engine_progress) {
            Ok(raw) => raw,
            Err(error) => {
                if error.is_cancelled() || cancel.is_cancelled() {
                    return Err(WhisperError::Cancelled);
                }
                return Err(error);
            }
        };
    if cancel.is_cancelled() {
        return Err(WhisperError::Cancelled);
    }
    raw.duration = duration;

    emit_progress(progress, &last, ExtractionPhase::Align, 0.94, None);
    let result = build_result(&raw, request.lyrics, duration);
    if cancel.is_cancelled() {
        return Err(WhisperError::Cancelled);
    }

    emit_progress(progress, &last, ExtractionPhase::Done, 1.0, None);
    Ok(ExtractionOutput {
        result,
        raw,
        duration,
    })
}

/// Runs [`extract`] and, on success, writes the raw transcript to
/// `cache_path` (if provided). Cancelled or failed runs never touch the cache;
/// cache write errors are ignored so a cache problem cannot fail extraction.
pub fn extract_and_cache(
    engine: &mut dyn TranscriptionEngine,
    request: &ExtractRequest<'_>,
    cancel: &CancelToken,
    progress: &ProgressFn,
    cache_path: Option<&std::path::Path>,
) -> Result<ExtractionOutput, WhisperError> {
    let output = extract(engine, request, cancel, progress)?;
    if cancel.is_cancelled() {
        return Err(WhisperError::Cancelled);
    }
    if let Some(path) = cache_path {
        let _ = crate::models::write_cached_transcript(path, &output.raw);
    }
    Ok(output)
}

pub fn engine_kind() -> &'static str {
    if cfg!(feature = "native") {
        ENGINE_NATIVE
    } else if cfg!(feature = "mock") {
        ENGINE_MOCK
    } else {
        ENGINE_NONE
    }
}

#[cfg(feature = "native")]
pub fn backend_info() -> EngineInfo {
    let vulkan = cfg!(feature = "vulkan");
    EngineInfo {
        engine: ENGINE_NATIVE,
        label: "whisper.cpp via whisper-rs",
        available: true,
        vulkan,
        device: if vulkan { "vulkan + cpu" } else { "cpu" },
    }
}

#[cfg(all(feature = "mock", not(feature = "native")))]
pub fn backend_info() -> EngineInfo {
    EngineInfo {
        engine: ENGINE_MOCK,
        label: "Deterministic mock engine (offline dev)",
        available: true,
        vulkan: false,
        device: "cpu (mock)",
    }
}

#[cfg(all(not(feature = "native"), not(feature = "mock")))]
pub fn backend_info() -> EngineInfo {
    EngineInfo {
        engine: ENGINE_NONE,
        label: "Whisper backend is not compiled in",
        available: false,
        vulkan: false,
        device: "none",
    }
}

#[cfg(all(feature = "mock", not(feature = "native")))]
pub fn create_engine(
    _model_path: Option<&std::path::Path>,
) -> Result<Box<dyn TranscriptionEngine>, WhisperError> {
    Ok(Box::new(crate::mock::MockEngine::new()))
}

#[cfg(feature = "native")]
pub fn create_engine(
    model_path: Option<&std::path::Path>,
) -> Result<Box<dyn TranscriptionEngine>, WhisperError> {
    let path = model_path.ok_or_else(|| {
        WhisperError::ModelNotFound("a Whisper model file is required".to_string())
    })?;
    Ok(Box::new(crate::native::NativeWhisperEngine::load(path)?))
}

#[cfg(all(not(feature = "native"), not(feature = "mock")))]
pub fn create_engine(
    _model_path: Option<&std::path::Path>,
) -> Result<Box<dyn TranscriptionEngine>, WhisperError> {
    Err(WhisperError::BackendUnavailable(
        "no transcription backend compiled in (enable feature `native` or `mock`)".to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{RawSegment, TimingSource, TimingWord};
    use std::sync::Mutex;
    use std::time::Duration;

    struct FakeEngine {
        steps: usize,
        segments: Vec<RawSegment>,
        delay: Duration,
        fail_with: Option<WhisperError>,
        calls: Arc<AtomicU32>,
    }

    impl FakeEngine {
        fn new(steps: usize, segments: Vec<RawSegment>) -> Self {
            Self {
                steps,
                segments,
                delay: Duration::ZERO,
                fail_with: None,
                calls: Arc::new(AtomicU32::new(0)),
            }
        }
    }

    impl TranscriptionEngine for FakeEngine {
        fn backend_name(&self) -> &'static str {
            "fake"
        }

        fn transcribe(
            &mut self,
            samples: &[f32],
            _options: &TranscribeOptions,
            cancel: &CancelToken,
            progress: &EngineProgressFn,
        ) -> Result<RawTranscript, WhisperError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            if !samples.is_empty() && samples[0] == 12345.0 {
                // Special marker used by tests to simulate cancellation
                // reported as a backend error.
                return Err(WhisperError::Backend("aborted".to_string()));
            }
            let steps = self.steps.max(1);
            progress(0.0);
            for step in 1..=steps {
                if cancel.is_cancelled() {
                    return Err(WhisperError::Cancelled);
                }
                if !self.delay.is_zero() {
                    std::thread::sleep(self.delay);
                }
                progress(step as f32 / steps as f32);
            }
            if cancel.is_cancelled() {
                return Err(WhisperError::Cancelled);
            }
            if let Some(error) = &self.fail_with {
                return Err(error.clone());
            }
            let duration = samples.len() as f64 / f64::from(WHISPER_SAMPLE_RATE);
            Ok(RawTranscript::new(
                Some("ru".to_string()),
                duration,
                self.segments.clone(),
            ))
        }
    }

    fn sample_segments() -> Vec<RawSegment> {
        vec![RawSegment {
            text: "я хочу".to_string(),
            start: 1.0,
            end: 2.0,
            words: vec![
                TimingWord::new("я", 1.0, 1.3, 0.9, TimingSource::Whisper),
                TimingWord::new("хочу", 1.3, 2.0, 0.8, TimingSource::Whisper),
            ],
        }]
    }

    fn recorder() -> (ProgressFn, Arc<Mutex<Vec<ExtractionProgress>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = events.clone();
        let progress: ProgressFn = Arc::new(move |event| {
            sink.lock().unwrap().push(event);
        });
        (progress, events)
    }

    #[test]
    fn pipeline_reports_monotonic_progress_and_aligns() {
        let samples = vec![0.0_f32; 16_000 * 3];
        let mut engine = FakeEngine::new(10, sample_segments());
        let (progress, events) = recorder();
        let request = ExtractRequest {
            samples: &samples,
            options: TranscribeOptions::default(),
            lyrics: Some("Я хочу"),
            duration: 3.0,
        };

        let output = extract(&mut engine, &request, &CancelToken::new(), &progress).unwrap();
        assert_eq!(output.duration, 3.0);
        assert_eq!(output.result.lines.len(), 1);
        assert_eq!(output.result.lines[0].text, "Я хочу");
        assert_eq!(output.result.lines[0].words.len(), 2);
        assert!(output.result.lines[0]
            .words
            .iter()
            .all(|word| word.source == TimingSource::Aligned));
        assert_eq!(output.raw.segments.len(), 1);

        let events = events.lock().unwrap();
        let mut previous = 0.0_f32;
        for event in events.iter() {
            assert!(event.progress >= previous - 1e-6);
            assert!((0.0..=1.0).contains(&event.progress));
            previous = event.progress;
        }
        let phases: Vec<ExtractionPhase> = events.iter().map(|event| event.phase).collect();
        assert_eq!(phases.first(), Some(&ExtractionPhase::Transcribe));
        assert!(phases.contains(&ExtractionPhase::Align));
        assert_eq!(phases.last(), Some(&ExtractionPhase::Done));
        assert!((events.last().unwrap().progress - 1.0).abs() < 1e-6);
        assert_eq!(engine.calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn cancelled_before_start_does_not_call_engine() {
        let samples = vec![0.0_f32; 16_000];
        let mut engine = FakeEngine::new(5, sample_segments());
        let (progress, events) = recorder();
        let cancel = CancelToken::new();
        cancel.cancel();
        let request = ExtractRequest::new(&samples, 1.0);

        let error = extract(&mut engine, &request, &cancel, &progress).unwrap_err();
        assert_eq!(error, WhisperError::Cancelled);
        assert!(error.is_cancelled());
        assert_eq!(error.code(), "cancelled");
        assert_eq!(engine.calls.load(Ordering::SeqCst), 0);
        assert!(events.lock().unwrap().is_empty());
    }

    #[test]
    fn cancel_during_engine_stops_promptly() {
        let samples = vec![0.0_f32; 16_000];
        let mut engine = FakeEngine::new(10_000, sample_segments());
        engine.delay = Duration::from_micros(50);
        let cancel = CancelToken::new();
        let cancel_in_callback = cancel.clone();
        let steps_seen = Arc::new(AtomicU32::new(0));
        let steps_in_callback = steps_seen.clone();
        let progress: ProgressFn = Arc::new(move |event| {
            if event.phase == ExtractionPhase::Transcribe {
                let count = steps_in_callback.fetch_add(1, Ordering::SeqCst);
                if count >= 5 {
                    cancel_in_callback.cancel();
                }
            }
        });
        let request = ExtractRequest::new(&samples, 1.0);

        let error = extract(&mut engine, &request, &cancel, &progress).unwrap_err();
        assert_eq!(error, WhisperError::Cancelled);
        // Far fewer than the 10 000 fake steps ran.
        assert!(steps_seen.load(Ordering::SeqCst) < 20);
        assert_eq!(engine.calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn cancelled_backend_error_is_reported_as_cancelled() {
        let samples = vec![12345.0_f32; 16_000];
        let mut engine = FakeEngine::new(2, Vec::new());
        let (progress, _events) = recorder();
        let cancel = CancelToken::new();
        let cancel_later = cancel.clone();
        // Cancel after the progress report that precedes the backend error.
        let progress_wrapped: ProgressFn = Arc::new(move |event| {
            cancel_later.cancel();
            progress(event);
        });
        let request = ExtractRequest::new(&samples, 1.0);
        let error = extract(&mut engine, &request, &cancel, &progress_wrapped).unwrap_err();
        assert_eq!(error, WhisperError::Cancelled);
    }

    #[test]
    fn backend_error_propagates_without_done_progress() {
        let samples = vec![0.0_f32; 16_000];
        let mut engine = FakeEngine::new(3, sample_segments());
        engine.fail_with = Some(WhisperError::Backend("boom".to_string()));
        let (progress, events) = recorder();
        let request = ExtractRequest::new(&samples, 1.0);

        let error = extract(&mut engine, &request, &CancelToken::new(), &progress).unwrap_err();
        assert_eq!(error, WhisperError::Backend("boom".to_string()));
        let events = events.lock().unwrap();
        assert!(events
            .iter()
            .all(|event| event.phase == ExtractionPhase::Transcribe));
    }

    #[test]
    fn rejects_empty_or_invalid_audio() {
        let mut engine = FakeEngine::new(1, Vec::new());
        let (progress, _) = recorder();
        let cancel = CancelToken::new();
        let empty: Vec<f32> = Vec::new();
        let error = extract(
            &mut engine,
            &ExtractRequest::new(&empty, 0.0),
            &cancel,
            &progress,
        )
        .unwrap_err();
        assert!(matches!(error, WhisperError::InvalidAudio(_)));

        let nan = vec![f32::NAN; 16];
        let error = extract(
            &mut engine,
            &ExtractRequest::new(&nan, 0.001),
            &cancel,
            &progress,
        )
        .unwrap_err();
        assert!(matches!(error, WhisperError::InvalidAudio(_)));
    }

    #[test]
    fn derives_duration_from_samples_when_missing() {
        let samples = vec![0.0_f32; 16_000 * 2];
        let mut engine = FakeEngine::new(1, sample_segments());
        let (progress, _) = recorder();
        let request = ExtractRequest::new(&samples, 0.0);
        let output = extract(&mut engine, &request, &CancelToken::new(), &progress).unwrap();
        assert!((output.duration - 2.0).abs() < 1e-9);
        assert!((output.raw.duration - 2.0).abs() < 1e-9);
    }

    fn temp_cache_path(name: &str) -> std::path::PathBuf {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let sequence = COUNTER.fetch_add(1, Ordering::SeqCst);
        std::env::temp_dir().join(format!(
            "lyree-whisper-engine-{name}-{}-{sequence}.json",
            std::process::id()
        ))
    }

    #[test]
    fn extract_and_cache_writes_only_on_success() {
        let samples = vec![0.0_f32; 16_000];
        let cache_path = temp_cache_path("success");
        let _ = std::fs::remove_file(&cache_path);
        let mut engine = FakeEngine::new(2, sample_segments());
        let (progress, _) = recorder();
        let request = ExtractRequest::new(&samples, 1.0);
        let output = extract_and_cache(
            &mut engine,
            &request,
            &CancelToken::new(),
            &progress,
            Some(&cache_path),
        )
        .unwrap();
        assert_eq!(output.raw.duration, 1.0);
        let cached = crate::models::read_cached_transcript(&cache_path);
        assert_eq!(cached, Some(output.raw));
        let _ = std::fs::remove_file(&cache_path);

        // Backend errors never create a cache entry.
        engine.fail_with = Some(WhisperError::Backend("boom".to_string()));
        let error = extract_and_cache(
            &mut engine,
            &request,
            &CancelToken::new(),
            &progress,
            Some(&cache_path),
        )
        .unwrap_err();
        assert!(matches!(error, WhisperError::Backend(_)));
        assert!(!cache_path.exists());
    }

    #[test]
    fn extract_and_cache_does_not_write_on_cancel() {
        let samples = vec![0.0_f32; 16_000];
        let cache_path = temp_cache_path("cancel");
        let _ = std::fs::remove_file(&cache_path);
        let mut engine = FakeEngine::new(10_000, sample_segments());
        engine.delay = Duration::from_micros(50);
        let cancel = CancelToken::new();
        let cancel_in_callback = cancel.clone();
        let progress: ProgressFn = Arc::new(move |event| {
            if event.phase == ExtractionPhase::Transcribe && event.progress > 0.1 {
                cancel_in_callback.cancel();
            }
        });
        let request = ExtractRequest::new(&samples, 1.0);
        let error = extract_and_cache(&mut engine, &request, &cancel, &progress, Some(&cache_path))
            .unwrap_err();
        assert_eq!(error, WhisperError::Cancelled);
        assert!(!cache_path.exists());
    }
}
