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
    let mut offset = (phase * hop_seconds).rem_euclid(beat_duration);
    let onsets = detect_onsets(&onset_envelope, hop_seconds);
    let beat_onsets = detect_onsets(&beat_envelope, hop_seconds);

    // Pull the grid onto the nearest transients when they agree.
    if let Some(adjust) = refine_offset(&beat_onsets, offset, beat_duration) {
        offset = (offset + adjust).rem_euclid(beat_duration);
    }
    // Least-squares fit of beat index → onset time removes the residual BPM
    // error and phase drift accumulated over a long track.
    if let Some((fitted_offset, fitted_period)) = refine_grid(&beat_onsets, offset, beat_duration) {
        offset = fitted_offset;
        beat_duration = fitted_period;
        bpm = 60.0 / beat_duration;
    }
    if !offset.is_finite() {
        offset = 0.0;
    }

    let beats = beat_times(offset, beat_duration, duration);
    let downbeats = downbeats(&beats, &low, hop_seconds, params.beats_per_bar);

    let alignment = beat_alignment(
        &beat_envelope,
        offset / hop_seconds,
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
        duration,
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
    let start = offset;
    let mut sum = 0.0;
    let mut count = 0usize;
    let mut position = start;
    while position < env.len() as f64 {
        sum += sample_linear(env, position) as f64;
        count += 1;
        position += period_frames;
    }
    let overall = env.iter().map(|value| *value as f64).sum::<f64>() / env.len() as f64;
    if overall <= 0.0 || count == 0 {
        return 0.0;
    }
    let at_beats = sum / count as f64;
    (at_beats / (overall * 2.5)).clamp(0.0, 1.0)
}

/// Fits `onset ≈ offset + k * period` over tightly matching kick onsets.
/// Returns `(offset, period)` when the fit is stable and stays close to the
/// coarse estimate.
fn refine_grid(onsets: &[f64], offset: f64, beat_duration: f64) -> Option<(f64, f64)> {
    if onsets.len() < 8 || !beat_duration.is_finite() || beat_duration <= 0.0 {
        return None;
    }
    let tolerance = (beat_duration * 0.12).min(0.09);
    let mut points: Vec<(f64, f64)> = Vec::new();
    for &onset in onsets {
        let k = ((onset - offset) / beat_duration).round();
        let predicted = offset + k * beat_duration;
        if (onset - predicted).abs() <= tolerance {
            points.push((k, onset));
        }
    }
    if points.len() < 8 {
        return None;
    }
    let n = points.len() as f64;
    let mean_k = points.iter().map(|(k, _)| *k).sum::<f64>() / n;
    let mean_o = points.iter().map(|(_, o)| *o).sum::<f64>() / n;
    let mut cov = 0.0;
    let mut var = 0.0;
    for (k, o) in &points {
        let dk = k - mean_k;
        cov += dk * (o - mean_o);
        var += dk * dk;
    }
    if var <= 0.0 {
        return None;
    }
    let period = cov / var;
    if !period.is_finite() || (period - beat_duration).abs() > beat_duration * 0.02 {
        return None;
    }
    let intercept = mean_o - period * mean_k;
    Some((intercept.rem_euclid(period), period))
}

fn refine_offset(onsets: &[f64], offset: f64, beat_duration: f64) -> Option<f64> {
    if onsets.is_empty() || beat_duration <= 0.0 {
        return None;
    }
    let mut deviations = Vec::new();
    for onset in onsets {
        let index = ((onset - offset) / beat_duration).round();
        let grid_time = offset + index * beat_duration;
        let delta = onset - grid_time;
        if delta.abs() < 0.08 {
            deviations.push(delta);
        }
    }
    if deviations.len() < 6 {
        return None;
    }
    deviations.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let median = deviations[deviations.len() / 2];
    if median.abs() < 0.06 {
        Some(median)
    } else {
        None
    }
}

fn detect_onsets(env: &[f32], hop_seconds: f64) -> Vec<f64> {
    if env.len() < 3 {
        return Vec::new();
    }
    let mean = env.iter().map(|value| *value as f64).sum::<f64>() / env.len() as f64;
    let threshold = (mean * 1.4) as f32;
    let mut onsets = Vec::new();
    let mut last_time = -1.0;
    for index in 1..env.len() - 1 {
        let value = env[index];
        if value < threshold || value < env[index - 1] || value <= env[index + 1] {
            continue;
        }
        let time = index as f64 * hop_seconds;
        if time - last_time < 0.045 {
            continue;
        }
        onsets.push((time * 1000.0).round() / 1000.0);
        last_time = time;
        if onsets.len() >= 5_000 {
            break;
        }
    }
    onsets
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

fn downbeats(beats: &[f64], low: &[f32], hop_seconds: f64, beats_per_bar: u32) -> Vec<f64> {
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
                let frame = (*time / hop_seconds).round() as usize;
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

#[allow(clippy::too_many_arguments)]
fn detect_sections(
    rms: &[f32],
    low: &[f32],
    high: &[f32],
    flux: &[f32],
    hop_seconds: f64,
    duration: f64,
    beat_duration: f64,
    beats_per_bar: u32,
) -> Vec<Section> {
    if !beat_duration.is_finite() || beat_duration <= 0.0 || duration <= 0.0 {
        return Vec::new();
    }
    let bar_duration = beat_duration * beats_per_bar.max(1) as f64;
    let bar_count = (duration / bar_duration).floor().max(1.0) as usize;
    let mut bar_rms = vec![0f32; bar_count];
    let mut bar_low = vec![0f32; bar_count];
    let mut bar_high = vec![0f32; bar_count];
    let mut bar_flux = vec![0f32; bar_count];
    let mut bar_counts = vec![0usize; bar_count];

    let frames = rms.len();
    for frame in 0..frames {
        let time = frame as f64 * hop_seconds;
        let bar = (time / bar_duration).floor() as usize;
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

    let median = percentile(&bar_rms, 0.5).max(1e-6);
    let std = {
        let mean = bar_rms.iter().map(|value| *value as f64).sum::<f64>() / bar_count as f64;
        let variance = bar_rms
            .iter()
            .map(|value| (*value as f64 - mean).powi(2))
            .sum::<f64>()
            / bar_count as f64;
        variance.sqrt() as f32
    }
    .max(1e-6);

    let mut boundaries = vec![0usize];
    if bar_count >= MIN_SECTION_BARS * 2 {
        let window = 2usize;
        let mut candidates: Vec<(usize, f32)> = Vec::new();
        for bar in window..bar_count.saturating_sub(window) {
            if bar < MIN_SECTION_BARS {
                continue;
            }
            let novelty = ((mean_range(&bar_rms, bar, bar + window)
                - mean_range(&bar_rms, bar - window, bar))
            .abs()
                + (mean_range(&bar_low, bar, bar + window)
                    - mean_range(&bar_low, bar - window, bar))
                .abs()
                + (mean_range(&bar_high, bar, bar + window)
                    - mean_range(&bar_high, bar - window, bar))
                .abs()
                + (mean_range(&bar_flux, bar, bar + window)
                    - mean_range(&bar_flux, bar - window, bar))
                .abs())
                / std;
            if novelty > 1.15 {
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
        let start = (start_bar as f64 * bar_duration).min(duration);
        let end = (end_bar as f64 * bar_duration).min(duration);
        if end - start < bar_duration * 0.5 {
            continue;
        }
        let energy = (mean_range(&bar_rms, start_bar, end_bar) / median).clamp(0.0, 2.0) / 2.0;
        let label = section_label(
            &bar_rms,
            start_bar,
            end_bar,
            median,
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

fn section_label(
    rms: &[f32],
    start: usize,
    end: usize,
    median: f32,
    is_first: bool,
    is_last: bool,
) -> &'static str {
    let energy = mean_range(rms, start, end);
    if is_first && energy < median * 0.9 {
        "intro"
    } else if is_last && energy < median * 0.9 {
        "outro"
    } else if energy > median * 1.15 {
        "chorus"
    } else if energy < median * 0.7 {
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
