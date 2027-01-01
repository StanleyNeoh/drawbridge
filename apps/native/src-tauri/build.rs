use std::{env, process::Command};

// Older GNU ld emits base relocations for TLS offsets (SECREL32). When
// Windows rebases the image this can crash Rust before main is called.
fn check_mingw_linker() {
    println!("cargo::rerun-if-env-changed=PATH");
    let driver = env::var_os("RUSTC_LINKER").unwrap_or_else(|| {
        if cfg!(windows) {
            "gcc".into()
        } else {
            "x86_64-w64-mingw32-gcc".into()
        }
    });
    let output = Command::new(&driver)
        .arg("-Wl,--version")
        .env("LC_ALL", "C")
        .output()
        .unwrap_or_else(|err| panic!("Could not query the Windows linker via {driver:?}: {err}"));
    assert!(
        output.status.success(),
        "Could not query the Windows linker via {driver:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let banner = String::from_utf8_lossy(&output.stdout);
    // Other linkers, including LLVM's LLD, have their own version schemes.
    if let Some(line) = banner.lines().find(|line| line.starts_with("GNU ld ")) {
        let version = line.split_whitespace().next_back().unwrap();
        let mut parts = version
            .split(['.', '-'])
            .map_while(|n| n.parse::<u32>().ok());
        let major_minor = parts.next().zip(parts.next());
        assert!(
            matches!(major_minor, Some(v) if v >= (2, 44)),
            "{line} cannot safely link Drawbridge for Windows x64. Use GNU Binutils 2.44 or later, or build with the Windows MSVC toolchain."
        );
    }
}

fn main() {
    if env::var("TARGET").as_deref() == Ok("x86_64-pc-windows-gnu") {
        check_mingw_linker();
    }
    // Tauri needs a cdylib on mobile. MinGW otherwise tries to export every
    // Rust symbol from the unused desktop DLL and can exceed the PE limit.
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu")
    {
        println!("cargo::rustc-link-arg-cdylib=-Wl,--exclude-all-symbols");
    }
    let commands = tauri_build::AppManifest::new().commands(&[
        "export_forest",
        "git_exchange",
        "open_devtools",
        "close_panel",
        "choose_forest_folder",
        "forest_disk",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("Failed to configure Drawbridge");
}
