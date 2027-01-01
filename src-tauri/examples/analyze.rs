//! Dev/QA helper: decode an audio file through FFmpeg and print the analysis
//! summary plus timings.
//!
//! Usage: cargo run -p lyree-x --example analyze -- <path-to-audio>

use std::path::Path;
use std::time::Instant;

fn main() {
    let Some(path) = std::env::args().nth(1) else {
        eprintln!("usage: analyze <path-to-audio>");
        std::process::exit(2);
    };

    let started = Instant::now();
    let samples = match lyree_media::decode_mono_f32(Path::new(&path), 22_050) {
        Ok(samples) => samples,
        Err(error) => {
            eprintln!("decode failed: {error}");
            std::process::exit(1);
        }
    };
    let decode_ms = started.elapsed().as_millis();

    let params = lyree_audio::AnalysisParams::default();
    let analysis = lyree_audio::analyze(&samples, &params);
    let total_ms = started.elapsed().as_millis();

    println!(
        "{{\"path\":{:?},\"bpm\":{:.2},\"confidence\":{:.3},\"offset\":{:.3},\
         \"duration\":{:.2},\"beats\":{},\"downbeats\":{},\"sections\":{},\
         \"decode_ms\":{},\"total_ms\":{}}}",
        path,
        analysis.bpm,
        analysis.confidence,
        analysis.offset,
        analysis.duration,
        analysis.beats.len(),
        analysis.downbeats.len(),
        analysis.sections.len(),
        decode_ms,
        total_ms
    );
}
