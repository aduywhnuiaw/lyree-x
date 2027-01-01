//! Dev/QA helper: run the real Whisper backend on an audio file and print
//! JSON timing output + benchmark timings.
//!
//! Usage:
//!   cargo run -p lyree-whisper --example extract -- <model.bin> <audio> \
//!       [--lyrics <file.txt>] [--language ru|en|auto] [--progress]

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

fn main() {
    let mut args = std::env::args().skip(1);
    let Some(model) = args.next() else {
        eprintln!(
            "usage: whisper <model.bin> <audio> [--lyrics file] [--language code] [--progress]"
        );
        std::process::exit(2);
    };
    let Some(audio) = args.next() else {
        eprintln!(
            "usage: whisper <model.bin> <audio> [--lyrics file] [--language code] [--progress]"
        );
        std::process::exit(2);
    };
    let mut lyrics_path: Option<PathBuf> = None;
    let mut language: Option<String> = None;
    let mut show_progress = false;
    while let Some(flag) = args.next() {
        match flag.as_str() {
            "--lyrics" => lyrics_path = args.next().map(PathBuf::from),
            "--language" => language = args.next(),
            "--progress" => show_progress = true,
            other => {
                eprintln!("unknown argument: {other}");
                std::process::exit(2);
            }
        }
    }

    let lyrics = lyrics_path
        .as_ref()
        .map(|path| std::fs::read_to_string(path).expect("read lyrics"));
    let started = Instant::now();
    let samples = lyree_media::decode_mono_f32(
        std::path::Path::new(&audio),
        lyree_whisper::WHISPER_SAMPLE_RATE,
    )
    .expect("decode audio");
    let decode_ms = started.elapsed().as_millis();
    let duration = samples.len() as f64 / f64::from(lyree_whisper::WHISPER_SAMPLE_RATE);

    let load_started = Instant::now();
    let mut engine =
        lyree_whisper::create_engine(Some(std::path::Path::new(&model))).expect("load model");
    let load_ms = load_started.elapsed().as_millis();

    let progress: lyree_whisper::ProgressFn = Arc::new(move |event| {
        if show_progress {
            eprintln!("progress {:?} {:.0}%", event.phase, event.progress * 100.0);
        }
    });
    let options = lyree_whisper::TranscribeOptions {
        language: language.clone(),
        ..Default::default()
    };
    let request = lyree_whisper::ExtractRequest {
        samples: &samples,
        options,
        lyrics: lyrics.as_deref(),
        duration,
    };
    let cancel = lyree_whisper::CancelToken::new();
    let output =
        lyree_whisper::extract(&mut *engine, &request, &cancel, &progress).expect("transcribe");
    let total_ms = started.elapsed().as_millis();

    let summary = serde_json::json!({
        "path": audio,
        "model": model,
        "engine": engine.backend_name(),
        "language": output.raw.language,
        "duration": duration,
        "segments": output.raw.segments.len(),
        "lines": output.result.lines.len(),
        "words": output.result.lines.iter().map(|line| line.words.len()).sum::<usize>(),
        "decode_ms": decode_ms,
        "load_ms": load_ms,
        "total_ms": total_ms,
        "result": output.result,
    });
    println!(
        "{}",
        serde_json::to_string_pretty(&summary).expect("serialize result")
    );
}
