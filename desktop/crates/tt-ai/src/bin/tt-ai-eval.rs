//! Måler en AI-backend på et labelset fra `tt-matcher` (#105).
//!
//! ```text
//! tt-ai-eval <labelset.json> --backend local --model <fil.gguf>   (featuren local-llm)
//! tt-ai-eval <labelset.json> --backend apple                      (featuren apple-fm, macOS 26+)
//! tt-ai-eval <labelset.json> --backend ollama --url http://127.0.0.1:11434 --model qwen2.5:3b
//! tt-ai-eval <labelset.json> --backend none        kun spørgsmålene (antal, kandidater)
//!   [--max N]          højst N spørgsmål (jævnt fordelt over sættet)
//!   [--json <fil>]     resultatet som JSON (til docs/)
//!   [--detaljer]       én linje pr. spørgsmål (kun syntetiske sæt: titler vises)
//! ```
//!
//! Matcheren kører på sættet uden læring (som `tt-matcher-eval`), og de
//! uklare blokke, appen ville sende til AI, bliver til spørgsmål på samme måde
//! som i appen (de samme funktioner, `tt_ai::matcher`). Hvert spørgsmål
//! stilles direkte til backenden (ingen cache, ingen mønstre), og svaret
//! sammenlignes med labelsettets facit (flertallet af blokkens tid).
//!
//! Tal:
//! - kunde-træf og projekt-træf: andel af spørgsmålene med rigtigt svar.
//!   "Ingen passer" er rigtigt, når facit er ikke-arbejde.
//! - præcision: andel rigtige blandt de spørgsmål, hvor modellen valgte en kandidat.
//! - latens p50/p95 for varme kald (det første kald, med opstart, står for sig).
//! - hukommelse: processens højeste RSS. Apples model kører i en systemproces,
//!   så tallet dækker kun appens side dér.

use std::collections::BTreeMap;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tt_ai::matcher::{to_block, to_candidates};
use tt_ai::{BlockSummary, Candidate, Classifier};
use tt_matcher::labelset::{Labelset, days};
use tt_matcher::types::{ActivitySegment, Target};
use tt_matcher::{MatchConfig, Matcher};

struct Question {
    block: BlockSummary,
    candidates: Vec<Candidate>,
    /// Facit. `None` = ikke arbejde (rigtigt svar: ingen kandidat).
    expected: Option<Target>,
}

#[derive(Debug, Default, Serialize)]
struct EvalResult {
    labelset: String,
    backend: String,
    model: String,
    questions: usize,
    /// Spørgsmål, hvor facit er ikke-arbejde (rigtigt svar: ingen passer).
    not_work: usize,
    answered: usize,
    abstained: usize,
    errors: usize,
    client_correct: usize,
    project_correct: usize,
    client_accuracy: f64,
    project_accuracy: f64,
    /// Rigtig kunde blandt de spørgsmål, hvor modellen valgte en kandidat.
    precision: f64,
    mean_candidates: f64,
    load_ms: u128,
    first_call_ms: u128,
    p50_ms: u128,
    p95_ms: u128,
    max_ms: u128,
    peak_rss_mb: f64,
    error_kinds: BTreeMap<String, usize>,
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("fejl: {e}");
            ExitCode::from(1)
        }
    }
}

fn flag<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1))
        .map(String::as_str)
}

fn run(args: &[String]) -> Result<(), String> {
    let path = args
        .first()
        .filter(|a| !a.starts_with("--"))
        .ok_or("brug: tt-ai-eval <labelset.json> --backend local|apple|ollama|none")?;
    let backend = flag(args, "--backend").unwrap_or("none");
    let details = args.iter().any(|a| a == "--detaljer");
    let max = flag(args, "--max")
        .map(|m| m.parse::<usize>().map_err(|e| e.to_string()))
        .transpose()?;
    let raw = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    let set: Labelset = serde_json::from_str(&raw).map_err(|e| format!("{path}: {e}"))?;

    let all = questions(&set);
    let total = all.len();
    let questions: Vec<Question> = match max.filter(|&m| m > 0 && m < total) {
        // Jævnt fordelt, så alle dage og kunder er med.
        Some(m) => all
            .into_iter()
            .enumerate()
            .filter(|(i, _)| (i * m) % total < m)
            .map(|(_, q)| q)
            .collect(),
        None => all,
    };
    eprintln!(
        "{}: {} uklare blokke, {} spørgsmål",
        set.name,
        total,
        questions.len()
    );

    let load_start = Instant::now();
    let (classifier, model) = build(backend, args)?;
    let load_ms = load_start.elapsed().as_millis();

    let mut r = EvalResult {
        labelset: set.name.clone(),
        backend: backend.into(),
        model,
        questions: questions.len(),
        load_ms,
        not_work: questions.iter().filter(|q| q.expected.is_none()).count(),
        mean_candidates: questions.iter().map(|q| q.candidates.len()).sum::<usize>() as f64
            / questions.len().max(1) as f64,
        ..Default::default()
    };
    let Some(classifier) = classifier else {
        print_result(&r);
        return write_json(args, &r);
    };

    let mut lat = Vec::with_capacity(questions.len());
    let mut answered_correct = 0usize;
    for (i, q) in questions.iter().enumerate() {
        let t = Instant::now();
        let answer = classifier.classify(&q.block, &q.candidates);
        let answer_view = answer
            .as_ref()
            .ok()
            .and_then(|a| a.as_ref())
            .map(|c| c.client_id.clone());
        let ms = t.elapsed().as_millis();
        if i == 0 {
            r.first_call_ms = ms;
        } else {
            lat.push(ms);
        }
        match answer {
            Ok(Some(c)) => {
                r.answered += 1;
                if let Some(e) = &q.expected
                    && e.client_id.as_deref() == Some(c.client_id.as_str())
                {
                    r.client_correct += 1;
                    answered_correct += 1;
                    if e.project_id == c.project_id {
                        r.project_correct += 1;
                    }
                }
            }
            Ok(None) => {
                r.abstained += 1;
                if q.expected.is_none() {
                    r.client_correct += 1;
                    r.project_correct += 1;
                }
            }
            Err(e) => {
                r.errors += 1;
                let kind = format!("{e:?}");
                let kind = kind
                    .split(['(', ' ', '{'])
                    .next()
                    .unwrap_or("?")
                    .to_string();
                *r.error_kinds.entry(kind).or_default() += 1;
            }
        }
        if details {
            let name = |id: Option<&str>| {
                q.candidates
                    .iter()
                    .find(|c| Some(c.client_id.as_str()) == id)
                    .map(|c| c.client_name.clone())
                    .unwrap_or_else(|| "-".into())
            };
            eprintln!(
                "[{i}] {} | {} | {} | {:?} -> facit {} / svar {}",
                q.block.app,
                q.block.title,
                q.block.domain.as_deref().unwrap_or(""),
                q.block.path,
                name(q.expected.as_ref().and_then(|e| e.client_id.as_deref())),
                match &answer_view {
                    Some(id) => name(Some(id)),
                    None => "ingen".into(),
                }
            );
        }
        if (i + 1) % 25 == 0 {
            eprintln!("  {}/{} ({} ms)", i + 1, questions.len(), ms);
        }
    }
    let n = r.questions.max(1) as f64;
    r.client_accuracy = r.client_correct as f64 / n;
    r.project_accuracy = r.project_correct as f64 / n;
    r.precision = answered_correct as f64 / r.answered.max(1) as f64;
    lat.sort_unstable();
    r.p50_ms = percentile(&lat, 0.50);
    r.p95_ms = percentile(&lat, 0.95);
    r.max_ms = lat.last().copied().unwrap_or(r.first_call_ms);
    r.peak_rss_mb = peak_rss_mb();
    print_result(&r);
    write_json(args, &r)
}

/// De uklare blokke som spørgsmål, med facit.
fn questions(set: &Labelset) -> Vec<Question> {
    let matcher =
        Matcher::new(set.catalog.clone(), set.patterns.clone()).with_config(MatchConfig::default());
    let mut out = Vec::new();
    for day in days(&set.segments, 0) {
        let segs: Vec<ActivitySegment> = day.iter().map(|l| l.segment.clone()).collect();
        for s in matcher.suggest(&segs) {
            if !s.is_unclear() || s.held_back.is_some() {
                continue;
            }
            if s.segment_indices
                .iter()
                .filter_map(|&i| segs.get(i))
                .all(|seg| seg.title.trim().is_empty())
            {
                continue;
            }
            let req = matcher.classify_request(&segs, &s);
            let candidates = to_candidates(&req);
            if candidates.is_empty() {
                continue;
            }
            // Facit: målet med mest tid i blokken.
            let mut votes: BTreeMap<Option<Target>, i64> = BTreeMap::new();
            for &i in &s.segment_indices {
                if let Some(l) = day.get(i) {
                    *votes.entry(l.expected.clone()).or_default() += l.segment.duration();
                }
            }
            let expected = votes
                .into_iter()
                .max_by_key(|(_, secs)| *secs)
                .and_then(|(t, _)| t);
            out.push(Question {
                block: to_block(&req),
                candidates,
                expected,
            });
        }
    }
    out
}

type Built = (Option<Arc<dyn Classifier>>, String);

fn build(backend: &str, args: &[String]) -> Result<Built, String> {
    match backend {
        "none" => Ok((None, String::new())),
        "apple" => {
            let a = tt_ai::apple_fm::availability();
            let m = tt_ai::apple_fm::AppleFoundationModel::if_available()
                .ok_or_else(|| format!("Apples model kan ikke bruges: {}", a.user_message()))?
                .with_timeout(Duration::from_secs(60));
            Ok((Some(Arc::new(m)), tt_ai::apple_fm::MODEL_NAME.into()))
        }
        "ollama" => {
            let url = flag(args, "--url").unwrap_or("http://127.0.0.1:11434");
            let model = flag(args, "--model").ok_or("--model mangler")?;
            Ok((
                Some(Arc::new(tt_ai::Ollama::new(url, model))),
                model.to_string(),
            ))
        }
        "local" => build_local(args),
        other => Err(format!("ukendt backend: {other}")),
    }
}

#[cfg(feature = "local-llm")]
fn build_local(args: &[String]) -> Result<Built, String> {
    let path = flag(args, "--model").ok_or("--model <fil.gguf> mangler")?;
    let name = std::path::Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let opts = tt_ai::local::LocalModelOptions {
        timeout: Duration::from_secs(120),
        ..Default::default()
    };
    let m = tt_ai::local::LocalLlm::load(std::path::Path::new(path), &name, opts)
        .map_err(|e| e.to_string())?;
    Ok((Some(Arc::new(m)), name))
}

#[cfg(not(feature = "local-llm"))]
fn build_local(_args: &[String]) -> Result<Built, String> {
    Err("bygget uden featuren local-llm".into())
}

fn percentile(sorted: &[u128], p: f64) -> u128 {
    if sorted.is_empty() {
        return 0;
    }
    let i = ((sorted.len() as f64 - 1.0) * p).round() as usize;
    sorted[i.min(sorted.len() - 1)]
}

/// Processens højeste RSS i MB (getrusage: KB på Linux, bytes på macOS).
#[cfg(unix)]
fn peak_rss_mb() -> f64 {
    // SAFETY: getrusage skriver kun i den struct, vi giver den.
    let mut u: libc::rusage = unsafe { std::mem::zeroed() };
    if unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut u) } != 0 {
        return 0.0;
    }
    let raw = u.ru_maxrss as f64;
    if cfg!(target_os = "macos") {
        raw / 1024.0 / 1024.0
    } else {
        raw / 1024.0
    }
}

/// Ingen getrusage på Windows: hukommelsen rapporteres som 0 (ukendt).
#[cfg(not(unix))]
fn peak_rss_mb() -> f64 {
    0.0
}

fn print_result(r: &EvalResult) {
    println!("labelset:      {}", r.labelset);
    println!("backend:       {} {}", r.backend, r.model);
    println!(
        "spørgsmål:     {} ({} ikke-arbejde, gns. {:.1} kandidater)",
        r.questions, r.not_work, r.mean_candidates
    );
    if r.backend == "none" {
        return;
    }
    println!(
        "svar:          {} valgte, {} ingen passer, {} fejl {:?}",
        r.answered, r.abstained, r.errors, r.error_kinds
    );
    println!(
        "kunde-træf:    {:.1} %   projekt-træf: {:.1} %   præcision: {:.1} %",
        r.client_accuracy * 100.0,
        r.project_accuracy * 100.0,
        r.precision * 100.0
    );
    println!(
        "latens:        p50 {} ms, p95 {} ms, max {} ms (første kald {} ms, indlæsning {} ms)",
        r.p50_ms, r.p95_ms, r.max_ms, r.first_call_ms, r.load_ms
    );
    println!("hukommelse:    højeste RSS {:.0} MB", r.peak_rss_mb);
}

fn write_json(args: &[String], r: &EvalResult) -> Result<(), String> {
    if let Some(out) = flag(args, "--json") {
        let json = serde_json::to_string_pretty(r).map_err(|e| e.to_string())?;
        std::fs::write(out, json + "\n").map_err(|e| format!("{out}: {e}"))?;
    }
    Ok(())
}
