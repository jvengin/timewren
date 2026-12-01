// Broen til Apples Foundation Models (macOS 26+, Apple Intelligence), #105.
//
// build.rs oversætter filen med `swiftc` til et statisk bibliotek, når
// featuren `apple-fm` er slået til på macOS; ellers bygges den ikke. Rust-siden
// er `src/apple_fm.rs`. Modellen ligger allerede på maskinen, så intet hentes,
// og intet forlader maskinen.
//
// C-grænsefladen er blokerende (Rust kalder fra en baggrundstråd):
//
//   tt_fm_availability() -> Int32
//     0 klar, 1 maskinen kan ikke, 2 Apple Intelligence er slået fra,
//     3 modellen hentes stadig af systemet, 4 kræver macOS 26 (eller SDK'et
//     manglede ved byggeriet), 5 ukendt årsag
//   tt_fm_respond(instruktioner, prompt, kandidater, max_tokens, timeout, &ud) -> Int32
//     0 ok (ud = JSON), 1 ikke tilgængelig, 2 tidsgrænse, 3 guardrail,
//     4 sproget understøttes ikke, 5 prompten er for lang, 6 anden fejl
//   tt_fm_free(ud)
//
// Svaret er bundet af et skema (guided generation): `candidate` er "1".."n"
// eller "null", så modellen ikke kan opfinde en kandidat. Fejltekster
// indeholder aldrig prompten (den har vinduestitler).

import Foundation

#if canImport(FoundationModels)
import FoundationModels
#endif

private func dup(_ s: String) -> UnsafeMutablePointer<CChar>? {
    strdup(s)
}

@_cdecl("tt_fm_availability")
public func ttFmAvailability() -> Int32 {
    #if canImport(FoundationModels)
    if #available(macOS 26.0, *) {
        switch SystemLanguageModel.default.availability {
        case .available:
            return 0
        case .unavailable(.deviceNotEligible):
            return 1
        case .unavailable(.appleIntelligenceNotEnabled):
            return 2
        case .unavailable(.modelNotReady):
            return 3
        default:
            return 5
        }
    }
    return 4
    #else
    return 4
    #endif
}

#if canImport(FoundationModels)
@available(macOS 26.0, *)
private func respond(
    instructions: String, prompt: String, candidates: Int, maxTokens: Int
) async throws -> String {
    let session = LanguageModelSession(instructions: instructions)
    let options = GenerationOptions(sampling: .greedy, maximumResponseTokens: maxTokens)
    let choices = (1...max(candidates, 1)).map { String($0) } + ["null"]
    let root = DynamicGenerationSchema(
        name: "Svar",
        properties: [
            DynamicGenerationSchema.Property(
                name: "candidate",
                description: "Kandidatens nummer, eller null hvis ingen passer",
                schema: DynamicGenerationSchema(name: "Kandidat", anyOf: choices)
            ),
            DynamicGenerationSchema.Property(
                name: "confidence",
                description: "Et tal mellem 0 og 1",
                schema: DynamicGenerationSchema(type: Double.self)
            ),
            DynamicGenerationSchema.Property(
                name: "reasoning",
                description: "Én kort sætning på dansk",
                schema: DynamicGenerationSchema(type: String.self)
            ),
        ]
    )
    let schema = try GenerationSchema(root: root, dependencies: [])
    let response = try await session.respond(
        to: prompt, schema: schema, includeSchemaInPrompt: true, options: options
    )
    return response.content.jsonString
}

@available(macOS 26.0, *)
private func code(for error: Error) -> (Int32, String) {
    if let e = error as? LanguageModelSession.GenerationError {
        switch e {
        case .guardrailViolation:
            return (3, "guardrail")
        case .unsupportedLanguageOrLocale:
            return (4, "sprog")
        case .exceededContextWindowSize:
            return (5, "kontekst")
        default:
            // Kun navnet på fejlen: beskrivelsen kan i princippet citere prompten.
            let name = String(describing: e).prefix { $0 != "(" }
            return (6, String(name.prefix(60)))
        }
    }
    return (6, String(String(describing: type(of: error)).prefix(60)))
}
#endif

/// Resultatet krydser fra opgaven til den ventende tråd via semaforen.
private final class Outcome: @unchecked Sendable {
    var status: Int32 = 2
    var text = ""
}

@_cdecl("tt_fm_respond")
public func ttFmRespond(
    _ instructions: UnsafePointer<CChar>,
    _ prompt: UnsafePointer<CChar>,
    _ candidates: Int32,
    _ maxTokens: Int32,
    _ timeoutSecs: Double,
    _ out: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>
) -> Int32 {
    out.pointee = nil
    #if canImport(FoundationModels)
    guard #available(macOS 26.0, *), ttFmAvailability() == 0 else {
        out.pointee = dup("ikke tilgængelig")
        return 1
    }
    let instructions = String(cString: instructions)
    let prompt = String(cString: prompt)
    let outcome = Outcome()
    let done = DispatchSemaphore(value: 0)
    let task = Task.detached {
        do {
            outcome.text = try await respond(
                instructions: instructions, prompt: prompt,
                candidates: Int(candidates), maxTokens: Int(maxTokens)
            )
            outcome.status = 0
        } catch {
            (outcome.status, outcome.text) = code(for: error)
        }
        done.signal()
    }
    if done.wait(timeout: .now() + timeoutSecs) == .timedOut {
        task.cancel()
        // Vent kort på, at genereringen faktisk stopper, så næste spørgsmål
        // (Rust-låsen frigives, når vi returnerer) ikke overlapper den og
        // bliver afvist som samtidig forespørgsel.
        _ = done.wait(timeout: .now() + 5)
        out.pointee = dup("tidsgrænse")
        return 2
    }
    out.pointee = dup(outcome.text)
    return outcome.status
    #else
    out.pointee = dup("bygget uden FoundationModels")
    return 1
    #endif
}

@_cdecl("tt_fm_free")
public func ttFmFree(_ p: UnsafeMutablePointer<CChar>?) {
    free(p)
}
