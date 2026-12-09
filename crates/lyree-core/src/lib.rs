use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error, PartialEq)]
pub enum TimeError {
    #[error("BPM must be finite and greater than zero")]
    InvalidBpm,
    #[error("beats per bar must be greater than zero")]
    InvalidBeatsPerBar,
    #[error("time values must be finite")]
    InvalidTime,
    #[error("time range start must be before end")]
    InvalidRange,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct TimeRange {
    pub start: f64,
    pub end: f64,
}

impl TimeRange {
    pub fn new(start: f64, end: f64) -> Result<Self, TimeError> {
        if !start.is_finite() || !end.is_finite() {
            return Err(TimeError::InvalidTime);
        }
        if start > end {
            return Err(TimeError::InvalidRange);
        }
        Ok(Self { start, end })
    }

    pub fn duration(self) -> f64 {
        self.end - self.start
    }

    pub fn contains(self, time: f64) -> bool {
        time >= self.start && time <= self.end
    }

    pub fn overlaps(self, other: Self) -> bool {
        self.start < other.end && other.start < self.end
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LyricWord {
    pub text: String,
    pub start: f64,
    pub end: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
}

impl LyricWord {
    pub fn range(&self) -> Result<TimeRange, TimeError> {
        TimeRange::new(self.start, self.end)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LyricLine {
    pub id: String,
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub words: Vec<LyricWord>,
}

impl LyricLine {
    pub fn range(&self) -> Result<TimeRange, TimeError> {
        TimeRange::new(self.start, self.end)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Aspect {
    Landscape16x9,
    Portrait9x16,
    Standard4x3,
    Vertical3x4,
    Square1x1,
}

impl Aspect {
    pub fn default_size(self) -> (u32, u32) {
        match self {
            Self::Landscape16x9 => (1920, 1080),
            Self::Portrait9x16 => (1080, 1920),
            Self::Standard4x3 => (1440, 1080),
            Self::Vertical3x4 => (1080, 1440),
            Self::Square1x1 => (1080, 1080),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Sequence {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub aspect: Aspect,
}

impl Sequence {
    pub fn new(aspect: Aspect, fps: f64) -> Self {
        let (width, height) = aspect.default_size();
        Self {
            width,
            height,
            fps,
            aspect,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateSettings {
    pub seed: u64,
    pub intensity: f64,
    pub min_shot_beats: f64,
    pub max_shot_beats: f64,
}

impl Default for GenerateSettings {
    fn default() -> Self {
        Self {
            seed: 4821,
            intensity: 0.58,
            min_shot_beats: 0.5,
            max_shot_beats: 8.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Project {
    pub version: u32,
    pub name: String,
    pub sequence: Sequence,
    pub bpm: f64,
    pub offset: f64,
    pub beats_per_bar: u32,
    pub lyrics: Vec<LyricLine>,
    pub generate: GenerateSettings,
}

impl Project {
    pub fn demo() -> Self {
        Self {
            version: 1,
            name: "Untitled project".to_string(),
            sequence: Sequence::new(Aspect::Landscape16x9, 30.0),
            bpm: 128.0,
            offset: 0.0,
            beats_per_bar: 4,
            lyrics: Vec::new(),
            generate: GenerateSettings::default(),
        }
    }
}

pub fn beat_duration(bpm: f64) -> Result<f64, TimeError> {
    if !bpm.is_finite() || bpm <= 0.0 {
        return Err(TimeError::InvalidBpm);
    }
    Ok(60.0 / bpm)
}

pub fn beat_time(index: i64, bpm: f64, offset: f64) -> Result<f64, TimeError> {
    if !offset.is_finite() {
        return Err(TimeError::InvalidTime);
    }
    Ok(offset + index as f64 * beat_duration(bpm)?)
}

pub fn bar_time(
    index: i64,
    beats_per_bar: u32,
    bpm: f64,
    offset: f64,
) -> Result<f64, TimeError> {
    if beats_per_bar == 0 {
        return Err(TimeError::InvalidBeatsPerBar);
    }
    beat_time(index * beats_per_bar as i64, bpm, offset)
}

pub fn nearest_beat(time: f64, bpm: f64, offset: f64) -> Result<i64, TimeError> {
    if !time.is_finite() {
        return Err(TimeError::InvalidTime);
    }
    let beat = ((time - offset) / beat_duration(bpm)?).round();
    Ok(beat as i64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn beat_duration_at_120_bpm_is_half_second() {
        assert_eq!(beat_duration(120.0).unwrap(), 0.5);
    }

    #[test]
    fn beat_time_uses_offset_without_accumulation() {
        let time = beat_time(4, 120.0, 0.1).unwrap();
        assert!((time - 2.1).abs() < f64::EPSILON);
    }

    #[test]
    fn bar_time_respects_time_signature() {
        let time = bar_time(2, 4, 120.0, 0.0).unwrap();
        assert_eq!(time, 4.0);
    }

    #[test]
    fn nearest_beat_rounds_to_grid() {
        assert_eq!(nearest_beat(2.2, 120.0, 0.1).unwrap(), 4);
    }

    #[test]
    fn invalid_bpm_is_rejected() {
        assert_eq!(beat_duration(0.0), Err(TimeError::InvalidBpm));
        assert_eq!(beat_duration(f64::NAN), Err(TimeError::InvalidBpm));
    }

    #[test]
    fn time_range_validates_and_overlaps() {
        let first = TimeRange::new(0.0, 2.0).unwrap();
        let second = TimeRange::new(1.0, 3.0).unwrap();
        assert!(first.overlaps(second));
        assert_eq!(first.duration(), 2.0);
        assert!(TimeRange::new(3.0, 2.0).is_err());
    }

    #[test]
    fn aspect_default_sizes_are_expected() {
        assert_eq!(Aspect::Landscape16x9.default_size(), (1920, 1080));
        assert_eq!(Aspect::Portrait9x16.default_size(), (1080, 1920));
        assert_eq!(Aspect::Square1x1.default_size(), (1080, 1080));
    }
}
