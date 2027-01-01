use thiserror::Error;

/// Errors returned by the Whisper crate and its Tauri adapter.
#[derive(Debug, Error, Clone, PartialEq)]
pub enum WhisperError {
    #[error("Whisper model not found: {0}")]
    ModelNotFound(String),
    #[error("Failed to load Whisper model: {0}")]
    ModelLoad(String),
    #[error("Transcription backend is not available: {0}")]
    BackendUnavailable(String),
    #[error("Transcription failed: {0}")]
    Backend(String),
    #[error("Invalid audio: {0}")]
    InvalidAudio(String),
    #[error("Invalid options: {0}")]
    InvalidOptions(String),
    #[error("Transcription cancelled")]
    Cancelled,
    #[error("I/O error: {0}")]
    Io(String),
}

impl WhisperError {
    /// Stable machine-readable code for the frontend.
    pub fn code(&self) -> &'static str {
        match self {
            Self::ModelNotFound(_) => "model_not_found",
            Self::ModelLoad(_) => "model_load",
            Self::BackendUnavailable(_) => "backend_unavailable",
            Self::Backend(_) => "backend",
            Self::InvalidAudio(_) => "invalid_audio",
            Self::InvalidOptions(_) => "invalid_options",
            Self::Cancelled => "cancelled",
            Self::Io(_) => "io",
        }
    }

    pub fn is_cancelled(&self) -> bool {
        matches!(self, Self::Cancelled)
    }
}
