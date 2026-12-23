//! Place complete media files under Downloads without following directory links.

use rustix::fs::{linkat, mkdirat, openat, unlinkat, AtFlags, Mode, OFlags};
use rustix::io::Errno;
use std::{
    fs::File,
    io::{self, Read, Write},
    path::Path,
};

pub(super) fn save(home: &Path, path: &Path, bytes: &[u8]) -> Result<String, String> {
    if !super::under_downloads_of(home, path) {
        return Err(format!(
            "SIMUX saves media only in your Downloads folder, not at {}",
            path.display()
        ));
    }
    let relative = path.strip_prefix(home).map_err(|e| e.to_string())?;
    write_under(home, relative, bytes)
        .map_err(|e| format!("Could not save {}. {e}", path.display()))?;
    Ok(path.to_string_lossy().into_owned())
}

fn write_under(root: &Path, relative: &Path, bytes: &[u8]) -> io::Result<()> {
    let name = relative
        .file_name()
        .ok_or_else(|| io::Error::other("A file name is required."))?;
    let mut parent = File::open(root)?;
    let dir_flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    for component in relative.parent().unwrap_or(Path::new("")).components() {
        let std::path::Component::Normal(folder) = component else {
            return Err(io::Error::other("Invalid folder."));
        };
        let next = match openat(&parent, folder, dir_flags, Mode::empty()) {
            Err(Errno::NOENT) => {
                match mkdirat(&parent, folder, Mode::RWXU) {
                    Ok(()) | Err(Errno::EXIST) => (),
                    Err(e) => return Err(e.into()),
                }
                openat(&parent, folder, dir_flags, Mode::empty())?
            }
            result => result?,
        };
        parent = File::from(next);
    }
    let mut random = [0u8; 16];
    getrandom::fill(&mut random).map_err(|e| io::Error::other(e.to_string()))?;
    let part = format!(".simux-{:032x}.part", u128::from_ne_bytes(random));
    let fd = openat(
        &parent,
        part.as_str(),
        OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::CLOEXEC,
        Mode::RUSR | Mode::WUSR,
    )?;
    // No destination is visible until the complete file can be linked into place.
    let result = (|| {
        let mut file = File::from(fd);
        file.write_all(bytes)?;
        drop(file);
        match linkat(&parent, part.as_str(), &parent, name, AtFlags::empty()) {
            Ok(()) => Ok(()),
            Err(Errno::EXIST) => {
                let read = openat(
                    &parent,
                    name,
                    OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
                    Mode::empty(),
                )?;
                let mut existing = File::from(read);
                let metadata = existing.metadata()?;
                if metadata.is_file() && metadata.len() == bytes.len() as u64 {
                    let mut buf = [0u8; 8192];
                    let mut matching = true;
                    for expected in bytes.chunks(buf.len()) {
                        let chunk = &mut buf[..expected.len()];
                        existing.read_exact(chunk)?;
                        if chunk != expected {
                            matching = false;
                            break;
                        }
                    }
                    if matching {
                        return Ok(());
                    }
                }
                Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "SIMUX will not overwrite a different file.",
                ))
            }
            Err(e) => Err(e.into()),
        }
    })();
    let cleanup = unlinkat(&parent, part.as_str(), AtFlags::empty());
    result?;
    cleanup?;
    Ok(())
}
