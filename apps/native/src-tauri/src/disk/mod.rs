mod lock;
mod operations;

use cap_fs_ext::MetadataExt;
use cap_std::{ambient_authority, fs::Dir};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{ipc::Response, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tempfile::NamedTempFile;
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
struct Grant {
    path: PathBuf,
    id: String,
    name: String,
    device: u64,
    inode: u64,
}

impl Grant {
    fn from_folder(path: &Path) -> io::Result<(Self, Dir)> {
        if fs::symlink_metadata(path)?.is_symlink() {
            return Err(denied("Choose the actual directory instead of a link."));
        }
        let canonical = fs::canonicalize(path)?;
        let name = canonical
            .file_name()
            .and_then(|part| part.to_str())
            .ok_or_else(|| denied("Choose a named folder below the filesystem root."))?
            .to_owned();
        if name.eq_ignore_ascii_case(".meta") {
            return Err(denied("Select the Forest folder containing .meta."));
        }
        let directory = Dir::open_ambient_dir(&canonical, ambient_authority())?;
        let info = directory.dir_metadata()?;
        Ok((
            Self {
                name,
                id: Uuid::new_v4().to_string(),
                path: canonical,
                device: info.dev(),
                inode: info.ino(),
            },
            directory,
        ))
    }

    fn valid(&self, directory: &Dir) -> io::Result<()> {
        let current = directory.dir_metadata()?;
        if current.dev() != self.device
            || current.ino() != self.inode
            || fs::symlink_metadata(&self.path)?.is_symlink()
        {
            return Err(denied("This folder was replaced. Choose it again."));
        }
        Ok(())
    }
}

struct Mount {
    grant: Grant,
    directory: Dir,
    lock: Option<lock::Lock>,
}

pub struct Mounts {
    recent: PathBuf,
    open: Mutex<HashMap<String, Mount>>,
}

impl Mounts {
    pub fn new(profile: PathBuf) -> Self {
        Self {
            recent: profile.join("recent-mount.json"),
            open: Mutex::default(),
        }
    }

    fn select(&self, path: &Path) -> io::Result<Selection> {
        let (mut grant, directory) = Grant::from_folder(path)?;
        let mut open = self
            .open
            .lock()
            .map_err(|_| io::Error::other("Could not obtain mount registry."))?;
        if let Some(existing) = open
            .values()
            .find(|mount| mount.grant.device == grant.device && mount.grant.inode == grant.inode)
        {
            grant = existing.grant.clone();
        } else if let Ok(previous) = self.recent_grant() {
            if grant.path == previous.path
                && grant.inode == previous.inode
                && grant.device == previous.device
            {
                grant.id = previous.id;
            }
        }
        let result = Selection {
            name: grant.name.clone(),
            id: grant.id.clone(),
        };
        open.entry(grant.id.clone()).or_insert(Mount {
            grant,
            directory,
            lock: None,
        });
        Ok(result)
    }

    fn recent_grant(&self) -> io::Result<Grant> {
        Ok(serde_json::from_slice(&fs::read(&self.recent)?)?)
    }

    fn remember(&self, grant: &Grant) -> io::Result<()> {
        let parent = self.recent.parent().unwrap();
        fs::create_dir_all(parent)?;
        let mut staging = NamedTempFile::new_in(parent)?;
        staging.write_all(&serde_json::to_vec(grant)?)?;
        staging.as_file().sync_all()?;
        staging.persist(&self.recent).map_err(|error| error.error)?;
        Ok(())
    }

    fn operate(
        &self,
        request: &Operation,
        reveal: impl FnOnce(&Path) -> io::Result<()>,
    ) -> io::Result<Reply> {
        let mut open = self
            .open
            .lock()
            .map_err(|_| io::Error::other("Could not obtain mount registry."))?;
        if !open.contains_key(&request.id) {
            // Only the last user-approved directory can be resumed after restart.
            let grant = self.recent_grant()?;
            if request.id != grant.id || request.name != grant.name {
                return Err(denied("Choose this folder again."));
            }
            let directory = Dir::open_ambient_dir(&grant.path, ambient_authority())?;
            grant.valid(&directory)?;
            open.insert(
                grant.id.clone(),
                Mount {
                    grant,
                    directory,
                    lock: None,
                },
            );
        }
        let mount = open.get_mut(&request.id).unwrap();
        if request.name != mount.grant.name {
            return Err(denied("Invalid Forest handle."));
        }
        if request.path.is_empty() {
            match request.action.as_str() {
                "validate" => {
                    let current = Dir::open_ambient_dir(&mount.grant.path, ambient_authority())?;
                    mount.grant.valid(&current)?;
                    return Ok(Reply::empty());
                }
                "lock" => {
                    if mount.lock.is_some() {
                        return Err(denied("This Forest is already open."));
                    }
                    let guard = lock::acquire(&mount.directory, &mount.grant.path)
                        .map_err(|e| io::Error::new(e.kind(), "Cannot lock this Forest. Close it in other Drawbridge windows and retry."))?;
                    self.remember(&mount.grant)?;
                    mount.lock = Some(guard);
                    return Ok(Reply::empty());
                }
                "unlock" => {
                    open.remove(&request.id);
                    return Ok(Reply::empty());
                }
                "reveal" if mount.lock.is_some() => {
                    let current = Dir::open_ambient_dir(&mount.grant.path, ambient_authority())?;
                    mount.grant.valid(&current)?;
                    reveal(&mount.grant.path)?;
                    return Ok(Reply::empty());
                }
                _ => {}
            }
        }
        if mount.lock.is_none() {
            return Err(denied("Open the selected Forest first."));
        }
        operations::execute(&mount.directory, request)
    }
}

fn denied(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, message)
}

#[derive(Serialize)]
pub struct Selection {
    id: String,
    name: String,
}

#[derive(Deserialize)]
pub struct Operation {
    id: String,
    name: String,
    path: String,
    action: String,
    to: Option<String>,
    value: Option<String>,
    mode: Option<u32>,
    identity: Option<String>,
}

enum Reply {
    Json(Value),
    Bytes(Vec<u8>),
}
impl Reply {
    fn empty() -> Self {
        Self::Json(Value::Null)
    }
}

#[derive(Serialize)]
pub struct Failure {
    code: &'static str,
    message: String,
}

impl From<io::Error> for Failure {
    fn from(error: io::Error) -> Self {
        use io::ErrorKind::*;
        let code = match error.kind() {
            NotFound => "ENOENT",
            AlreadyExists => "EEXIST",
            PermissionDenied => "EACCES",
            ReadOnlyFilesystem => "EROFS",
            DirectoryNotEmpty => "ENOTEMPTY",
            NotADirectory => "ENOTDIR",
            IsADirectory => "EISDIR",
            InvalidData | InvalidInput => "EINVAL",
            _ => "EIO",
        };
        Self {
            code,
            message: error.to_string(),
        }
    }
}

#[tauri::command]
pub async fn choose_forest_folder(app: tauri::AppHandle) -> Result<Option<Selection>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app
            .dialog()
            .file()
            .set_title("Open forest")
            .blocking_pick_folder()
        else {
            return Ok(None);
        };
        let path = folder.into_path().map_err(|error| error.to_string())?;
        app.state::<Mounts>()
            .select(&path)
            .map(Some)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn forest_disk(
    app: tauri::AppHandle,
    mounts: State<'_, Mounts>,
    operation: Operation,
) -> Result<Response, Failure> {
    let reply = mounts.operate(&operation, |path| {
        app.opener()
            .open_path(path.to_string_lossy(), None::<&str>)
            .map_err(io::Error::other)
    })?;
    Ok(match reply {
        Reply::Json(value) => Response::new(value.to_string()),
        Reply::Bytes(bytes) => Response::new(bytes),
    })
}

#[cfg(test)]
mod tests;
