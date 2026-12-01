//! Matcherens spørgsmål som tt-ai's typer (featuren `matcher`).
//!
//! Appen (`tt-app`, `engine/ai.rs`) og målebinæren `tt-ai-eval` bruger begge
//! disse funktioner, så målingen stiller præcis de spørgsmål, appen sender
//! (#105).

use crate::prompt::MAX_CANDIDATES;
use crate::types::{BlockSummary, Candidate};
use tt_matcher::classifier::{ClassifyRequest, Weighted};

/// Spørgsmålet fra matcheren som tt-ai's blokresumé. Rå titler er med; det er
/// kæden, der afgør, om de må forlade maskinen (cloud kun efter samtykke).
pub fn to_block(req: &ClassifyRequest) -> BlockSummary {
    let first = |v: &[Weighted]| v.first().map(|w| w.value.clone());
    BlockSummary {
        app: first(&req.apps).unwrap_or_default(),
        // Dokumentnavnet er det bedste, vi har, når titlen er tom.
        title: first(&req.titles)
            .or_else(|| first(&req.documents))
            .unwrap_or_default(),
        domain: first(&req.domains),
        path: first(&req.repos).or_else(|| first(&req.documents)),
        git_branch: None,
        duration_secs: (req.end - req.start).max(0) as u64,
    }
}

/// Matcherens valgmuligheder som kandidater. Interne projekter (uden kunde)
/// kan kæden ikke vælge, og der sendes højst `MAX_CANDIDATES`. Matcheren har
/// allerede sorteret valgmulighederne efter sandsynlighed (`tt_matcher::rank`),
/// så de 40 pladser går til de mest sandsynlige.
pub fn to_candidates(req: &ClassifyRequest) -> Vec<Candidate> {
    req.options
        .iter()
        .filter_map(|o| {
            Some(Candidate {
                client_id: o.client_id.clone()?,
                client_name: o.client_name.clone().unwrap_or_default(),
                project_id: o.project_id.clone(),
                project_name: o.project_name.clone(),
                keywords: o.keywords.clone(),
            })
        })
        .take(MAX_CANDIDATES)
        .collect()
}
