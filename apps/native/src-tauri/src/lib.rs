#[cfg(desktop)]
mod disk;
mod forest;
mod windows;

use base64::prelude::*;
use std::{borrow::Cow, io::Write};
use tauri::{ipc, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};

#[tauri::command]
fn load_forest(store: State<'_, forest::Store>) -> Result<ipc::Response, String> {
    store.load().map(ipc::Response::new)
}

const MAX_EXPORT: usize = 512 * 1024 * 1024;

fn archive(body: &ipc::InvokeBody) -> Result<Cow<'_, [u8]>, String> {
    const INVALID: &str = "Expected a Forest archive.";
    match body {
        ipc::InvokeBody::Raw(bytes) => Ok(Cow::Borrowed(bytes)),
        ipc::InvokeBody::Json(data) => {
            // Android uses postMessage and cannot send a raw request body.
            let encoded = data
                .get("archive")
                .and_then(|v| v.as_str())
                .ok_or(INVALID)?;
            if encoded.len() > 4 * MAX_EXPORT.div_ceil(3) {
                return Err(INVALID.into());
            }
            BASE64_STANDARD
                .decode(encoded)
                .map(Cow::Owned)
                .map_err(|_| INVALID.into())
        }
    }
}

#[tauri::command]
async fn export_forest(app: tauri::AppHandle, request: ipc::Request<'_>) -> Result<(), String> {
    let bytes = archive(request.body())?;
    if bytes.len() > MAX_EXPORT
        || !(bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PK\x05\x06"))
    {
        return Err("Invalid Forest ZIP or archive over 512 MiB.".into());
    }
    let bytes = bytes.into_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = app
            .dialog()
            .file()
            .set_file_name("Drawbridge Forest.zip")
            .add_filter("Drawbridge Forest", &["zip"])
            .blocking_save_file()
        else {
            return Ok(());
        };
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        let written = app
            .fs()
            .open(path.clone(), options)
            .and_then(|mut file| file.write_all(&bytes));
        #[cfg(target_os = "ios")]
        let _ = app.fs().stop_accessing_security_scoped_resource(path);
        written.map_err(|error| format!("Could not export the Forest. {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[test]
fn android_and_desktop_deliver_identical_bytes() {
    let raw = ipc::InvokeBody::Raw(b"PK\x03\x04\x00\xff".to_vec());
    let mut android = ipc::InvokeBody::default();
    let ipc::InvokeBody::Json(value) = &mut android else {
        unreachable!()
    };
    value["archive"] = "UEsDBAD/".into();
    assert_eq!(archive(&raw).unwrap(), archive(&android).unwrap());
    assert!(archive(&ipc::InvokeBody::default()).is_err());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.unminimize();
            let _ = main.show();
            let _ = main.set_focus();
        }
    }));
    builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let store = forest::Store::new(app.path().app_local_data_dir()?);
            // Even without a session bus, two desktop processes must never
            // start WebViews writing to the same profile.
            #[cfg(desktop)]
            if !store.claim().map_err(std::io::Error::other)? {
                app.handle().exit(0);
                return Ok(());
            }
            app.manage(store);
            #[cfg(desktop)]
            app.manage(disk::Mounts::new(app.path().app_local_data_dir()?));
            windows::create(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_forest,
            export_forest,
            windows::open_devtools,
            #[cfg(desktop)]
            windows::close_panel,
            #[cfg(desktop)]
            disk::choose_forest_folder,
            #[cfg(desktop)]
            disk::forest_disk
        ])
        .run(tauri::generate_context!())
        .expect("Could not start Drawbridge");
}
