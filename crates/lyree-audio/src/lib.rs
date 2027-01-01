use serde::{Deserialize, Serialize};

pub mod analysis;

pub use analysis::{analyze, AnalysisParams};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BpmEstimate {
    pub bpm: f64,
    pub confidence: f64,
    pub offset: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BeatGrid {
    pub bpm: f64,
    pub offset: f64,
    pub beats_per_bar: u32,
}

impl BeatGrid {
    pub fn new(bpm: f64, offset: f64, beats_per_bar: u32) -> Result<Self, String> {
        if !bpm.is_finite() || bpm <= 0.0 {
            return Err("BPM must be finite and greater than zero".to_string());
        }
        if !offset.is_finite() {
            return Err("offset must be finite".to_string());
        }
        if beats_per_bar == 0 {
            return Err("beats_per_bar must be greater than zero".to_string());
        }
        Ok(Self {
            bpm,
            offset,
            beats_per_bar,
        })
    }

    pub fn beat_duration(&self) -> f64 {
        60.0 / self.bpm
    }

    pub fn time_of_beat(&self, index: i64) -> f64 {
        self.offset + index as f64 * self.beat_duration()
    }

    pub fn nearest_beat(&self, time: f64) -> i64 {
        ((time - self.offset) / self.beat_duration()).round() as i64
    }

    pub fn bar_of_beat(&self, index: i64) -> i64 {
        index.div_euclid(self.beats_per_bar as i64)
    }

    pub fn beat_in_bar(&self, index: i64) -> i64 {
        index.rem_euclid(self.beats_per_bar as i64)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EnergyFrame {
    pub time: f64,
    pub rms: f64,
    pub low: f64,
    pub mid: f64,
    pub high: f64,
    pub spectral_flux: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Section {
    pub start: f64,
    pub end: f64,
    pub label: String,
    pub energy: f64,
}

impl Section {
    pub fn duration(&self) -> f64 {
        self.end - self.start
    }
}

/// Full analysis result for one audio track. Serialized into the project and
/// into the analysis cache, so the shape is part of the project contract.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AudioAnalysis {
    pub version: u32,
    pub bpm: f64,
    pub confidence: f64,
    pub offset: f64,
    pub beats_per_bar: u32,
    pub duration: f64,
    pub beats: Vec<f64>,
    pub downbeats: Vec<f64>,
    pub onsets: Vec<f64>,
    pub energy: Vec<EnergyFrame>,
    pub sections: Vec<Section>,
    pub sample_rate: u32,
}

impl AudioAnalysis {
    pub fn empty(beats_per_bar: u32) -> Self {
        Self {
            version: 1,
            bpm: 0.0,
            confidence: 0.0,
            offset: 0.0,
            beats_per_bar,
            duration: 0.0,
            beats: Vec::new(),
            downbeats: Vec::new(),
            onsets: Vec::new(),
            energy: Vec::new(),
            sections: Vec::new(),
            sample_rate: 0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grid_positions_are_exact_at_128_bpm() {
        let grid = BeatGrid::new(128.0, 0.0, 4).unwrap();
        assert!((grid.beat_duration() - 0.46875).abs() < 1e-12);
        assert!((grid.time_of_beat(8) - 3.75).abs() < 1e-12);
    }

    #[test]
    fn nearest_beat_rounds() {
        let grid = BeatGrid::new(120.0, 0.0, 4).unwrap();
        assert_eq!(grid.nearest_beat(2.2), 4);
        assert_eq!(grid.nearest_beat(2.4), 5);
    }

    #[test]
    fn bar_and_beat_in_bar() {
        let grid = BeatGrid::new(120.0, 0.0, 4).unwrap();
        assert_eq!(grid.bar_of_beat(9), 2);
        assert_eq!(grid.beat_in_bar(9), 1);
    }

    #[test]
    fn invalid_grid_is_rejected() {
        assert!(BeatGrid::new(0.0, 0.0, 4).is_err());
        assert!(BeatGrid::new(120.0, 0.0, 0).is_err());
    }

    #[test]
    fn section_duration() {
        let section = Section {
            start: 10.0,
            end: 14.5,
            label: "drop".to_string(),
            energy: 0.9,
        };
        assert_eq!(section.duration(), 4.5);
    }
}
