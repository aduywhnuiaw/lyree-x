use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WhisperModel {
    pub id: String,
    pub file_name: String,
    pub size_mb: u32,
    pub multilingual: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TranscriptWord {
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub confidence: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TranscriptLine {
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub words: Vec<TranscriptWord>,
}

pub fn bundled_models() -> Vec<WhisperModel> {
    vec![
        WhisperModel {
            id: "small".to_string(),
            file_name: "ggml-small.bin".to_string(),
            size_mb: 466,
            multilingual: true,
        },
        WhisperModel {
            id: "large-v3-turbo-q5".to_string(),
            file_name: "ggml-large-v3-turbo-q5_0.bin".to_string(),
            size_mb: 1090,
            multilingual: true,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_models_are_multilingual_and_sized() {
        let models = bundled_models();
        assert_eq!(models.len(), 2);
        assert!(models.iter().all(|model| model.multilingual));
        assert!(models.iter().all(|model| model.size_mb > 0));
    }

    #[test]
    fn transcript_serializes() {
        let line = TranscriptLine {
            text: "я так хочу".to_string(),
            start: 12.48,
            end: 14.02,
            words: vec![TranscriptWord {
                text: "хочу".to_string(),
                start: 13.1,
                end: 14.02,
                confidence: 0.91,
            }],
        };
        let json = serde_json::to_string(&line).unwrap();
        assert!(json.contains("я так хочу"));
    }
}
