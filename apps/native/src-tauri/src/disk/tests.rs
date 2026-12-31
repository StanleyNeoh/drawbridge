use super::*;

impl Selection {
    fn request(&self, action: &str, path: &str) -> Operation {
        Operation {
            id: self.id.clone(),
            name: self.name.clone(),
            action: action.into(),
            path: path.into(),
            to: None,
            value: None,
            mode: None,
            identity: None,
        }
    }
}

fn run(mounts: &Mounts, request: &Operation) -> io::Result<Reply> {
    mounts.operate(request, |_| panic!("Unexpected open"))
}

fn stat(mounts: &Mounts, selected: &Selection, path: &str) -> Value {
    let Reply::Json(value) = run(mounts, &selected.request("stat", path)).unwrap() else {
        panic!()
    };
    value
}

#[test]
fn grants_only_allow_the_chosen_directory_and_require_lock() {
    let outer = tempfile::tempdir().unwrap();
    let folder = tempfile::tempdir_in(outer.path()).unwrap();
    let mounts = Mounts::new(outer.path().join("profile"));
    fs::write(outer.path().join("private.md"), "private").unwrap();
    let selected = mounts.select(folder.path()).unwrap();
    assert!(run(&mounts, &selected.request("list", "")).is_err());
    run(&mounts, &selected.request("lock", "")).unwrap();
    for invalid in [
        "../private.md",
        "/etc",
        ".",
        "abc//def",
        "c:child",
        "a\\b",
        "abc/..",
    ] {
        assert!(run(&mounts, &selected.request("stat", invalid)).is_err());
    }
    let mut forged = selected.request("list", "");
    forged.name = "another folder".into();
    assert!(run(&mounts, &forged).is_err());
    let mut second = selected.request("lock", "");
    second.id = Uuid::new_v4().to_string();
    assert!(run(&mounts, &second).is_err());
    assert!(run(&mounts, &selected.request("unlink", "")).is_err());
    assert!(run(&mounts, &selected.request("rmtree", "Notes")).is_err());
    assert!(run(&mounts, &selected.request("create", "real.md")).is_err());
    run(&mounts, &selected.request("mkdir", "Notes")).unwrap();
    assert!(folder.path().join("Notes").is_dir());
}

#[test]
fn another_process_cannot_open_the_same_forest_until_release() {
    let context = tempfile::tempdir().unwrap();
    let folder = tempfile::tempdir_in(context.path()).unwrap();
    let mounts = Mounts::new(context.path().join("profile"));
    let selected = mounts.select(folder.path()).unwrap();
    run(&mounts, &selected.request("lock", "")).unwrap();
    let other = Mounts::new(context.path().join("profile"));
    assert!(run(&other, &selected.request("lock", "")).is_err());
    run(&mounts, &selected.request("unlock", "")).unwrap();
    run(&other, &selected.request("lock", "")).unwrap();
    assert!(run(&other, &selected.request("list", "")).is_ok());
}

#[test]
fn a_save_preserves_permissions_and_replays_publication_by_identity() {
    let context = tempfile::tempdir().unwrap();
    let folder = tempfile::tempdir_in(context.path()).unwrap();
    let mounts = Mounts::new(context.path().join("profile"));
    let selected = mounts.select(folder.path()).unwrap();
    run(&mounts, &selected.request("lock", "")).unwrap();
    let temp = format!(".drawbridge-{}.tmp", Uuid::new_v4());
    run(&mounts, &selected.request("create", &temp)).unwrap();
    let info = stat(&mounts, &selected, &temp);
    let mut write = selected.request("write", &temp);
    write.mode = Some(0o640);
    write.value = Some("YWJj".into());
    write.identity = Some("0:0:0:0".into());
    assert!(run(&mounts, &write).is_err());
    let identity = format!(
        "{}:{}",
        info["dev"].as_str().unwrap(),
        info["ino"].as_str().unwrap()
    );
    write.identity = Some(format!("{identity}:{}:{}", info["uid"], info["gid"]));
    run(&mounts, &write).unwrap();
    let mut link = selected.request("link", &temp);
    link.to = Some("Document.md".into());
    run(&mounts, &link).unwrap();
    assert!(run(&mounts, &link).is_err());
    assert_eq!(stat(&mounts, &selected, "Document.md")["nlink"], 2);
    run(&mounts, &selected.request("unlink", &temp)).unwrap();
    let published = stat(&mounts, &selected, "Document.md");
    assert_eq!(published["nlink"], 1);
    assert_eq!(published["ino"], info["ino"]);
    #[cfg(unix)]
    assert_eq!(published["mode"].as_u64().unwrap() & 0o777, 0o640);
    let mut read = selected.request("read", "Document.md");
    read.identity = Some(identity);
    let Reply::Bytes(bytes) = run(&mounts, &read).unwrap() else {
        panic!()
    };
    assert_eq!(bytes, b"abc");
    let mut rename = selected.request("rename", "Document.md");
    rename.to = Some("Moved.md".into());
    run(&mounts, &rename).unwrap();
    assert_eq!(fs::read(folder.path().join("Moved.md")).unwrap(), b"abc");
}

#[cfg(unix)]
#[test]
fn replaced_roots_and_symlinks_are_refused() {
    let context = tempfile::tempdir().unwrap();
    let path = context.path().join("Research");
    fs::create_dir(&path).unwrap();
    fs::write(context.path().join("other.md"), "unrelated").unwrap();
    std::os::unix::fs::symlink(context.path(), path.join("alias")).unwrap();
    let mounts = Mounts::new(context.path().join("profile"));
    let selected = mounts.select(&path).unwrap();
    run(&mounts, &selected.request("lock", "")).unwrap();
    assert_eq!(stat(&mounts, &selected, "alias")["kind"], "link");
    for action in ["list", "validate"] {
        assert!(run(&mounts, &selected.request(action, "alias")).is_err());
    }
    assert!(run(&mounts, &selected.request("unlink", "alias/other.md")).is_err());
    assert!(context.path().join("other.md").is_file());
    fs::rename(&path, context.path().join("Old")).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(run(&mounts, &selected.request("validate", "")).is_err());
    drop(mounts);
    let reopened = Mounts::new(context.path().join("profile"));
    assert!(run(&reopened, &selected.request("lock", "")).is_err());
}
