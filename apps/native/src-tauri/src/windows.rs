#[cfg(desktop)]
use tauri::Manager;
use tauri::{Url, WebviewWindowBuilder};

// Documents and Provider answers can contain links. Keep navigation in the
// Workbench itself on the bundled entry point. External links use the opener.
fn main_document(url: &Url, dev: Option<&Url>) -> bool {
    if !matches!(url.path(), "/" | "/index.html")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return false;
    }
    if let Some(origin) = dev {
        return origin.origin() == url.origin();
    }
    url.port().is_none()
        && matches!(
            (url.scheme(), url.host_str()),
            ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
        )
}

pub fn create(app: &tauri::App) -> tauri::Result<()> {
    let dev = if tauri::is_dev() {
        app.config().build.dev_url.clone()
    } else {
        None
    };
    let builder = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
        .on_navigation(move |url| main_document(url, dev.as_ref()));
    #[cfg(desktop)]
    let builder = {
        use tauri::{webview::NewWindowResponse, Emitter, WebviewUrl, WindowEvent};
        let handle = app.handle().clone();
        builder.on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
        }).on_new_window(move |url, features| {
            // Only the bundled Dockview page can share the workbench opener.
            let Some(main) = handle.get_webview_window("main") else {
                return NewWindowResponse::Deny;
            };
            let Ok(source) = main.url() else {
                return NewWindowResponse::Deny;
            };
            // Custom Tauri schemes have opaque URL origins. Compare the exact bundled URL.
            if source.join("/runtime/popout.html").as_ref() != Ok(&url) {
                return NewWindowResponse::Deny;
            }
            let allowed = url.clone();
            let label = format!("panel-{}", uuid::Uuid::new_v4());
            let child = WebviewWindowBuilder::new(
                &handle,
                label.clone(),
                WebviewUrl::External("about:blank".parse().unwrap()),
            )
            // Keep related WebKit views hidden until the Workbench page is ready.
            .visible(!cfg!(target_os = "linux"))
            .on_page_load(|window, payload| {
                // Related WebKit windows can skip a user script on their first navigation.
                if payload.event() == tauri::webview::PageLoadEvent::Finished {
                    let _ = window.eval(format!(
                        "window.__drawbridgePanelLabel = '{}'; window.dispatchEvent(new Event('drawbridge-panel-ready'));",
                        window.label()
                    ));
                    #[cfg(target_os = "linux")]
                    if payload.url().path() == "/runtime/popout.html" {
                        let _ = window.show();
                    }
                }
            })
            .window_features(features)
            .on_navigation(move |target| target.as_str() == "about:blank" || *target == allowed)
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .title("Drawbridge")
            .on_document_title_changed(|window, title| {
                let _ = window.set_title(&title);
            })
            .build();
            match child {
                Ok(window) => {
                    let owner = handle.clone();
                    window.on_window_event(move |event| {
                        if let WindowEvent::CloseRequested { api, .. } = event {
                            // The main Workbench owns unsaved drafts and confirms this
                            // close before destroying the matching child window.
                            if owner.get_webview_window("main").is_some()
                                && owner
                                    .emit_to("main", "drawbridge-panel-close", &label)
                                    .is_ok()
                            {
                                api.prevent_close();
                            }
                        }
                    });
                    NewWindowResponse::Create { window }
                }
                Err(_) => NewWindowResponse::Deny,
            }
        })
    };
    let window = builder.build()?;
    #[cfg(desktop)]
    {
        let owner = app.handle().clone();
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                for (label, panel) in owner.webview_windows() {
                    if label.starts_with("panel-") {
                        let _ = panel.destroy();
                    }
                }
            }
        });
    }
    #[cfg(mobile)]
    let _ = window;
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
pub fn close_panel(app: tauri::AppHandle, label: String) -> Result<(), String> {
    let id = label
        .strip_prefix("panel-")
        .and_then(|s| uuid::Uuid::parse_str(s).ok());
    if id.is_none() {
        return Err("Unknown panel.".into());
    }
    if let Some(panel) = app.get_webview_window(&label) {
        panel.destroy().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn open_devtools(_window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(all(debug_assertions, desktop))]
    {
        _window
            .app_handle()
            .webview_windows()
            .into_values()
            .find(|candidate| candidate.is_focused().unwrap_or(false))
            .unwrap_or(_window)
            .open_devtools();
        Ok(())
    }
    #[cfg(not(all(debug_assertions, desktop)))]
    Err("Developer tools are available in desktop debug builds.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_workbench_can_navigate_the_main_window() {
        for address in [
            "tauri://localhost/",
            "http://tauri.localhost/index.html",
            "https://tauri.localhost/#chapter",
        ] {
            assert!(main_document(&Url::parse(address).unwrap(), None));
        }
        let dev = Url::parse("http://localhost:1420/").unwrap();
        assert!(main_document(&dev, Some(&dev)));
        for address in [
            "https://example.org/",
            "tauri://localhost/runtime/popout.html",
            "https://tauri.localhost.example.org/",
            "https://tauri.localhost:8888/",
            "file:///index.html",
            "http://localhost:3000/",
        ] {
            let url = Url::parse(address).unwrap();
            assert!(!main_document(&url, None));
            assert!(!main_document(&url, Some(&dev)));
        }
        assert!(!main_document(&dev, None));
    }
}
