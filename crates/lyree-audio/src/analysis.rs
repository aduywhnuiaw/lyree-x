use rustfft::num_complex::Complex32;
use rustfft::FftPlanner;

use crate::{AudioAnalysis, EnergyFrame, Section};

/// Tunable analysis parameters. The defaults target 22.05 kHz mono audio:
/// a 1024-sample Hann window (~46 ms) with a 256-sample hop (~11.6 ms).
#[derive(Debug, Clone, PartialEq)]
pub struct AnalysisParams {
    pub sample_rate: f32,
    pub frame_size: usize,
    pub hop: usize,
    pub beats_per_bar: u32,
    pub min_bpm: f64,
    pub max_bpm: f64,
}

impl Default for AnalysisParams {
    fn default() -> Self {
        Self {
            sample_rate: 22_050.0,
            frame_size: 1024,
            hop: 256,
            beats_per_bar: 4,
            min_bpm: 60.0,
            max_bpm: 200.0,
        }
    }
}

const LOW_BAND_HZ: f32 = 200.0;
const MID_BAND_HZ: f32 = 2_000.0;
const ENERGY_STEP_SECONDS: f64 = 0.05;
const MIN_SECTION_BARS: usize = 4;
const MAX_SECTIONS: usize = 24;

/// Analyze mono PCM samples. Deterministic: the same input always produces the
/// same analysis.
pub fn analyze(samples: &[f32], params: &AnalysisParams) -> AudioAnalysis {
    let empty = || AudioAnalysis::empty(params.beats_per_bar);
    if samples.len() < params.frame_size * 4 || params.hop == 0 || params.frame_size == 0 {
        return empty();
    }

    let duration = samples.len() as f64 / params.sample_rate as f64;
    let hop_seconds = params.hop as f64 / params.sample_rate as f64;
    // Spectral flux peaks on a window *containing* a transient, so a frame's
    // timestamp is the centre of its analysis window, not the window start.
    let window_center_seconds = params.frame_size as f64 * 0.5 / params.sample_rate as f64;

    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(params.frame_size);
    let mut window = vec![0f32; params.frame_size];
    for (index, value) in window.iter_mut().enumerate() {
        let phase = std::f32::consts::PI * 2.0 * index as f32 / params.frame_size as f32;
        *value = 0.5 - 0.5 * phase.cos();
    }

    let bin_hz = params.sample_rate / params.frame_size as f32;
    let low_bins = (LOW_BAND_HZ / bin_hz).round() as usize;
    let mid_bins = (MID_BAND_HZ / bin_hz).round() as usize;

    let frames = (samples.len().saturating_sub(params.frame_size)) / params.hop + 1;
    let mut buffer = vec![Complex32::new(0.0, 0.0); params.frame_size];
    let mut previous = vec![0f32; params.frame_size / 2 + 1];
    let mut current = vec![0f32; params.frame_size / 2 + 1];

    let mut flux = vec![0f32; frames];
    let mut low_flux = vec![0f32; frames];
    let mut rms = vec![0f32; frames];
    let mut low = vec![0f32; frames];
    let mut mid = vec![0f32; frames];
    let mut high = vec![0f32; frames];

    for frame in 0..frames {
        let start = frame * params.hop;
        let slice = &samples[start..start + params.frame_size];

        let mut sum_squares = 0f32;
        for (index, sample) in slice.iter().enumerate() {
            sum_squares += sample * sample;
            buffer[index] = Complex32::new(sample * window[index], 0.0);
        }
        rms[frame] = (sum_squares / params.frame_size as f32).sqrt();

        fft.process(&mut buffer);
        let scale = 1.0 / params.frame_size as f32;
        for (bin, value) in buffer.iter().take(current.len()).enumerate() {
            let magnitude = (value.norm() * scale).max(0.0);
            current[bin] = (1.0 + 10.0 * magnitude).ln();
        }

        let mut frame_flux = 0f32;
        let mut frame_low_flux = 0f32;
        let mut low_energy = 0f32;
        let mut mid_energy = 0f32;
        let mut high_energy = 0f32;
        for bin in 0..current.len() {
            let delta = current[bin] - previous[bin];
            if delta > 0.0 {
                frame_flux += delta;
                if bin < low_bins {
                    frame_low_flux += delta;
                }
            }
            let power = current[bin] * current[bin];
            if bin < low_bins {
                low_energy += power;
            } else if bin < mid_bins {
                mid_energy += power;
            } else {
                high_energy += power;
            }
        }
        flux[frame] = frame_flux / current.len() as f32;
        low_flux[frame] = frame_low_flux / low_bins.max(1) as f32;
        low[frame] = low_energy / low_bins.max(1) as f32;
        mid[frame] = mid_energy / (mid_bins.saturating_sub(low_bins)).max(1) as f32;
        high[frame] = high_energy / (current.len().saturating_sub(mid_bins)).max(1) as f32;
        previous.copy_from_slice(&current);
    }

    // Remove the slow trend so sustained pads do not read as onsets.
    let trend_window = (0.35 / hop_seconds).round().max(1.0) as usize;
    let trend = moving_average(&flux, trend_window);
    let low_trend = moving_average(&low_flux, trend_window);
    let mut onset_envelope = vec![0f32; frames];
    let mut beat_envelope = vec![0f32; frames];
    for frame in 0..frames {
        let broadband = (flux[frame] - trend[frame]).max(0.0);
        let low_band = (low_flux[frame] - low_trend[frame]).max(0.0);
        onset_envelope[frame] = broadband;
        // Bass/kick transients lead the grid; off-beat hats and noisy highs
        // should not pull the beat phase away from the kick drum.
        beat_envelope[frame] = broadband + 3.0 * low_band;
    }

    let tempo = estimate_tempo(&beat_envelope, hop_seconds, params);
    let mut bpm = tempo.bpm;
    let mut beat_duration = 60.0 / bpm.max(1.0);

    let phase = estimate_phase(&beat_envelope, tempo.period_frames);
    let mut offset = (phase * hop_seconds + window_center_seconds).rem_euclid(beat_duration);
    let onsets = detect_onsets(&onset_envelope, hop_seconds, window_center_seconds);
    let beat_peaks = detect_onset_peaks(&beat_envelope, hop_seconds, window_center_seconds);

    // Least-squares fit of beat index -> transient time removes the residual
    // BPM error and phase drift accumulated over a long track. Sub-frame peak
    // interpolation and window-centre timestamps keep the grid on the
    // audible transients rather than on the analysis window start.
    if let Some((fitted_offset, fitted_period)) = refine_grid(&beat_peaks, offset, beat_duration) {
        offset = fitted_offset;
        beat_duration = fitted_period;
        bpm = 60.0 / beat_duration;
    }
    if !offset.is_finite() {
        offset = 0.0;
    }

    let beats = beat_times(offset, beat_duration, duration);
    let downbeats = downbeats(
        &beats,
        &low,
        hop_seconds,
        window_center_seconds,
        params.beats_per_bar,
    );

    let alignment = beat_alignment(
        &beat_envelope,
        (offset - window_center_seconds) / hop_seconds,
        beat_duration / hop_seconds,
    );
    let confidence = (0.6 * tempo.confidence + 0.4 * alignment).clamp(0.0, 1.0);

    let energy = energy_frames(&rms, &low, &mid, &high, &flux, hop_seconds, duration);
    let sections = detect_sections(
        &rms,
        &low,
        &high,
        &flux,
        hop_seconds,
        window_center_seconds,
        duration,
        offset,
        beat_duration,
        params.beats_per_bar,
    );

    AudioAnalysis {
        version: 1,
        bpm,
        confidence,
        offset,
        beats_per_bar: params.beats_per_bar,
        duration,
        beats,
        downbeats,
        onsets,
        energy,
        sections,
        sample_rate: params.sample_rate as u32,
    }
}

#[derive(Debug, Clone, Copy)]
struct TempoEstimate {
    bpm: f64,
    period_frames: f64,
    confidence: f64,
}

fn estimate_tempo(env: &[f32], hop_seconds: f64, params: &AnalysisParams) -> TempoEstimate {
    let lag_min = ((60.0 / params.max_bpm) / hop_seconds).floor().max(2.0) as usize;
    let lag_max = (((60.0 / params.min_bpm) / hop_seconds).ceil() as usize).min(env.len() / 2);
    if lag_max <= lag_min {
        return TempoEstimate {
            bpm: 120.0,
            period_frames: 60.0 / 120.0 / hop_seconds,
            confidence: 0.0,
        };
    }

    // Autocorrelation over the low-frequency-weighted onset envelope finds how
    // strongly the pulse repeats; a tempo prior resolves octave/sub-beat
    // ambiguities (1.5-beat lag, half-time, double-time) into a human tempo.
    let acf = normalized_autocorrelation(env, lag_max);
    let mut scores = vec![0f64; lag_max + 1];
    let mut best_lag = lag_min;
    let mut best_score = f64::MIN;
    for lag in lag_min..=lag_max {
        let bpm = 60.0 / (lag as f64 * hop_seconds);
        let prior = (-0.5 * ((bpm / 118.0).log2() / 0.75).powi(2)).exp();
        let score = acf[lag] as f64 * (0.2 + 0.8 * prior);
        scores[lag] = score;
        if score > best_score {
            best_score = score;
            best_lag = lag;
        }
    }

    // The prior keeps double-time/half-time tracks near the human tempo, but
    // for genuinely fast material (170+ BPM) the half-lag still carries almost
    // the same periodicity: prefer the double tempo in that case.
    let mut chosen_lag = best_lag;
    while chosen_lag / 2 >= lag_min {
        let half = chosen_lag / 2;
        if acf[half] >= acf[chosen_lag] * 0.9 {
            chosen_lag = half;
        } else {
            break;
        }
    }
    let (peak_lag, _) = refine_peak(&acf, chosen_lag, lag_min, lag_max);
    let mean =
        (lag_min..=lag_max).map(|lag| scores[lag]).sum::<f64>() / (lag_max - lag_min + 1) as f64;
    let confidence = if best_score > 0.0 {
        ((best_score - mean) / best_score).clamp(0.0, 1.0)
    } else {
        0.0
    };

    let mut bpm = 60.0 / (peak_lag * hop_seconds);
    // Fold octave errors into a usable range; the UI still offers half/double.
    while bpm >= 180.0 {
        bpm /= 2.0;
    }
    while bpm > 0.0 && bpm < 70.0 {
        bpm *= 2.0;
    }

    TempoEstimate {
        bpm,
        period_frames: 60.0 / bpm / hop_seconds,
        confidence,
    }
}

fn refine_peak(values: &[f32], peak: usize, min: usize, max: usize) -> (f64, f32) {
    if peak <= min || peak >= max || peak + 1 >= values.len() {
        return (peak as f64, values[peak]);
    }
    let left = values[peak - 1] as f64;
    let center = values[peak] as f64;
    let right = values[peak + 1] as f64;
    let denominator = left - 2.0 * center + right;
    if denominator.abs() < 1e-9 {
        return (peak as f64, values[peak]);
    }
    let delta = 0.5 * (left - right) / denominator;
    let refined = peak as f64 + delta.clamp(-0.5, 0.5);
    (refined, (center - 0.25 * (left - right) * delta) as f32)
}

fn normalized_autocorrelation(env: &[f32], max_lag: usize) -> Vec<f32> {
    let limit = max_lag.min(env.len().saturating_sub(1));
    let mut out = vec![0f32; limit + 1];
    for lag in 1..=limit {
        let mut numerator = 0f32;
        let mut energy_a = 0f32;
        let mut energy_b = 0f32;
        for index in lag..env.len() {
            let a = env[index];
            let b = env[index - lag];
            numerator += a * b;
            energy_a += a * a;
            energy_b += b * b;
        }
        out[lag] = if energy_a > 0.0 && energy_b > 0.0 {
            numerator / (energy_a.sqrt() * energy_b.sqrt())
        } else {
            0.0
        };
    }
    out
}

fn estimate_phase(env: &[f32], period_frames: f64) -> f64 {
    if period_frames < 1.0 || env.is_empty() {
        return 0.0;
    }
    let candidates = period_frames.ceil() as usize;
    let mut best_phase = 0.0;
    let mut best_score = f64::MIN;
    for phase in 0..candidates {
        let mut position = phase as f64;
        let mut sum = 0.0;
        let mut count = 0usize;
        while position < env.len() as f64 {
            sum += sample_linear(env, position) as f64;
            count += 1;
            position += period_frames;
        }
        if count > 0 {
            let score = sum / count as f64;
            if score > best_score {
                best_score = score;
                best_phase = phase as f64;
            }
        }
    }
    best_phase
}

fn sample_linear(env: &[f32], position: f64) -> f32 {
    let index = position.floor() as usize;
    if index + 1 >= env.len() {
        return env.get(index).copied().unwrap_or(0.0);
    }
    let fraction = (position - index as f64) as f32;
    env[index] * (1.0 - fraction) + env[index + 1] * fraction
}

fn beat_alignment(env: &[f32], offset: f64, period_frames: f64) -> f64 {
    if env.is_empty() || period_frames < 1.0 {
        return 0.0;
    }
    let mut position = offset;
    if position < 0.0 {
        position += (-position / period_frames).ceil() * period_frames;
    }
    let mut at_beats = Vec::new();
    while position < env.len() as f64 {
        at_beats.push(sample_linear(env, position) as f64);
        position += period_frames;
    }
    let count = at_beats.len();
    if count < 4 {
        return 0.0;
    }
    let overall = env.iter().map(|value| *value as f64).sum::<f64>() / env.len() as f64;
    if overall <= 0.0 {
        return 0.0;
    }
    // Median resists a single huge edge transient (DC step, click at t=0),
    // while the active fraction makes sure most beats actually have a pulse.
    let median_at_beats = median_f64(&at_beats);
    let active = at_beats.iter().filter(|value| **value > overall).count() as f64 / count as f64;
    let peak_ratio = median_at_beats / (overall * 2.5);
    (peak_ratio * active).clamp(0.0, 1.0)
}

#[derive(Debug, Clone, Copy)]
struct OnsetPeak {
    /// Estimated transient time in seconds, corrected for analysis-window
    /// latency and interpolated to sub-frame precision.
    time: f64,
    strength: f32,
}

/// Parabolic vertex offset (in frames, in [-0.5, 0.5]) around a local maximum.
fn interpolate_peak_delta(left: f32, center: f32, right: f32) -> f64 {
    let denominator = left as f64 - 2.0 * center as f64 + right as f64;
    if denominator.abs() < 1e-9 {
        return 0.0;
    }
    let delta = 0.5 * (left as f64 - right as f64) / denominator;
    if delta.is_finite() {
        delta.clamp(-0.5, 0.5)
    } else {
        0.0
    }
}

fn detect_onset_peaks(env: &[f32], hop_seconds: f64, window_center_seconds: f64) -> Vec<OnsetPeak> {
    if env.len() < 3 {
        return Vec::new();
    }
    let mean = env.iter().map(|value| *value as f64).sum::<f64>() / env.len() as f64;
    let threshold = (mean * 1.4) as f32;
    let mut peaks = Vec::new();
    let mut last_time = f64::NEG_INFINITY;
    for index in 1..env.len() - 1 {
        let value = env[index];
        if value < threshold || value < env[index - 1] || value <= env[index + 1] {
            continue;
        }
        let delta = interpolate_peak_delta(env[index - 1], value, env[index + 1]);
        let time = (index as f64 + delta) * hop_seconds + window_center_seconds;
        if time - last_time < 0.045 {
            continue;
        }
        peaks.push(OnsetPeak {
            time: time.max(0.0),
            strength: value,
        });
        last_time = time;
        if peaks.len() >= 5_000 {
            break;
        }
    }
    peaks
}

fn detect_onsets(env: &[f32], hop_seconds: f64, window_center_seconds: f64) -> Vec<f64> {
    detect_onset_peaks(env, hop_seconds, window_center_seconds)
        .into_iter()
        .map(|peak| (peak.time * 1000.0).round() / 1000.0)
        .collect()
}

/// Fits `transient ≈ offset + k * period` over the strongest transient per
/// beat. Keeping one peak per beat ignores secondary bass/pad transients, and
/// sigma clipping rejects occasional off-grid hits. Returns `(offset, period)`
/// when the fit stays close to the coarse tempo.
fn refine_grid(peaks: &[OnsetPeak], offset: f64, beat_duration: f64) -> Option<(f64, f64)> {
    if peaks.len() < 8 || !offset.is_finite() || !beat_duration.is_finite() || beat_duration <= 0.0
    {
        return None;
    }
    let coarse_period = beat_duration;
    let mut current_offset = offset.rem_euclid(coarse_period);
    let mut current_period = coarse_period;
    let mut result = None;

    for _ in 0..3 {
        // One transient per beat: the strongest peak near the predicted grid.
        // The nearest-beat assignment tolerates coarse tempo drift because a
        // 0.2 % error stays well under half a beat even on a 3-minute track.
        let mut per_beat: std::collections::BTreeMap<i64, (f64, f32)> =
            std::collections::BTreeMap::new();
        for peak in peaks {
            if !peak.time.is_finite() || !peak.strength.is_finite() {
                continue;
            }
            let k = ((peak.time - current_offset) / current_period).round() as i64;
            let predicted = current_offset + k as f64 * current_period;
            if (peak.time - predicted).abs() > current_period * 0.45 {
                continue;
            }
            match per_beat.get(&k) {
                Some((_, strength)) if *strength >= peak.strength => {}
                _ => {
                    per_beat.insert(k, (peak.time, peak.strength));
                }
            }
        }
        if per_beat.len() < 8 {
            break;
        }
        let points: Vec<(f64, f64)> = per_beat
            .iter()
            .map(|(k, (time, _))| (*k as f64, *time))
            .collect();
        let Some((period, intercept)) = robust_line_fit(&points) else {
            break;
        };
        if !period.is_finite() || (period - coarse_period).abs() > coarse_period * 0.03 {
            break;
        }
        let wrapped = intercept.rem_euclid(period);
        if !wrapped.is_finite() {
            break;
        }
        current_offset = wrapped;
        current_period = period;
        result = Some((current_offset, current_period));
    }
    result
}

/// Least-squares line with sigma clipping; returns `(slope, intercept)`.
fn robust_line_fit(points: &[(f64, f64)]) -> Option<(f64, f64)> {
    if points.len() < 6 {
        return None;
    }
    let (slope, intercept) = line_fit(points)?;
    let residuals: Vec<f64> = points
        .iter()
        .map(|(k, time)| time - (intercept + slope * k))
        .collect();
    let median = median_f64(&residuals);
    let deviations: Vec<f64> = residuals.iter().map(|r| (r - median).abs()).collect();
    let mad = median_f64(&deviations);
    let threshold = (mad * 4.0).max(0.015);
    let kept: Vec<(f64, f64)> = points
        .iter()
        .zip(residuals.iter())
        .filter(|(_, residual)| (**residual - median).abs() <= threshold)
        .map(|(point, _)| *point)
        .collect();
    if kept.len() < 6 || kept.len() * 2 < points.len() {
        return None;
    }
    line_fit(&kept)
}

fn line_fit(points: &[(f64, f64)]) -> Option<(f64, f64)> {
    if points.len() < 2 {
        return None;
    }
    let n = points.len() as f64;
    let mean_k = points.iter().map(|(k, _)| *k).sum::<f64>() / n;
    let mean_t = points.iter().map(|(_, t)| *t).sum::<f64>() / n;
    let mut covariance = 0.0;
    let mut variance = 0.0;
    for (k, t) in points {
        let dk = k - mean_k;
        covariance += dk * (t - mean_t);
        variance += dk * dk;
    }
    if variance <= 1e-12 {
        return None;
    }
    let slope = covariance / variance;
    let intercept = mean_t - slope * mean_k;
    if slope.is_finite() && intercept.is_finite() {
        Some((slope, intercept))
    } else {
        None
    }
}

fn median_f64(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    sorted[sorted.len() / 2]
}

fn beat_times(offset: f64, beat_duration: f64, duration: f64) -> Vec<f64> {
    if beat_duration <= 0.0 || !offset.is_finite() {
        return Vec::new();
    }
    let mut beats = Vec::new();
    let mut time = offset;
    if time < 0.0 {
        time += (time / beat_duration).ceil().abs() * beat_duration;
    }
    while time <= duration + 1e-6 {
        beats.push((time * 1_000.0).round() / 1_000.0);
        time += beat_duration;
        if beats.len() > 20_000 {
            break;
        }
    }
    beats
}

fn downbeats(
    beats: &[f64],
    low: &[f32],
    hop_seconds: f64,
    window_center_seconds: f64,
    beats_per_bar: u32,
) -> Vec<f64> {
    let bar = beats_per_bar.max(1) as usize;
    if beats.is_empty() {
        return Vec::new();
    }
    let mut best_offset = 0usize;
    let mut best_score = f64::MIN;
    for candidate in 0..bar {
        let score: f64 = beats
            .iter()
            .enumerate()
            .filter(|(index, _)| index % bar == candidate)
            .map(|(_, time)| {
                let frame =
                    (((*time - window_center_seconds) / hop_seconds).round()).max(0.0) as usize;
                low.get(frame).copied().unwrap_or(0.0) as f64
            })
            .sum();
        if score > best_score {
            best_score = score;
            best_offset = candidate;
        }
    }
    beats
        .iter()
        .enumerate()
        .filter(|(index, _)| index % bar == best_offset)
        .map(|(_, time)| *time)
        .collect()
}

fn energy_frames(
    rms: &[f32],
    low: &[f32],
    mid: &[f32],
    high: &[f32],
    flux: &[f32],
    hop_seconds: f64,
    duration: f64,
) -> Vec<EnergyFrame> {
    let rms_scale = percentile(rms, 0.95).max(1e-6);
    let low_scale = percentile(low, 0.95).max(1e-6);
    let mid_scale = percentile(mid, 0.95).max(1e-6);
    let high_scale = percentile(high, 0.95).max(1e-6);

    let step = ((ENERGY_STEP_SECONDS / hop_seconds).round() as usize).max(1);
    let mut frames = Vec::new();
    let mut index = 0usize;
    while index < rms.len() {
        let time = index as f64 * hop_seconds;
        if time > duration {
            break;
        }
        frames.push(EnergyFrame {
            time: (time * 1_000.0).round() / 1_000.0,
            rms: (rms[index] / rms_scale).min(1.0) as f64,
            low: (low[index] / low_scale).min(1.0) as f64,
            mid: (mid[index] / mid_scale).min(1.0) as f64,
            high: (high[index] / high_scale).min(1.0) as f64,
            spectral_flux: flux[index] as f64,
        });
        index += step;
    }
    frames
}

const SECTION_NOVELTY_THRESHOLD: f32 = 0.45;

/// Relative difference between two bar-window means, bounded to [0, 1] and
/// softened by a small floor so near-silent bands do not amplify noise.
fn relative_change(left: f32, right: f32, scale: f32, floor: f32) -> f32 {
    let peak = left.abs().max(right.abs());
    let denominator = peak + scale * floor + 1e-9;
    (left - right).abs() / denominator
}

#[allow(clippy::too_many_arguments)]
fn detect_sections(
    rms: &[f32],
    low: &[f32],
    high: &[f32],
    flux: &[f32],
    hop_seconds: f64,
    window_center_seconds: f64,
    duration: f64,
    offset: f64,
    beat_duration: f64,
    beats_per_bar: u32,
) -> Vec<Section> {
    if !beat_duration.is_finite() || beat_duration <= 0.0 || duration <= 0.0 || !offset.is_finite()
    {
        return Vec::new();
    }
    let bar_duration = beat_duration * beats_per_bar.max(1) as f64;
    if !bar_duration.is_finite() || bar_duration <= 0.0 {
        return Vec::new();
    }
    // Bar lines follow the beat grid phase so section boundaries snap to the
    // musical bars rather than to arbitrary multiples of the bar length.
    let bar_origin = offset.rem_euclid(bar_duration);
    let bar_count = (((duration - bar_origin).max(0.0) / bar_duration).ceil() as usize).max(1);
    let mut bar_rms = vec![0f32; bar_count];
    let mut bar_low = vec![0f32; bar_count];
    let mut bar_high = vec![0f32; bar_count];
    let mut bar_flux = vec![0f32; bar_count];
    let mut bar_counts = vec![0usize; bar_count];

    let frames = rms.len();
    for frame in 0..frames {
        let time = frame as f64 * hop_seconds + window_center_seconds;
        let relative = time - bar_origin;
        let bar = if relative < 0.0 {
            0
        } else {
            (relative / bar_duration).floor() as usize
        };
        if bar >= bar_count {
            continue;
        }
        bar_rms[bar] += rms[frame];
        bar_low[bar] += low[frame];
        bar_high[bar] += high[frame];
        bar_flux[bar] += flux[frame];
        bar_counts[bar] += 1;
    }
    for bar in 0..bar_count {
        let count = bar_counts[bar].max(1) as f32;
        bar_rms[bar] /= count;
        bar_low[bar] /= count;
        bar_high[bar] /= count;
        bar_flux[bar] /= count;
    }

    let mean_of = |values: &[f32]| {
        values.iter().map(|value| *value as f64).sum::<f64>() / values.len().max(1) as f64
    };
    let scale_rms = mean_of(&bar_rms).max(1e-9) as f32;
    let scale_low = mean_of(&bar_low).max(1e-9) as f32;
    let scale_high = mean_of(&bar_high).max(1e-9) as f32;
    let scale_flux = mean_of(&bar_flux).max(1e-9) as f32;
    let median = percentile(&bar_rms, 0.5).max(1e-6);
    let median_flux = percentile(&bar_flux, 0.5).max(1e-9);

    let mut boundaries = vec![0usize];
    if bar_count >= MIN_SECTION_BARS * 2 {
        let window = 2usize;
        let mut candidates: Vec<(usize, f32)> = Vec::new();
        let last_candidate = bar_count.saturating_sub(MIN_SECTION_BARS);
        for bar in window..=bar_count.saturating_sub(window) {
            if bar < MIN_SECTION_BARS || bar > last_candidate {
                continue;
            }
            let novelty =
                1.0 * relative_change(
                    mean_range(&bar_rms, bar - window, bar),
                    mean_range(&bar_rms, bar, bar + window),
                    scale_rms,
                    0.05,
                ) + 0.6
                    * relative_change(
                        mean_range(&bar_low, bar - window, bar),
                        mean_range(&bar_low, bar, bar + window),
                        scale_low,
                        0.05,
                    )
                    + 0.5
                        * relative_change(
                            mean_range(&bar_high, bar - window, bar),
                            mean_range(&bar_high, bar, bar + window),
                            scale_high,
                            0.05,
                        )
                    + 0.6
                        * relative_change(
                            mean_range(&bar_flux, bar - window, bar),
                            mean_range(&bar_flux, bar, bar + window),
                            scale_flux,
                            0.05,
                        );
            if novelty > SECTION_NOVELTY_THRESHOLD {
                candidates.push((bar, novelty));
            }
        }
        candidates.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        let mut chosen: Vec<usize> = Vec::new();
        for (bar, _) in candidates {
            if chosen.len() >= MAX_SECTIONS - 1 {
                break;
            }
            if chosen
                .iter()
                .any(|existing| existing.abs_diff(bar) < MIN_SECTION_BARS)
            {
                continue;
            }
            chosen.push(bar);
        }
        chosen.sort_unstable();
        boundaries.extend(chosen);
        boundaries.push(bar_count);
    } else {
        boundaries.push(bar_count);
    }

    let mut sections = Vec::new();
    for pair in boundaries.windows(2) {
        let start_bar = pair[0];
        let end_bar = pair[1];
        if end_bar <= start_bar {
            continue;
        }
        let start = if start_bar == 0 {
            0.0
        } else {
            (bar_origin + start_bar as f64 * bar_duration).min(duration)
        };
        let end = (bar_origin + end_bar as f64 * bar_duration).min(duration);
        if end - start < bar_duration * 0.5 {
            continue;
        }
        let energy = (mean_range(&bar_rms, start_bar, end_bar) / median).clamp(0.0, 2.0) / 2.0;
        let label = section_label(
            &bar_rms,
            &bar_flux,
            start_bar,
            end_bar,
            median,
            median_flux,
            start_bar == 0,
            end_bar >= bar_count,
        );
        sections.push(Section {
            start: (start * 1_000.0).round() / 1_000.0,
            end: (end * 1_000.0).round() / 1_000.0,
            label: label.to_string(),
            energy: energy as f64,
        });
    }
    sections
}

#[allow(clippy::too_many_arguments)]
fn section_label(
    rms: &[f32],
    flux: &[f32],
    start: usize,
    end: usize,
    median_rms: f32,
    median_flux: f32,
    is_first: bool,
    is_last: bool,
) -> &'static str {
    let energy = mean_range(rms, start, end);
    let flux_mean = mean_range(flux, start, end);
    if is_first && energy < median_rms * 0.9 {
        "intro"
    } else if is_last && energy < median_rms * 0.9 {
        "outro"
    } else if energy > median_rms * 1.15 {
        "chorus"
    } else if energy < median_rms * 0.7
        || (flux_mean < median_flux * 0.35 && energy <= median_rms * 1.1)
    {
        "break"
    } else {
        "verse"
    }
}

fn mean_range(values: &[f32], start: usize, end: usize) -> f32 {
    let end = end.min(values.len());
    if start >= end {
        return 0.0;
    }
    values[start..end].iter().copied().sum::<f32>() / (end - start) as f32
}

fn moving_average(values: &[f32], window: usize) -> Vec<f32> {
    if values.is_empty() {
        return Vec::new();
    }
    let window = window.max(1);
    let mut prefix = vec![0f64; values.len() + 1];
    for (index, value) in values.iter().enumerate() {
        prefix[index + 1] = prefix[index] + *value as f64;
    }
    let mut out = vec![0f32; values.len()];
    for (index, value) in out.iter_mut().enumerate() {
        let start = index.saturating_sub(window / 2);
        let end = (index + window / 2 + 1).min(values.len());
        *value = ((prefix[end] - prefix[start]) / (end - start) as f64) as f32;
    }
    out
}

fn percentile(values: &[f32], fraction: f64) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let index = ((sorted.len() - 1) as f64 * fraction.clamp(0.0, 1.0)).round() as usize;
    sorted[index]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn click_track(bpm: f64, offset: f64, seconds: f64, sample_rate: f32) -> Vec<f32> {
        let samples = (seconds * sample_rate as f64) as usize;
        let mut out = vec![0f32; samples];
        let beat = 60.0 / bpm;
        let mut time = offset;
        while time < seconds {
            let start = (time * sample_rate as f64) as usize;
            for index in 0..((0.02 * sample_rate as f64) as usize) {
                if start + index < samples {
                    // Short decaying noise burst reads as a broadband transient.
                    let envelope = (-(index as f32) / (0.004 * sample_rate)).exp();
                    let pseudo_noise = ((index * 1103515245 + 12345) as f32 * 0.0000001).sin();
                    out[start + index] += envelope * pseudo_noise * 0.8;
                }
            }
            time += beat;
        }
        out
    }

    fn assert_close(actual: f64, expected: f64, tolerance: f64) {
        assert!(
            (actual - expected).abs() <= tolerance,
            "expected {expected} ± {tolerance}, got {actual}"
        );
    }

    #[test]
    fn detects_tempo_of_click_track() {
        let params = AnalysisParams::default();
        let samples = click_track(120.0, 0.0, 20.0, params.sample_rate);
        let analysis = analyze(&samples, &params);
        assert_close(analysis.bpm, 120.0, 2.0);
        assert!(
            analysis.confidence > 0.3,
            "confidence {}",
            analysis.confidence
        );
        assert!(analysis.beats.len() > 20);
    }

    #[test]
    fn detects_offset_of_shifted_grid() {
        let params = AnalysisParams::default();
        let samples = click_track(120.0, 0.25, 20.0, params.sample_rate);
        let analysis = analyze(&samples, &params);
        assert_close(analysis.bpm, 120.0, 2.0);
        let distance = (analysis.offset - 0.25).abs();
        let wrapped = distance.min((60.0 / analysis.bpm - distance).abs());
        assert!(
            wrapped < 0.04,
            "offset {} (bpm {})",
            analysis.offset,
            analysis.bpm
        );
    }

    #[test]
    fn detects_half_time_tempo() {
        let params = AnalysisParams::default();
        let samples = click_track(90.0, 0.0, 20.0, params.sample_rate);
        let analysis = analyze(&samples, &params);
        assert_close(analysis.bpm, 90.0, 2.0);
    }

    #[test]
    fn energy_bands_separate_bass_from_treble() {
        let params = AnalysisParams::default();
        let sample_rate = params.sample_rate;
        let make_tone = |frequency: f32| {
            let seconds = 8.0;
            let samples = (seconds * sample_rate) as usize;
            (0..samples)
                .map(|index| {
                    let phase = 2.0 * std::f32::consts::PI * frequency * index as f32 / sample_rate;
                    phase.sin() * 0.5
                })
                .collect::<Vec<f32>>()
        };

        let bass = analyze(&make_tone(60.0), &params);
        let treble = analyze(&make_tone(6_000.0), &params);
        let bass_low =
            bass.energy.iter().map(|frame| frame.low).sum::<f64>() / bass.energy.len() as f64;
        let bass_high =
            bass.energy.iter().map(|frame| frame.high).sum::<f64>() / bass.energy.len() as f64;
        let treble_low =
            treble.energy.iter().map(|frame| frame.low).sum::<f64>() / treble.energy.len() as f64;
        let treble_high =
            treble.energy.iter().map(|frame| frame.high).sum::<f64>() / treble.energy.len() as f64;

        assert!(bass_low > bass_high * 2.0);
        assert!(treble_high > treble_low * 2.0);
    }

    #[test]
    fn detects_sections_on_energy_change() {
        let params = AnalysisParams::default();
        let sample_rate = params.sample_rate;
        let seconds = 24.0f64;
        let samples = (seconds * sample_rate as f64) as usize;
        let mut audio = vec![0f32; samples];
        for (index, sample) in audio.iter_mut().enumerate() {
            let time = index as f32 / sample_rate;
            let amp = if (index as f64) < samples as f64 / 2.0 {
                0.05
            } else {
                0.5
            };
            *sample = (2.0 * std::f32::consts::PI * 220.0 * time).sin() * amp;
        }
        let analysis = analyze(&audio, &params);
        assert!(
            analysis.sections.len() >= 2,
            "sections: {:?}",
            analysis.sections
        );
        let boundary = analysis.sections[1].start;
        assert!(
            (boundary - seconds / 2.0).abs() < 4.0,
            "boundary {boundary} not near {}",
            seconds / 2.0
        );
    }

    #[test]
    fn analysis_is_deterministic() {
        let params = AnalysisParams::default();
        let samples = click_track(128.0, 0.0, 12.0, params.sample_rate);
        let first = analyze(&samples, &params);
        let second = analyze(&samples, &params);
        assert_eq!(first, second);
    }

    #[test]
    fn short_input_returns_empty_analysis() {
        let params = AnalysisParams::default();
        let analysis = analyze(&[0.0; 100], &params);
        assert_eq!(analysis.bpm, 0.0);
        assert!(analysis.beats.is_empty());
    }

    fn groove_track(bpm: f64, offset: f64, seconds: f64, sample_rate: f32) -> Vec<f32> {
        let total = (seconds * sample_rate as f64) as usize;
        let mut out = vec![0f32; total];
        let beat = 60.0 / bpm;
        let mut beat_index = 0usize;
        let mut time = offset;
        while time < seconds {
            let start = (time * sample_rate as f64) as usize;
            let kick_len = (0.2 * sample_rate as f64) as usize;
            for index in 0..kick_len {
                if start + index >= total {
                    break;
                }
                let t = index as f32 / sample_rate;
                let env = (-t * 16.0).exp();
                let freq = 52.0 + 120.0 * (-t * 36.0).exp();
                out[start + index] += (2.0 * std::f32::consts::PI * freq * t).sin() * env * 0.85;
            }
            // Off-beat hat adds broadband high-frequency transients.
            let hat_start = ((time + beat * 0.5) * sample_rate as f64) as usize;
            let hat_len = (0.035 * sample_rate as f64) as usize;
            for index in 0..hat_len {
                if hat_start + index >= total {
                    break;
                }
                let env = (-(index as f32) / (0.008 * sample_rate)).exp();
                let noise = ((index * 2654435761 + 97531) as f32 * 0.00000037).sin();
                out[hat_start + index] += env * noise * 0.22;
            }
            // A quiet sustained pad on every bar simulates musical content that
            // the onset detector should ignore.
            if beat_index % 4 == 0 {
                let pad_start = (time * sample_rate as f64) as usize;
                let pad_len = (beat * 4.0 * 0.85 * sample_rate as f64) as usize;
                for index in 0..pad_len {
                    if pad_start + index >= total {
                        break;
                    }
                    let t = index as f32 / sample_rate;
                    let fade = ((index as f32) / (0.08 * sample_rate)).min(1.0)
                        * ((pad_len - index) as f32 / (0.12 * sample_rate)).min(1.0);
                    let phase = 2.0 * std::f32::consts::PI * 220.0 * t;
                    out[pad_start + index] +=
                        (phase.sin() + 0.5 * (phase * 1.5).sin()) * 0.035 * fade;
                }
            }
            beat_index += 1;
            time += beat;
        }
        out
    }

    #[test]
    fn tracks_tempos_across_range_within_one_bpm() {
        let params = AnalysisParams::default();
        for bpm in [75.0, 100.0, 124.0, 172.0] {
            let samples = groove_track(bpm, 0.0, 24.0, params.sample_rate);
            let analysis = analyze(&samples, &params);
            assert_close(analysis.bpm, bpm, 1.0);
            assert!(
                analysis.confidence > 0.3,
                "bpm {bpm}: confidence {}",
                analysis.confidence
            );
        }
    }

    #[test]
    fn downbeats_are_spaced_by_one_bar() {
        let params = AnalysisParams::default();
        let samples = click_track(120.0, 0.0, 20.0, params.sample_rate);
        let analysis = analyze(&samples, &params);
        assert!(analysis.downbeats.len() >= 3);
        let bar = 4.0 * 60.0 / analysis.bpm;
        let spacing = analysis.downbeats[1] - analysis.downbeats[0];
        assert!((spacing - bar).abs() < 0.02, "spacing {spacing}, bar {bar}");
    }

    #[test]
    fn analyzes_three_minute_track_within_budget() {
        let params = AnalysisParams::default();
        let samples = click_track(128.0, 0.0, 180.0, params.sample_rate);
        let started = std::time::Instant::now();
        let analysis = analyze(&samples, &params);
        let elapsed = started.elapsed();
        assert_close(analysis.bpm, 128.0, 1.0);
        assert!(
            analysis.beats.len() > 300,
            "beats: {}",
            analysis.beats.len()
        );
        assert!(elapsed.as_secs_f64() < 30.0, "analysis took {elapsed:?}");
    }

    fn add_kick(out: &mut [f32], start_time: f64, gain: f32, sample_rate: f32) {
        let start = (start_time * sample_rate as f64).round() as usize;
        let len = (0.22 * sample_rate as f64) as usize;
        for index in 0..len {
            if start + index >= out.len() {
                break;
            }
            let t = index as f32 / sample_rate;
            let env = (-t * 15.0).exp() * gain;
            let freq = 48.0 + 130.0 * (-t * 38.0).exp();
            out[start + index] += (2.0 * std::f32::consts::PI * freq * t).sin() * env;
        }
    }

    fn add_hat(out: &mut [f32], start_time: f64, gain: f32, sample_rate: f32) {
        let start = (start_time * sample_rate as f64).round() as usize;
        let len = (0.045 * sample_rate as f64) as usize;
        let mut prev = 0f32;
        for index in 0..len {
            if start + index >= out.len() {
                break;
            }
            let t = index as f32 / sample_rate;
            let env = (-t * 90.0).exp() * gain;
            let white = (((index as u32)
                .wrapping_mul(2_654_435_761)
                .wrapping_add(97_531)) as f32
                * 0.000_000_37)
                .sin();
            let hp = white - prev;
            prev = white;
            out[start + index] += hp * env;
        }
    }

    fn add_bass(
        out: &mut [f32],
        start_time: f64,
        length: f64,
        freq: f32,
        gain: f32,
        sample_rate: f32,
    ) {
        let start = (start_time * sample_rate as f64).round() as usize;
        let len = (length * sample_rate as f64) as usize;
        for index in 0..len {
            if start + index >= out.len() {
                break;
            }
            let t = index as f32 / sample_rate;
            let env = (index as f32 / 40.0).min(1.0) * (-t * 2.2).exp();
            let saw = (2.0 * std::f32::consts::PI * freq * t).sin()
                + 0.3 * (4.0 * std::f32::consts::PI * freq * t).sin();
            out[start + index] += saw * env * gain;
        }
    }

    fn add_pad(
        out: &mut [f32],
        start_time: f64,
        length: f64,
        gain: f32,
        freqs: &[f32],
        sample_rate: f32,
    ) {
        let start = (start_time * sample_rate as f64).round() as usize;
        let len = (length * sample_rate as f64) as usize;
        let fade_samples = 0.12 * sample_rate;
        for index in 0..len {
            if start + index >= out.len() {
                break;
            }
            let t = index as f32 / sample_rate;
            let fade_in = (index as f32 / fade_samples).min(1.0);
            let fade_out = ((len - index) as f32 / fade_samples).min(1.0);
            let mut value = 0f32;
            for freq in freqs {
                value += (2.0 * std::f32::consts::PI * freq * t).sin();
            }
            out[start + index] += value / freqs.len() as f32 * gain * fade_in * fade_out;
        }
    }

    const SECTION_BOUNDARIES_SECONDS: [f64; 6] = [0.0, 16.0, 48.0, 80.0, 96.0, 112.0];
    const MULTI_SECTION_SECONDS: f64 = 112.0;

    fn multi_section_track(sample_rate: f32) -> Vec<f32> {
        let bpm = 120.0;
        let offset = 0.15;
        let beat = 60.0 / bpm;
        let bar = beat * 4.0;
        let total = (MULTI_SECTION_SECONDS * sample_rate as f64) as usize;
        let mut out = vec![0f32; total];

        // Quiet pad intro (8 bars).
        add_pad(
            &mut out,
            offset,
            8.0 * bar,
            0.16,
            &[220.0, 277.18, 329.63],
            sample_rate,
        );
        // Kick/bass verse (16 bars).
        add_pad(
            &mut out,
            offset + 8.0 * bar,
            16.0 * bar,
            0.11,
            &[146.83, 185.0, 220.0],
            sample_rate,
        );
        // Louder chorus with hats, brighter pad and stronger bass (16 bars).
        add_pad(
            &mut out,
            offset + 24.0 * bar,
            16.0 * bar,
            0.24,
            &[220.0, 277.18, 329.63, 440.0],
            sample_rate,
        );
        // Break without drums, brighter pad (8 bars).
        add_pad(
            &mut out,
            offset + 40.0 * bar,
            8.0 * bar,
            0.30,
            &[293.66, 369.99, 440.0],
            sample_rate,
        );
        // Quiet outro (8 bars).
        add_pad(
            &mut out,
            offset + 48.0 * bar,
            8.0 * bar,
            0.16,
            &[220.0, 277.18, 329.63],
            sample_rate,
        );

        let mut beat_index = 0usize;
        let mut time = offset;
        while time < MULTI_SECTION_SECONDS {
            let section = if time < 16.0 {
                0
            } else if time < 48.0 {
                1
            } else if time < 80.0 {
                2
            } else if time < 96.0 {
                3
            } else {
                4
            };
            match section {
                1 => {
                    add_kick(&mut out, time, 0.72, sample_rate);
                    add_bass(
                        &mut out,
                        time,
                        beat * 0.8,
                        if beat_index % 2 == 0 { 55.0 } else { 41.2 },
                        0.20,
                        sample_rate,
                    );
                }
                2 => {
                    add_kick(&mut out, time, 0.88, sample_rate);
                    add_hat(&mut out, time + beat * 0.5, 0.28, sample_rate);
                    add_bass(
                        &mut out,
                        time,
                        beat * 0.85,
                        if beat_index % 2 == 0 { 55.0 } else { 41.2 },
                        0.32,
                        sample_rate,
                    );
                }
                _ => {}
            }
            beat_index += 1;
            time += beat;
        }
        out
    }

    fn circular_error(actual: f64, expected: f64, period: f64) -> f64 {
        let difference = (actual - expected).rem_euclid(period);
        difference.min(period - difference)
    }

    #[test]
    fn groove_offsets_align_with_transients_within_10ms() {
        let params = AnalysisParams::default();
        let sample_rate = params.sample_rate;
        for (bpm, offset) in [
            (75.0, 0.3),
            (90.0, 0.4),
            (120.0, 0.15),
            (128.0, 0.25),
            (140.0, 0.125),
        ] {
            let samples = groove_track(bpm, offset, 20.0, sample_rate);
            let analysis = analyze(&samples, &params);
            assert_close(analysis.bpm, bpm, 0.5);
            let period = 60.0 / analysis.bpm;
            assert!(
                analysis.offset >= 0.0 && analysis.offset < period + 1e-9,
                "offset {} not wrapped into [0, {period})",
                analysis.offset
            );
            let error = circular_error(analysis.offset, offset, period);
            assert!(
                error <= 0.010,
                "bpm {bpm}: offset {} is {:.1} ms from true {offset}",
                analysis.offset,
                error * 1000.0
            );
        }
    }

    #[test]
    fn detects_intro_verse_chorus_break_outro_sections() {
        let params = AnalysisParams::default();
        let samples = multi_section_track(params.sample_rate);
        let analysis = analyze(&samples, &params);
        assert_close(analysis.bpm, 120.0, 0.5);
        let period = 60.0 / analysis.bpm;
        assert!(
            circular_error(analysis.offset, 0.15, period) <= 0.010,
            "offset {}",
            analysis.offset
        );
        let labels: Vec<&str> = analysis
            .sections
            .iter()
            .map(|section| section.label.as_str())
            .collect();
        assert_eq!(
            labels,
            vec!["intro", "verse", "chorus", "break", "outro"],
            "sections: {:?}",
            analysis.sections
        );
        let bar = 4.0 * 60.0 / analysis.bpm;
        let expected_starts = [
            0.15 + 8.0 * bar,
            0.15 + 24.0 * bar,
            0.15 + 40.0 * bar,
            0.15 + 48.0 * bar,
        ];
        for (index, expected) in expected_starts.iter().enumerate() {
            let actual = analysis.sections[index + 1].start;
            assert!(
                (actual - expected).abs() <= 4.0,
                "section {} starts at {actual}, expected near {expected} ({:?})",
                index + 1,
                SECTION_BOUNDARIES_SECONDS
            );
        }
        assert_close(analysis.sections[0].start, 0.0, 1e-3);
        assert!((analysis.sections.last().unwrap().end - MULTI_SECTION_SECONDS).abs() < 0.05);
        assert!(analysis.sections[0].energy < analysis.sections[1].energy);
        assert!(analysis.sections[1].energy < analysis.sections[2].energy);
        assert!(analysis.sections[4].energy < analysis.sections[1].energy);
    }

    #[test]
    fn resolves_half_and_double_tempo_ambiguity() {
        let params = AnalysisParams::default();
        let sample_rate = params.sample_rate;
        for (expected, confused_with) in [(86.0, 172.0), (172.0, 86.0)] {
            for samples in [
                click_track(expected, 0.1, 20.0, sample_rate),
                groove_track(expected, 0.1, 20.0, sample_rate),
            ] {
                let analysis = analyze(&samples, &params);
                assert_close(analysis.bpm, expected, 1.0);
                assert!(
                    (analysis.bpm - confused_with).abs() > 10.0,
                    "expected {expected} BPM, got {}",
                    analysis.bpm
                );
                assert!(
                    analysis.confidence > 0.3,
                    "confidence {} at {expected} BPM",
                    analysis.confidence
                );
            }
        }
    }

    #[test]
    fn very_short_audio_is_finite_and_low_confidence() {
        let params = AnalysisParams::default();
        let sample_rate = params.sample_rate;
        for seconds in [0.3, 0.5] {
            let samples = groove_track(120.0, 0.1, seconds, sample_rate);
            let analysis = analyze(&samples, &params);
            assert!(analysis.bpm.is_finite() && analysis.bpm > 0.0);
            assert!(analysis.offset.is_finite() && analysis.offset >= 0.0);
            assert!(analysis.confidence.is_finite() && analysis.confidence < 0.5);
            assert!(
                analysis.offset < 60.0 / analysis.bpm + 1e-9,
                "offset {} outside beat duration",
                analysis.offset
            );
            for frame in &analysis.energy {
                assert!(
                    frame.rms.is_finite()
                        && frame.low.is_finite()
                        && frame.mid.is_finite()
                        && frame.high.is_finite()
                        && frame.spectral_flux.is_finite()
                );
            }
            for section in &analysis.sections {
                assert!(section.start.is_finite() && section.end.is_finite());
                assert!(section.energy.is_finite());
            }
        }
    }

    #[test]
    fn silence_only_input_is_finite_and_has_zero_confidence() {
        let params = AnalysisParams::default();
        let samples = vec![0f32; (10.0 * params.sample_rate as f64) as usize];
        let analysis = analyze(&samples, &params);
        assert!(analysis.bpm.is_finite());
        assert!(analysis.offset.is_finite());
        assert!(
            analysis.confidence < 0.05,
            "confidence {} on silence",
            analysis.confidence
        );
        assert!(analysis.onsets.is_empty());
        assert!(analysis.beats.iter().all(|time| time.is_finite()));
        assert!(analysis.sections.len() <= 1);
        for frame in &analysis.energy {
            assert!(frame.rms.is_finite() && frame.low.is_finite());
        }
    }

    #[test]
    fn dc_offset_is_rejected_but_groove_survives_dc_contamination() {
        let params = AnalysisParams::default();
        let sample_rate = params.sample_rate;
        let dc = vec![0.25f32; (10.0 * sample_rate as f64) as usize];
        let dc_analysis = analyze(&dc, &params);
        assert!(dc_analysis.bpm.is_finite() && dc_analysis.offset.is_finite());
        assert!(
            dc_analysis.confidence < 0.2,
            "confidence {} for pure DC",
            dc_analysis.confidence
        );

        let mut groove = groove_track(120.0, 0.2, 20.0, sample_rate);
        for sample in &mut groove {
            *sample += 0.25;
        }
        let analysis = analyze(&groove, &params);
        assert_close(analysis.bpm, 120.0, 1.0);
        let period = 60.0 / analysis.bpm;
        let error = circular_error(analysis.offset, 0.2, period);
        assert!(
            error <= 0.015,
            "offset {} is {:.1} ms from true 0.2 with DC",
            analysis.offset,
            error * 1000.0
        );
        assert!(
            analysis.confidence > 0.3,
            "confidence {} with DC",
            analysis.confidence
        );
    }

    #[test]
    fn respects_sample_rate_parameter() {
        let params = AnalysisParams {
            sample_rate: 44_100.0,
            ..AnalysisParams::default()
        };
        let samples = groove_track(120.0, 0.2, 16.0, params.sample_rate);
        let analysis = analyze(&samples, &params);
        assert_eq!(analysis.sample_rate, 44_100);
        assert_close(analysis.bpm, 120.0, 0.5);
        let period = 60.0 / analysis.bpm;
        assert!(
            circular_error(analysis.offset, 0.2, period) <= 0.015,
            "offset {}",
            analysis.offset
        );
    }

    #[test]
    fn white_noise_has_low_confidence_and_finite_result() {
        let params = AnalysisParams::default();
        let total = (15.0 * params.sample_rate as f64) as usize;
        let mut state = 0x1234_5678u32;
        let samples: Vec<f32> = (0..total)
            .map(|_| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                ((state >> 8) as f32 / 16_777_216.0 - 0.5) * 0.4
            })
            .collect();
        let analysis = analyze(&samples, &params);
        assert!(analysis.bpm.is_finite() && analysis.offset.is_finite());
        assert!(
            analysis.confidence < 0.5,
            "confidence {} for white noise",
            analysis.confidence
        );
    }
}
