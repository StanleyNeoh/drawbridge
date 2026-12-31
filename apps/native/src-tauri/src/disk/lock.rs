// Use the same lock identities as the legacy Electron app. The OS releases the handle even when
// the process terminates abruptly. No sentinel files travel with the Forest.
use cap_std::fs::Dir;
use std::{io, path::Path};

#[cfg(target_os = "linux")]
pub type Lock = std::os::unix::net::UnixListener;

#[cfg(target_os = "linux")]
pub fn acquire(directory: &Dir, _: &Path) -> io::Result<Lock> {
    use cap_fs_ext::MetadataExt;
    use std::os::{linux::net::SocketAddrExt, unix::net::SocketAddr};
    let info = directory.dir_metadata()?;
    let name = format!("drawbridge-forest-{}-{}", info.dev(), info.ino());
    Lock::bind_addr(&SocketAddr::from_abstract_name(name)?)
}

#[cfg(all(unix, not(target_os = "linux")))]
pub type Lock = std::fs::File;

#[cfg(all(unix, not(target_os = "linux")))]
pub fn acquire(directory: &Dir, _: &Path) -> io::Result<Lock> {
    let file = directory.try_clone()?.into_std_file();
    file.try_lock()?;
    Ok(file)
}

#[cfg(windows)]
pub type Lock = std::os::windows::io::OwnedHandle;

#[cfg(windows)]
pub fn acquire(_: &Dir, root: &Path) -> io::Result<Lock> {
    use sha2::{Digest, Sha256};
    use std::os::windows::io::FromRawHandle;
    use windows_sys::Win32::{
        Foundation::INVALID_HANDLE_VALUE,
        Storage::FileSystem::{FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX},
        System::Pipes::{CreateNamedPipeW, PIPE_REJECT_REMOTE_CLIENTS},
    };
    let canonical = root.to_string_lossy();
    let normal = canonical.strip_prefix(r"\\?\").unwrap_or(&canonical);
    let path = normal
        .strip_prefix("UNC\\")
        .map(|rest| format!("\\\\{rest}"))
        .unwrap_or_else(|| normal.to_owned());
    let key: String = Sha256::digest(path.to_lowercase().as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let pipe = format!(r"\\.\pipe\drawbridge-forest-{key}");
    let wide: Vec<u16> = pipe.encode_utf16().chain([0]).collect();
    // SAFETY: the nul-terminated string lives across the call. A successful
    // result is a new, exclusively owned kernel handle.
    let handle = unsafe {
        CreateNamedPipeW(
            wide.as_ptr(),
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_REJECT_REMOTE_CLIENTS,
            1,
            0,
            0,
            0,
            std::ptr::null(),
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: ownership transfers to the RAII guard exactly once.
    Ok(unsafe { Lock::from_raw_handle(handle) })
}
