//! Kun macOS. To ting, hver bag sin feature:
//!
//! - `local-llm`: link clangs runtime (`libclang_rt.osx.a`).
//!   llama.cpp's Metal-kode bruger `@available(macOS …)`. Når den bygges til en
//!   ældre macOS end værtens (MACOSX_DEPLOYMENT_TARGET, se scripts/bundle-macos.sh),
//!   bliver tjekket et kald til `__isPlatformVersionAtLeast` i compiler-rt. rustc
//!   linker uden clangs standardbiblioteker, så det skal med her.
//! - `apple-fm`: oversæt Swift-broen til Apples Foundation Models
//!   (`swift/apple_fm.swift`) til et statisk bibliotek (#105).

use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=TT_AI_SKIP_SWIFT");
    let macos = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos");
    if !macos {
        return;
    }
    if std::env::var_os("CARGO_FEATURE_LOCAL_LLM").is_some() {
        link_clang_rt();
    }
    // TT_AI_SKIP_SWIFT=1: kun til `cargo check --target *-apple-darwin` fra
    // Linux (ingen xcrun). Et rigtigt build uden broen fejler ved linkning.
    if std::env::var_os("CARGO_FEATURE_APPLE_FM").is_some()
        && std::env::var_os("TT_AI_SKIP_SWIFT").is_none()
    {
        swift_fm_bridge();
    }
}

fn xcrun(args: &[&str]) -> String {
    let o = Command::new("xcrun")
        .args(args)
        .output()
        .unwrap_or_else(|e| panic!("xcrun {args:?}: {e} (Xcode Command Line Tools mangler?)"));
    if !o.status.success() {
        panic!(
            "xcrun {args:?} fejlede:\n{}",
            String::from_utf8_lossy(&o.stderr)
        );
    }
    String::from_utf8_lossy(&o.stdout).trim().to_string()
}

fn link_clang_rt() {
    let dir = xcrun(&["clang", "--print-resource-dir"]);
    let lib_dir = format!("{dir}/lib/darwin");
    assert!(
        std::path::Path::new(&lib_dir)
            .join("libclang_rt.osx.a")
            .exists(),
        "libclang_rt.osx.a findes ikke i {lib_dir}"
    );
    // Stien indeholder clangs version: kør igen, når Xcode opdateres og den forsvinder.
    println!("cargo:rerun-if-changed={lib_dir}/libclang_rt.osx.a");
    println!("cargo:rustc-link-search=native={lib_dir}");
    println!("cargo:rustc-link-lib=static=clang_rt.osx");
}

/// Oversæt `swift/apple_fm.swift` og link den med systemets Swift-runtime.
///
/// Broen bruger Swift concurrency, som ligger i `/usr/lib/swift` fra macOS 12.
/// Derfor oversættes den til mindst macOS 12, og et byggeri med
/// MACOSX_DEPLOYMENT_TARGET under 12 afvises (appen ville ikke kunne starte på
/// macOS 11). FoundationModels findes kun fra macOS 26: Swift importerer alle
/// dens symboler svagt (de er nyere end målet), så ld64 linker rammeværket
/// svagt, og på macOS 12-25 svarer broen bare "kræver macOS 26".
fn swift_fm_bridge() {
    let src = "swift/apple_fm.swift";
    println!("cargo:rerun-if-changed={src}");
    println!("cargo:rerun-if-env-changed=MACOSX_DEPLOYMENT_TARGET");
    let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        other => panic!("apple-fm: ukendt arkitektur {other:?}"),
    };
    let min = match std::env::var("MACOSX_DEPLOYMENT_TARGET") {
        Ok(v) => {
            let major = v.split('.').next().and_then(|m| m.parse::<u32>().ok());
            assert!(
                major.is_some_and(|m| m >= 12),
                "featuren apple-fm kræver MACOSX_DEPLOYMENT_TARGET >= 12 (Swift concurrency), fik {v}"
            );
            v
        }
        Err(_) => "12.0".to_string(),
    };
    let target = format!("{arch}-apple-macosx{min}");
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
    let sdk = xcrun(&["--sdk", "macosx", "--show-sdk-path"]);
    let lib = out.join("libttfm.a");
    xcrun(&[
        "--sdk",
        "macosx",
        "swiftc",
        "-emit-library",
        "-static",
        "-parse-as-library",
        "-module-name",
        "TTAppleFM",
        "-swift-version",
        "5",
        "-O",
        "-whole-module-optimization",
        "-target",
        &target,
        "-sdk",
        &sdk,
        src,
        "-o",
        lib.to_str().expect("OUT_DIR er UTF-8"),
    ]);
    // Swift-objekterne autolinker swiftCore, swift_Concurrency osv.; de skal
    // kunne findes i værktøjskædens og SDK'ets biblioteksmapper.
    let info: serde_json::Value = serde_json::from_str(&xcrun(&[
        "--sdk",
        "macosx",
        "swiftc",
        "-print-target-info",
        "-target",
        &target,
    ]))
    .expect("swiftc -print-target-info gav ikke JSON");
    for key in ["runtimeLibraryPaths", "runtimeLibraryImportPaths"] {
        for p in info["paths"][key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|p| p.as_str())
        {
            println!("cargo:rustc-link-search=native={p}");
        }
    }
    println!("cargo:rustc-link-search=native={sdk}/usr/lib/swift");
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=ttfm");
    println!("cargo:rustc-link-lib=framework=Foundation");
    // rustc linker til macOS 11 som standard. For mål under 12 peger SDK'ets
    // libswift_Concurrency.tbd på `@rpath/libswift_Concurrency.dylib`, så uden
    // en rpath til systemets Swift-runtime dør binæren ved start (dyld). Gælder
    // kun denne pakkes egne binærer og tests; tt-app sætter den selv for sine.
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
}
