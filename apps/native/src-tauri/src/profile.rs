use std::{
    fs::{self, File},
    io,
    path::Path,
};

/// The application keeps this handle open for the lifetime of the profile.
pub fn claim(directory: &Path) -> io::Result<Option<File>> {
    fs::create_dir_all(directory)?;
    let lock = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(directory.join("forest.lock"))?;
    match lock.try_lock() {
        Ok(()) => Ok(Some(lock)),
        Err(fs::TryLockError::WouldBlock) => Ok(None),
        Err(fs::TryLockError::Error(error)) => Err(error),
    }
}

#[test]
fn only_one_desktop_process_owns_the_profile() {
    let root = tempfile::tempdir().unwrap();
    let owner = claim(root.path()).unwrap().unwrap();
    assert!(claim(root.path()).unwrap().is_none());
    drop(owner);
    assert!(claim(root.path()).unwrap().is_some());
}
