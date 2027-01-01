use super::{denied, Operation, Reply};
use base64::prelude::*;
use cap_fs_ext::{DirExt, FollowSymlinks, MetadataExt, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, Metadata, OpenOptions};
use serde_json::{json, Value};
use std::io::{self, Read, Write};

// Resolve each parent by handle. Never concatenate a client path onto an
// ambient filesystem path. Listing and lstat can see a link but cannot follow it.
fn parent(root: &Dir, path: &str) -> io::Result<(Dir, String)> {
    let mut directory = root.try_clone()?;
    let mut parts = path.split('/').peekable();
    while let Some(part) = parts.next() {
        if matches!(part, "" | "." | "..") || part.contains(['\\', '\0', ':']) {
            return Err(denied("Invalid path inside Forest."));
        }
        #[cfg(windows)]
        if part.ends_with([' ', '.']) {
            return Err(denied("Invalid Windows path."));
        }
        if parts.peek().is_none() {
            return Ok((directory, part.to_owned()));
        }
        directory = directory.open_dir_nofollow(part)?;
    }
    Err(denied("Expected a path inside the Forest."))
}

fn kind(meta: &Metadata) -> &'static str {
    if meta.is_symlink() {
        "link"
    } else if meta.is_dir() {
        "directory"
    } else if meta.is_file() {
        "file"
    } else {
        "other"
    }
}

fn identity(meta: &Metadata) -> String {
    format!("{}:{}", meta.dev(), meta.ino())
}

fn metadata(meta: &Metadata) -> Value {
    #[cfg(unix)]
    let (mode, uid, gid, modified, changed) = {
        use cap_fs_ext::OsMetadataExt as Ext;
        let nanos = |seconds: i64, sub: i64| i128::from(seconds) * 1_000_000_000 + i128::from(sub);
        (
            Ext::mode(meta),
            Ext::uid(meta),
            Ext::gid(meta),
            nanos(Ext::mtime(meta), Ext::mtime_nsec(meta)),
            nanos(Ext::ctime(meta), Ext::ctime_nsec(meta)),
        )
    };
    #[cfg(windows)]
    let (mode, uid, gid, modified, changed) = {
        use cap_fs_ext::OsMetadataExt as Ext;
        let stamp = i128::from(Ext::last_write_time(meta)) * 100;
        (
            if meta.permissions().readonly() {
                0o444
            } else {
                0o666
            },
            0,
            0,
            stamp,
            stamp,
        )
    };
    json!({
        "dev":meta.dev().to_string(), "ino":meta.ino().to_string(), "nlink":meta.nlink(), "size":meta.len(),
        "kind":kind(meta), "mode":mode, "uid":uid, "gid":gid, "mtimeNs":modified.to_string(), "ctimeNs":changed.to_string()
    })
}

fn list(dir: &Dir) -> io::Result<Reply> {
    let mut items = Vec::new();
    for result in dir.entries()? {
        let item = result?;
        let name = item
            .file_name()
            .into_string()
            .map_err(|_| denied("This Forest has a non-Unicode file name."))?;
        let meta = dir.symlink_metadata(&name)?;
        items.push(json!({ "name":name, "kind":kind(&meta) }));
    }
    Ok(Reply::Json(Value::Array(items)))
}

fn regular(dir: &Dir, name: &str, write: bool) -> io::Result<File> {
    let check =
        |meta: &Metadata| meta.is_file() && (meta.nlink() == 1 || !write && meta.nlink() == 2);
    if !check(&dir.symlink_metadata(name)?) {
        return Err(denied("Expected a regular Forest file."));
    }
    let mut opts = OpenOptions::new();
    opts.read(!write).write(write).follow(FollowSymlinks::No);
    let file = dir.open_with(name, &opts)?;
    if !check(&file.metadata()?) {
        return Err(denied("The Forest file changed while opening it."));
    }
    Ok(file)
}

fn staged(name: &str) -> bool {
    name.strip_prefix(".drawbridge-")
        .and_then(|s| s.strip_suffix(".tmp"))
        .is_some_and(|s| uuid::Uuid::try_parse(s).is_ok())
}

fn create(dir: &Dir, leaf: &str) -> io::Result<File> {
    let mut opts = OpenOptions::new();
    opts.create_new(true).write(true).follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_fs_ext::OpenOptionsExt;
        opts.mode(0o600);
    }
    dir.open_with(leaf, &opts)
}

fn write(file: &mut File, request: &Operation) -> io::Result<()> {
    let data = BASE64_STANDARD
        .decode(
            request
                .value
                .as_deref()
                .ok_or_else(|| denied("Missing data."))?,
        )
        .map_err(|_| denied("Invalid file content."))?;
    let meta = file.metadata()?;
    let id = identity(&meta);
    let owner = request
        .identity
        .as_deref()
        .and_then(|s| s.strip_prefix(&id))
        .and_then(|s| s.strip_prefix(':'))
        .ok_or_else(|| denied("The save target was replaced."))?;
    if !meta.is_file() || meta.nlink() != 1 || meta.len() != 0 {
        return Err(denied("The staging file changed."));
    }
    file.write_all(&data)?;
    #[cfg(unix)]
    {
        use cap_fs_ext::OsMetadataExt as Ext;
        use cap_std::fs::PermissionsExt;
        let (uid, gid) = owner
            .split_once(':')
            .and_then(|(a, b)| Some((a.parse::<u32>().ok()?, b.parse::<u32>().ok()?)))
            .ok_or_else(|| denied("Invalid file ownership."))?;
        if uid != Ext::uid(&meta) || gid != Ext::gid(&meta) {
            std::os::unix::fs::fchown(file.try_clone()?.into_std(), Some(uid), Some(gid))?;
        }
        let mut permissions = meta.permissions();
        permissions.set_mode(request.mode.unwrap_or(0o600) & 0o777);
        file.set_permissions(permissions)?;
    }
    #[cfg(windows)]
    let _ = owner;
    file.sync_all()
}

pub(super) fn execute(root: &Dir, operation: &Operation) -> io::Result<Reply> {
    if operation.path.is_empty() {
        return match operation.action.as_str() {
            "stat" => Ok(Reply::Json(metadata(&root.dir_metadata()?))),
            "list" => list(root),
            "mkdirs" | "access" => Ok(Reply::empty()),
            _ => Err(denied("Cannot modify the chosen root.")),
        };
    }
    let (dir, leaf) = parent(root, &operation.path)?;
    match operation.action.as_str() {
        "validate" => {
            if dir.symlink_metadata(&leaf)?.is_symlink() {
                return Err(denied("Linked Forest path refused."));
            }
        }
        "stat" => return Ok(Reply::Json(metadata(&dir.symlink_metadata(&leaf)?))),
        "list" => return list(&dir.open_dir_nofollow(&leaf)?),
        "access" => {
            if operation.mode == Some(2) {
                regular(&dir, &leaf, true)?;
            } else {
                dir.symlink_metadata(&leaf)?;
            }
        }
        "mkdir" => dir.create_dir(leaf)?,
        "mkdirs" => {
            if let Err(error) = dir.create_dir(&leaf) {
                if error.kind() != io::ErrorKind::AlreadyExists {
                    return Err(error);
                }
                dir.open_dir_nofollow(leaf)?;
            }
        }
        "create" if staged(&leaf) => {
            create(&dir, &leaf)?;
        }
        "write" if staged(&leaf) => write(&mut regular(&dir, &leaf, true)?, operation)?,
        "read" => {
            let mut file = regular(&dir, &leaf, false)?;
            let meta = file.metadata()?;
            if operation.identity.as_deref() != Some(&identity(&meta)) {
                return Err(denied("This file was replaced."));
            }
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes)?;
            return Ok(Reply::Bytes(bytes));
        }
        "link" | "rename" => {
            let (other, target) = parent(
                root,
                operation
                    .to
                    .as_deref()
                    .ok_or_else(|| denied("No destination."))?,
            )?;
            let source = dir.symlink_metadata(&leaf)?;
            if operation.action == "link" {
                if !source.is_file() || source.nlink() != 1 {
                    return Err(denied("Cannot publish a linked file."));
                }
                dir.hard_link(leaf, &other, target)?;
            } else {
                match other.symlink_metadata(&target) {
                    Ok(info) if identity(&source) == identity(&info) => (),
                    Ok(info)
                        if staged(&leaf)
                            && info.is_file()
                            && info.nlink() == 1
                            && !info.permissions().readonly() => {}
                    Ok(_) => return Err(io::Error::from(io::ErrorKind::AlreadyExists)),
                    Err(error) if error.kind() == io::ErrorKind::NotFound => (),
                    Err(error) => return Err(error),
                };
                dir.rename(leaf, &other, target)?;
            }
        }
        "unlink" => dir.remove_file(leaf)?,
        "rmdir" => dir.remove_dir(leaf)?,
        "rmtree"
            if operation.path.starts_with(".meta/delete-folder-")
                && operation.path.ends_with(".tmp")
                && !operation.path[6..].contains('/') =>
        {
            if !dir.symlink_metadata(&leaf)?.is_dir() {
                return Err(denied("Expected a staged directory."));
            }
            dir.remove_dir_all(leaf)?;
        }
        _ => return Err(denied("Unsupported Forest operation.")),
    }
    Ok(Reply::empty())
}
