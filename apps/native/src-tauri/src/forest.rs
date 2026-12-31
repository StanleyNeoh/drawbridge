use std::{
    fs::{self, File},
    io::{self, Read},
    path::PathBuf,
    sync::Mutex,
};

pub const MAX_BYTES: usize = 32 * 1024 * 1024;

/// Own the native profile for the life of the app. The first preview stored
/// forest.zip here. Migration only reads it so the original stays available.
pub struct Store {
    directory: PathBuf,
    session: Mutex<Option<File>>,
}

impl Store {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            session: Mutex::new(None),
        }
    }

    pub fn claim(&self) -> Result<bool, String> {
        let mut session = self
            .session
            .lock()
            .map_err(|_| "Forest lock unavailable.")?;
        if session.is_none() {
            fs::create_dir_all(&self.directory).map_err(io_message)?;
            let lock = File::options()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(self.directory.join("forest.lock"))
                .map_err(io_message)?;
            match lock.try_lock() {
                Ok(()) => (),
                Err(fs::TryLockError::WouldBlock) => return Ok(false),
                Err(fs::TryLockError::Error(error)) => return Err(io_message(error)),
            }
            *session = Some(lock);
        }
        Ok(true)
    }

    pub fn load(&self) -> Result<Vec<u8>, String> {
        if !self.claim()? {
            return Err("Close the other Drawbridge window, then retry.".into());
        }
        let file = match File::open(self.directory.join("forest.zip")) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(io_message(error)),
        };
        let mut bytes = Vec::new();
        file.take(MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(io_message)?;
        validate(&bytes)?;
        Ok(bytes)
    }
}

pub fn validate(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_BYTES || !bytes.starts_with(b"PK\x03\x04") {
        return Err("The local Forest is damaged or exceeds 32 MiB.".into());
    }
    Ok(())
}

fn io_message(error: io::Error) -> String {
    format!("Cannot access the local Forest. {error}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_owns_the_profile_even_after_preview_migration() {
        let root = tempfile::tempdir().unwrap();
        let owner = Store::new(root.path().into());
        let second = Store::new(root.path().into());
        assert!(owner.claim().unwrap());
        assert!(owner.claim().unwrap());
        assert!(!second.claim().unwrap());
        drop(owner);
        assert!(second.claim().unwrap());
    }

    #[test]
    fn preview_import_requires_ownership_and_leaves_the_source_intact() {
        let root = tempfile::tempdir().unwrap();
        let owner = Store::new(root.path().into());
        let other = Store::new(root.path().into());
        assert!(owner.load().unwrap().is_empty());
        let original = b"PK\x03\x04preview";
        fs::write(root.path().join("forest.zip"), original).unwrap();
        assert_eq!(owner.load().unwrap(), original);
        assert!(other.load().is_err());
        drop(owner);
        assert_eq!(other.load().unwrap(), original);
        assert_eq!(fs::read(root.path().join("forest.zip")).unwrap(), original);
    }

    #[test]
    fn damaged_files_do_not_silently_start_a_new_forest() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("forest.zip"), []).unwrap();
        let store = Store::new(root.path().into());
        assert!(store.load().is_err());
        assert!(validate(&vec![0; MAX_BYTES + 1]).is_err());
    }
}
