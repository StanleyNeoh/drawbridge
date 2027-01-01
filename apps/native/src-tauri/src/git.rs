use base64::prelude::*;
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::ipc::Response;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_http::reqwest::{redirect::Policy, Client, Url};

const LIMIT: usize = 512 * 1024 * 1024;

// The WebView has no general-purpose network grant. A system dialog grants
// discovery and one matching pack exchange for a specific repository.
#[derive(Default)]
pub struct GitAccess(Mutex<Option<Grant>>);

struct Grant {
    url: String,
    push: bool,
    nonce: String,
    issued: Instant,
}

impl Grant {
    fn permits(&self, url: &str, push: bool, nonce: &str) -> bool {
        self.url == url
            && self.push == push
            && self.nonce == nonce
            && self.issued.elapsed() < Duration::from_secs(300)
    }
}

fn endpoint(remote: &str, service: &str, pack: bool) -> Result<Url, &'static str> {
    let invalid = "Expected an HTTPS Git repository URL without credentials.";
    let mut url = Url::parse(remote).map_err(|_| invalid)?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path().ends_with('/')
        || url.as_str() != remote
        || remote.len() > 2048
    {
        return Err(invalid);
    }
    if pack {
        url.set_path(&format!("{}/{service}", url.path()));
    } else {
        url.set_path(&format!("{}/info/refs", url.path()));
        url.query_pairs_mut().append_pair("service", service);
    }
    Ok(url)
}

#[tauri::command]
pub async fn git_exchange(
    window: tauri::WebviewWindow,
    access: tauri::State<'_, GitAccess>,
    remote: String,
    push: bool,
    nonce: String,
    authorization: Option<String>,
    body: Option<String>,
) -> Result<Response, String> {
    if window.label() != "main" || nonce.len() != 36 {
        return Err("Open Git from the main Drawbridge window.".into());
    }
    let service = if push {
        "git-receive-pack"
    } else {
        "git-upload-pack"
    };
    let url = endpoint(&remote, service, body.is_some())?;
    let client = Client::builder()
        .https_only(true)
        .user_agent(concat!("Drawbridge/", env!("CARGO_PKG_VERSION")))
        .redirect(Policy::none())
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|_| "Could not start HTTPS.")?;
    let mut request = if let Some(encoded) = body {
        let grant = access.0.lock().map_err(|_| "Git is busy.")?.take();
        if !grant.is_some_and(|g| g.permits(&remote, push, &nonce)) {
            return Err("Git approval expired. Try the command again.".into());
        }
        if encoded.len() > LIMIT.div_ceil(3) * 4 {
            return Err("Git transfer exceeds 512 MiB.".into());
        }
        let data = BASE64_STANDARD
            .decode(encoded)
            .map_err(|_| "Invalid Git request.")?;
        client
            .post(url)
            .header("Content-Type", format!("application/x-{service}-request"))
            .header("Accept", format!("application/x-{service}-result"))
            .body(data)
    } else {
        let action = if push {
            "Push commits to"
        } else {
            "Read Git history from"
        };
        let approved = window
            .dialog()
            .message(format!("{action} this repository?\n\n{remote}"))
            .title("Drawbridge Git")
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show();
        if !approved {
            return Err("Canceled.".into());
        }
        *access.0.lock().map_err(|_| "Git is busy.")? = Some(Grant {
            url: remote,
            push,
            nonce,
            issued: Instant::now(),
        });
        client
            .get(url)
            .header("Accept", format!("application/x-{service}-advertisement"))
    };
    if let Some(header) = authorization {
        if !header.starts_with("Basic ") {
            return Err("Expected Git credentials.".into());
        }
        request = request.header("Authorization", header);
    }
    let mut response = request
        .send()
        .await
        .map_err(|_| "Could not reach the HTTPS Git server.")?;
    if !response.status().is_success() {
        return Err(format!(
            "Git server returned HTTP {}. Check the URL and repository access.",
            response.status().as_u16()
        ));
    }
    let mut data = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Interrupted Git transfer.")?
    {
        if data.len() + chunk.len() > LIMIT {
            return Err("Git transfer exceeds 512 MiB.".into());
        }
        data.extend_from_slice(&chunk);
    }
    Ok(Response::new(data))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn git_only_uses_fixed_endpoints_on_the_chosen_repository() {
        let url = "https://git.example.test/a%20b/forest.git";
        assert_eq!(
            endpoint(url, "git-upload-pack", false).unwrap().as_str(),
            format!("{url}/info/refs?service=git-upload-pack")
        );
        assert_eq!(
            endpoint(url, "git-receive-pack", true).unwrap().as_str(),
            format!("{url}/git-receive-pack")
        );
        for bad in [
            "file:///work",
            "http://git.example.test/a",
            "https://u:p@host/repo",
            "https://host/other?next=x",
            "https://host/other#ref",
            "https://host/",
        ] {
            assert!(endpoint(bad, "git-upload-pack", false).is_err());
        }
        let grant = Grant {
            url: url.into(),
            push: false,
            nonce: "session".into(),
            issued: Instant::now(),
        };
        assert!(grant.permits(url, false, "session"));
        assert!(!grant.permits(url, true, "session"));
        assert!(!grant.permits(url, false, "another"));
        assert!(!grant.permits("https://git.example.test/x", false, "session"));
    }
}
