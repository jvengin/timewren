//! Apples Foundation Models (macOS 26+ med Apple Intelligence), #105.
//!
//! Modellen ligger allerede på maskinen: intet hentes, og intet forlader
//! maskinen. Kaldet går gennem en lille Swift-bro (`swift/apple_fm.swift`,
//! oversat af build.rs), fordi der ikke findes en officiel Rust-binding.
//! Broen er vores egen (ca. 150 linjer) i stedet for et fællesskabs-crate
//! (fm-rs, fm-bindings), så forsyningskæden ikke vokser.
//!
//! Featuren `apple-fm` slår broen til på macOS. Uden featuren, eller på
//! Windows og Linux, findes modulet stadig, men [`availability`] svarer
//! [`Availability::Unsupported`], og [`AppleFoundationModel::if_available`]
//! giver `None`. Så kan resten af koden bruge det uden `cfg`.
//!
//! Svaret er bundet af et skema (guided generation), som llama.cpp's grammatik:
//! modellen kan kun svare med et kandidatnummer, der findes, eller `null`.

use crate::prompt::{self, SYSTEM_PROMPT};
use crate::types::{
    AiError, BlockSummary, Candidate, Classification, Classifier, ProviderInfo, ProviderKind,
};
use serde_json::Value;
use std::sync::Mutex;
use std::time::Duration;

/// Sand, når broen er bygget ind (macOS og featuren `apple-fm`).
pub const COMPILED: bool = cfg!(all(target_os = "macos", feature = "apple-fm"));

/// Modelnavnet i [`ProviderInfo`] og cachen.
pub const MODEL_NAME: &str = "apple-foundation-model";

/// Om Apples model kan bruges på denne maskine lige nu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Availability {
    Available,
    /// Maskinen kan ikke køre Apple Intelligence (fx Intel-Mac).
    DeviceNotEligible,
    /// Apple Intelligence er slået fra i Systemindstillinger.
    AppleIntelligenceNotEnabled,
    /// Systemet er ved at hente eller forberede modellen.
    ModelNotReady,
    /// Ikke macOS 26, ikke macOS, eller bygget uden featuren.
    Unsupported,
    Unknown,
}

impl Availability {
    /// Broens kode (se `swift/apple_fm.swift`).
    pub fn from_code(code: i32) -> Self {
        match code {
            0 => Self::Available,
            1 => Self::DeviceNotEligible,
            2 => Self::AppleIntelligenceNotEnabled,
            3 => Self::ModelNotReady,
            4 => Self::Unsupported,
            _ => Self::Unknown,
        }
    }

    pub fn is_available(self) -> bool {
        self == Self::Available
    }

    /// Kan blive klar i løbet af sessionen (brugeren slår Apple Intelligence
    /// til, eller macOS bliver færdig med modellen). Maskiner, der aldrig kan
    /// køre modellen, giver `false`.
    pub fn may_become_available(self) -> bool {
        !matches!(self, Self::DeviceNotEligible | Self::Unsupported)
    }

    /// Kort, dansk forklaring til UI.
    pub fn user_message(self) -> &'static str {
        match self {
            Self::Available => "Apple Intelligence er klar.",
            Self::DeviceNotEligible => "Denne Mac kan ikke køre Apple Intelligence.",
            Self::AppleIntelligenceNotEnabled => {
                "Apple Intelligence er slået fra i Systemindstillinger."
            }
            Self::ModelNotReady => "Apple Intelligence er ved at blive gjort klar af macOS.",
            Self::Unsupported => "Apple Intelligence kræver macOS 26.",
            Self::Unknown => "Apple Intelligence kan ikke bruges lige nu.",
        }
    }
}

/// Spørger systemet (billigt; kan kaldes ved hver opbygning af kæden).
pub fn availability() -> Availability {
    #[cfg(all(target_os = "macos", feature = "apple-fm"))]
    {
        // SAFETY: funktionen har ingen argumenter og ingen tilstand.
        Availability::from_code(unsafe { ffi::tt_fm_availability() })
    }
    #[cfg(not(all(target_os = "macos", feature = "apple-fm")))]
    {
        Availability::Unsupported
    }
}

/// Apples model som [`Classifier`].
pub struct AppleFoundationModel {
    timeout: Duration,
    max_tokens: u32,
    /// Ét kald ad gangen: systemmodellen afviser samtidige forespørgsler fra
    /// samme proces, og kæden spørger alligevel serielt.
    lock: Mutex<()>,
}

impl Default for AppleFoundationModel {
    fn default() -> Self {
        Self {
            timeout: Duration::from_secs(20),
            max_tokens: 160,
            lock: Mutex::new(()),
        }
    }
}

impl AppleFoundationModel {
    /// `Some`, når broen er bygget ind, og Apple Intelligence er klar.
    pub fn if_available() -> Option<Self> {
        availability().is_available().then(Self::default)
    }

    /// `Some`, når maskinen kan køre Apples model, også selv om den ikke er
    /// klar lige nu. Tilgængeligheden læses ved hvert kald, så kæden tager
    /// modellen i brug, når den bliver klar, og falder videre, når brugeren
    /// slår Apple Intelligence fra.
    pub fn if_supported() -> Option<Self> {
        (COMPILED && availability().may_become_available()).then(Self::default)
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    /// Råt JSON-svar fra modellen (bundet af skemaet).
    pub fn respond(
        &self,
        system: &str,
        user: &str,
        candidate_count: usize,
    ) -> Result<String, AiError> {
        let _g = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        self.respond_unlocked(system, user, candidate_count)
    }

    #[cfg(all(target_os = "macos", feature = "apple-fm"))]
    fn respond_unlocked(
        &self,
        system: &str,
        user: &str,
        candidate_count: usize,
    ) -> Result<String, AiError> {
        use std::ffi::{CStr, CString};
        let c = |s: &str| {
            CString::new(s.replace('\0', " ")).map_err(|e| AiError::InvalidResponse(e.to_string()))
        };
        let (system, user) = (c(system)?, c(user)?);
        let mut out: *mut std::ffi::c_char = std::ptr::null_mut();
        // SAFETY: strengene lever under kaldet; broen skriver en strdup'et
        // streng (eller null) i `out`, som frigives med tt_fm_free nedenfor.
        let status = unsafe {
            ffi::tt_fm_respond(
                system.as_ptr(),
                user.as_ptr(),
                candidate_count.min(prompt::MAX_CANDIDATES) as i32,
                self.max_tokens as i32,
                self.timeout.as_secs_f64(),
                &mut out,
            )
        };
        let text = if out.is_null() {
            String::new()
        } else {
            // SAFETY: `out` er en NUL-termineret streng fra broen.
            let s = unsafe { CStr::from_ptr(out) }
                .to_string_lossy()
                .into_owned();
            // SAFETY: allokeret af broen med strdup.
            unsafe { ffi::tt_fm_free(out) };
            s
        };
        status_to_result(status, text, self.timeout)
    }

    #[cfg(not(all(target_os = "macos", feature = "apple-fm")))]
    fn respond_unlocked(
        &self,
        _system: &str,
        _user: &str,
        _candidate_count: usize,
    ) -> Result<String, AiError> {
        let _ = self.max_tokens;
        Err(AiError::Model(
            Availability::Unsupported.user_message().into(),
        ))
    }
}

/// Broens statuskode som resultat. Teksten ved fejl er kun et fejlnavn.
pub fn status_to_result(status: i32, text: String, timeout: Duration) -> Result<String, AiError> {
    match status {
        0 => Ok(text),
        1 => Err(AiError::Model(
            "Apple Intelligence er ikke tilgængelig".into(),
        )),
        2 => Err(AiError::Timeout(timeout)),
        3 => Err(AiError::InvalidResponse(
            "Apples sikkerhedsfilter afviste spørgsmålet".into(),
        )),
        4 => Err(AiError::Model(
            "Apple Intelligence understøtter ikke sproget".into(),
        )),
        5 => Err(AiError::Model(
            "prompten er for lang til Apples model".into(),
        )),
        _ => Err(AiError::Model(format!("Apples model fejlede: {text}"))),
    }
}

/// Skemaet giver `candidate` som streng ("3" eller "null"); parseren vil have
/// et tal eller `null`.
pub fn parse_answer(text: &str, candidate_count: usize) -> Result<crate::ParsedAnswer, AiError> {
    let raw = prompt::extract_json(text).ok_or_else(|| {
        AiError::InvalidResponse(format!(
            "ingen JSON i svaret ({} tegn)",
            text.chars().count()
        ))
    })?;
    let mut v: Value =
        serde_json::from_str(raw).map_err(|e| AiError::InvalidResponse(e.to_string()))?;
    if let Some(obj) = v.as_object_mut()
        && let Some(Value::String(s)) = obj.get("candidate")
        && matches!(s.trim().to_ascii_lowercase().as_str(), "null" | "none" | "")
    {
        obj.insert("candidate".into(), Value::Null);
    }
    prompt::parse_value(&v, candidate_count)
}

impl Classifier for AppleFoundationModel {
    fn info(&self) -> ProviderInfo {
        ProviderInfo {
            id: format!("apple:{MODEL_NAME}"),
            kind: ProviderKind::AppleFoundationModel,
            model: MODEL_NAME.into(),
            sends_data_off_device: false,
        }
    }

    fn classify(
        &self,
        block: &BlockSummary,
        candidates: &[Candidate],
    ) -> Result<Option<Classification>, AiError> {
        if candidates.is_empty() {
            return Ok(None);
        }
        let a = availability();
        if !a.is_available() {
            return Err(AiError::Model(a.user_message().into()));
        }
        let candidates = &candidates[..candidates.len().min(prompt::MAX_CANDIDATES)];
        let text = self.respond(
            SYSTEM_PROMPT,
            &prompt::user_prompt(block, candidates),
            candidates.len(),
        )?;
        Ok(parse_answer(&text, candidates.len())?.into_classification(candidates))
    }
}

#[cfg(all(target_os = "macos", feature = "apple-fm"))]
mod ffi {
    use std::ffi::c_char;
    unsafe extern "C" {
        pub fn tt_fm_availability() -> i32;
        pub fn tt_fm_respond(
            instructions: *const c_char,
            prompt: *const c_char,
            candidates: i32,
            max_tokens: i32,
            timeout_secs: f64,
            out: *mut *mut c_char,
        ) -> i32;
        pub fn tt_fm_free(p: *mut c_char);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn koder_fra_broen() {
        assert_eq!(Availability::from_code(0), Availability::Available);
        assert_eq!(
            Availability::from_code(2),
            Availability::AppleIntelligenceNotEnabled
        );
        assert_eq!(Availability::from_code(4), Availability::Unsupported);
        assert_eq!(Availability::from_code(99), Availability::Unknown);
        assert!(Availability::from_code(0).is_available());
        assert!(!Availability::from_code(3).is_available());
        assert!(Availability::ModelNotReady.may_become_available());
        assert!(Availability::AppleIntelligenceNotEnabled.may_become_available());
        assert!(!Availability::DeviceNotEligible.may_become_available());
        assert!(!Availability::Unsupported.may_become_available());
    }

    #[test]
    fn uden_broen_er_den_aldrig_tilgaengelig() {
        if COMPILED {
            return;
        }
        assert_eq!(availability(), Availability::Unsupported);
        assert!(AppleFoundationModel::if_available().is_none());
        assert!(AppleFoundationModel::if_supported().is_none());
        let m = AppleFoundationModel::default();
        let block = BlockSummary {
            app: "Code".into(),
            title: "x".into(),
            ..Default::default()
        };
        let cand = [Candidate {
            client_id: "c".into(),
            client_name: "C".into(),
            ..Default::default()
        }];
        assert!(m.classify(&block, &cand).is_err());
        assert_eq!(m.classify(&block, &[]).unwrap(), None);
    }

    #[test]
    fn skemaets_strenge_bliver_til_tal_og_null() {
        let a = parse_answer(
            r#"{"candidate":"2","confidence":0.8,"reasoning":"bageriet i titlen"}"#,
            3,
        )
        .unwrap();
        assert_eq!(a.candidate, Some(1));
        assert!((a.confidence - 0.8).abs() < 1e-6);
        let n = parse_answer(
            r#"{"candidate":"null","confidence":0.1,"reasoning":"-"}"#,
            3,
        )
        .unwrap();
        assert_eq!(n.candidate, None);
        assert!(parse_answer(r#"{"candidate":"7","confidence":1}"#, 3).is_err());
    }

    #[test]
    fn statuskoder_bliver_til_fejl_uden_prompttekst() {
        let t = Duration::from_secs(5);
        assert_eq!(status_to_result(0, "{}".into(), t).unwrap(), "{}");
        assert!(matches!(
            status_to_result(2, String::new(), t),
            Err(AiError::Timeout(d)) if d == t
        ));
        assert!(matches!(
            status_to_result(3, "guardrail".into(), t),
            Err(AiError::InvalidResponse(_))
        ));
        let e = status_to_result(6, "decodingFailure".into(), t).unwrap_err();
        assert!(e.to_string().contains("decodingFailure"));
    }

    #[test]
    fn info_er_lokal() {
        let i = AppleFoundationModel::default().info();
        assert_eq!(i.kind, ProviderKind::AppleFoundationModel);
        assert!(!i.sends_data_off_device);
        assert!(!i.kind.is_cloud());
        assert_eq!(i.id, "apple:apple-foundation-model");
    }
}
