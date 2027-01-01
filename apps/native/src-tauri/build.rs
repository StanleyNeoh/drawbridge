fn main() {
    // Tauri needs a cdylib on mobile. MinGW otherwise tries to export every
    // Rust symbol from the unused desktop DLL and can exceed the PE limit.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu")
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
