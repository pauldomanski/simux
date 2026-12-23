//! Project folder ownership and repository preparation.
//!
//! The webview may request one act: make the project folder ready. The command
//! answers only with app-owned outcome kinds. OS and Git diagnostics never
//! cross the command boundary.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFolderOwner {
    name: String,
    path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderReceipt {
    Created,
    Existing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RepositoryReceipt {
    Initialized,
    Existing,
    

    Untouched,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ProjectRepoOutcome {
    Ready {
        path: String,
        folder: FolderReceipt,
        repository: RepositoryReceipt,
    },
    FolderTaken {
        owner: String,
    },
    FolderRefused,
    RepositoryRefused,
}

fn resolved_folder(path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() {
        return None;
    }
    if path.exists() {
        return path.canonicalize().ok();
    }

    let mut missing: Vec<OsString> = Vec::new();
    let mut parent = path;
    while !parent.exists() {
        missing.push(parent.file_name()?.to_os_string());
        parent = parent.parent()?;
    }
    let mut resolved = parent.canonicalize().ok()?;
    for part in missing.into_iter().rev() {
        resolved.push(part);
    }
    Some(resolved)
}

fn folder_owner(path: &Path, owners: &[ProjectFolderOwner]) -> Option<String> {
    let target = resolved_folder(path)?;
    owners.iter().find_map(|owner| {
        let owned = resolved_folder(Path::new(&owner.path))?;
        (owned == target).then(|| owner.name.clone())
    })
}



fn folder_holds_nothing_of_his(path: &Path) -> bool {
    match fs::read_dir(path) {
        Ok(mut entries) => entries.all(|entry| {
            entry.map(|e| e.file_name() == ".git").unwrap_or(false)
        }),
        Err(_) => false,
    }
}

fn is_repo_root(git: &Path, path: &Path) -> bool {
    let Ok(here) = path.canonicalize() else {
        return false;
    };
    let output = Command::new(git)
        .arg("-C")
        .arg(path)
        .arg("rev-parse")
        .arg("--show-toplevel")
        .stdin(Stdio::null())
        .output();
    let Ok(output) = output else {
        return false;
    };
    if !output.status.success() {
        return false;
    }
    let Ok(top) = String::from_utf8(output.stdout) else {
        return false;
    };
    let top = top.trim();
    if top.is_empty() {
        return false;
    }
    // Canonicalised on both sides: the toplevel comes back with symlinks already
    // resolved, and `path` may not be, so a raw comparison would call a healthy
    // repo reached through a symlink "not a root" and re-init it.
    Path::new(top)
        .canonicalize()
        .map(|there| there == here)
        .unwrap_or(false)
}

fn prepare_at(
    path: &Path,
    branch: &str,
    owners: &[ProjectFolderOwner],
    git: &Path,
) -> ProjectRepoOutcome {
    if let Some(owner) = folder_owner(path, owners) {
        return ProjectRepoOutcome::FolderTaken { owner };
    }
    if !path.is_absolute() || path.parent().is_none() {
        return ProjectRepoOutcome::FolderRefused;
    }

    let created = if path.exists() {
        if !path.is_dir() {
            return ProjectRepoOutcome::FolderRefused;
        }
        false
    } else {
        let Some(parent) = path.parent() else {
            return ProjectRepoOutcome::FolderRefused;
        };
        if fs::create_dir_all(parent).is_err() {
            return ProjectRepoOutcome::FolderRefused;
        }
        match fs::create_dir(path) {
            Ok(()) => true,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists && path.is_dir() => {
                false
            }
            Err(_) => return ProjectRepoOutcome::FolderRefused,
        }
    };

    let folder = if created {
        FolderReceipt::Created
    } else {
        FolderReceipt::Existing
    };
    if let Some(owner) = folder_owner(path, owners) {
        return ProjectRepoOutcome::FolderTaken { owner };
    }
    if is_repo_root(git, path) {
        return ProjectRepoOutcome::Ready {
            path: path.to_string_lossy().into_owned(),
            folder,
            repository: RepositoryReceipt::Existing,
        };
    }
    /* AN EXISTING FOLDER WITH CONTENTS IS NOT INITIALISED. Only a folder this
     * press created, or an empty one, becomes a repository. See
     * `RepositoryReceipt::Untouched` for the Documents folder this rule exists
     * for. */
    if !created && !folder_holds_nothing_of_his(path) {
        return ProjectRepoOutcome::Ready {
            path: path.to_string_lossy().into_owned(),
            folder,
            repository: RepositoryReceipt::Untouched,
        };
    }

    let branch = if branch.trim().is_empty() {
        "main"
    } else {
        branch.trim()
    };
    let initialized = Command::new(git)
        .arg("init")
        .arg("--quiet")
        .arg(format!("--initial-branch={branch}"))
        .arg("--")
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success());
    if !initialized {
        if created {
            let _ = fs::remove_dir_all(path);
        }
        return ProjectRepoOutcome::RepositoryRefused;
    }

    ProjectRepoOutcome::Ready {
        path: path.to_string_lossy().into_owned(),
        folder,
        repository: RepositoryReceipt::Initialized,
    }
}

#[tauri::command(async)]
pub fn prepare_project_repo(
    path: String,
    branch: String,
    owners: Vec<ProjectFolderOwner>,
) -> ProjectRepoOutcome {
    if let Some(sentence) = dmux_pty::press_wall::copy_refusal(dmux_pty::press_wall::MacSide::ProjectRepo) { let _ = sentence; return ProjectRepoOutcome::RepositoryRefused; }
    prepare_at(
        Path::new(&path),
        &branch,
        &owners,
        Path::new("/usr/bin/git"),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static SCRATCH_ID: AtomicU64 = AtomicU64::new(1);

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let id = SCRATCH_ID.fetch_add(1, Ordering::Relaxed);
            Self(
                std::env::temp_dir()
                    .join(format!("dmux-project-{label}-{}-{id}", std::process::id())),
            )
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn creates_the_folder_and_initializes_the_repository() {
        let scratch = Scratch::new("ready");
        let project = scratch.0.join("clients").join("northgate");

        let outcome = prepare_at(&project, "main", &[], Path::new("/usr/bin/git"));

        assert_eq!(
            outcome,
            ProjectRepoOutcome::Ready {
                path: project.to_string_lossy().into_owned(),
                folder: FolderReceipt::Created,
                repository: RepositoryReceipt::Initialized,
            }
        );
        assert!(project.is_dir());
        assert!(project.join(".git").exists());

        assert_eq!(
            prepare_at(&project, "main", &[], Path::new("/usr/bin/git")),
            ProjectRepoOutcome::Ready {
                path: project.to_string_lossy().into_owned(),
                folder: FolderReceipt::Existing,
                repository: RepositoryReceipt::Existing,
            }
        );
    }

    

    #[test]
    fn a_git_directory_that_git_refuses_is_not_a_repository() {
        for (label, build) in [
            ("empty", (|dir: &PathBuf| {
                fs::create_dir_all(dir.join(".git")).unwrap();
            }) as fn(&PathBuf)),
            ("exclude-only", |dir: &PathBuf| {
                fs::create_dir_all(dir.join(".git").join("info")).unwrap();
                fs::write(
                    dir.join(".git").join("info").join("exclude"),
                    "# claude-code-runtime\n",
                )
                .unwrap();
            }),
        ] {
            let scratch = Scratch::new("refused");
            let project = scratch.0.join(label);
            fs::create_dir_all(&project).unwrap();
            build(&project);
            assert!(project.join(".git").exists(), "{label}: the trap must be set");

            let outcome = prepare_at(&project, "main", &[], Path::new("/usr/bin/git"));

            // Not reported as an existing repository, which is the bug, and not
            // refused either: the folder is initialised, so the panel that used
            // to break heals it on the way past.
            assert_eq!(
                outcome,
                ProjectRepoOutcome::Ready {
                    path: project.to_string_lossy().into_owned(),
                    folder: FolderReceipt::Existing,
                    repository: RepositoryReceipt::Initialized,
                },
                "{label}"
            );
            assert!(is_repo_root(Path::new("/usr/bin/git"), &project), "{label}: healed");
        }
    }

    /// A broken `.git` INSIDE a healthy repository is still not a root.
    ///
    /// This is the case that rules out the obvious predicate. Measured
    /// 2026-09-04: `git rev-parse --is-inside-work-tree` answers `true` for a
    /// directory holding a broken `.git` when a PARENT is a real repository,
    /// because the parent rescues the query. A guard written on that answer would
    /// call this directory a repository and skip the init, which is the original
    /// defect surviving its own fix.
    #[test]
    fn a_broken_git_inside_a_healthy_parent_is_still_not_a_root() {
        let scratch = Scratch::new("nested");
        let parent = scratch.0.join("parent");
        fs::create_dir_all(&parent).unwrap();
        assert_eq!(
            prepare_at(&parent, "main", &[], Path::new("/usr/bin/git")),
            ProjectRepoOutcome::Ready {
                path: parent.to_string_lossy().into_owned(),
                folder: FolderReceipt::Existing,
                repository: RepositoryReceipt::Initialized,
            }
        );
        let child = parent.join("child");
        fs::create_dir_all(child.join(".git")).unwrap();

        assert!(!is_repo_root(Path::new("/usr/bin/git"), &child));
        assert_eq!(
            prepare_at(&child, "main", &[], Path::new("/usr/bin/git")),
            ProjectRepoOutcome::Ready {
                path: child.to_string_lossy().into_owned(),
                folder: FolderReceipt::Existing,
                repository: RepositoryReceipt::Initialized,
            }
        );
    }

    /// And a PLAIN directory inside a repository is initialised exactly as
    /// before, which is what proves the guard is not a behaviour change wearing
    /// a bug fix's clothes. It has no `.git`, the old check said "not a repo",
    /// and the new one says the same for a different and better reason.
    #[test]
    fn a_plain_directory_inside_a_repository_is_still_initialised() {
        let scratch = Scratch::new("plain");
        let parent = scratch.0.join("parent");
        fs::create_dir_all(&parent).unwrap();
        prepare_at(&parent, "main", &[], Path::new("/usr/bin/git"));
        let child = parent.join("child");

        assert_eq!(
            prepare_at(&child, "main", &[], Path::new("/usr/bin/git")),
            ProjectRepoOutcome::Ready {
                path: child.to_string_lossy().into_owned(),
                folder: FolderReceipt::Created,
                repository: RepositoryReceipt::Initialized,
            }
        );
        assert!(is_repo_root(Path::new("/usr/bin/git"), &child));
    }

    #[test]
    fn an_existing_folder_with_contents_is_left_untouched() {
        let scratch = Scratch::new("untouched");
        let documents = scratch.0.join("Documents");
        fs::create_dir_all(documents.join("Client work")).unwrap();
        fs::write(documents.join("notes.txt"), b"his").unwrap();

        assert_eq!(
            prepare_at(&documents, "main", &[], Path::new("/usr/bin/git")),
            ProjectRepoOutcome::Ready {
                path: documents.to_string_lossy().into_owned(),
                folder: FolderReceipt::Existing,
                repository: RepositoryReceipt::Untouched,
            }
        );
        assert!(!documents.join(".git").exists(), "no repository was made over his folder");
        assert!(documents.join("notes.txt").exists());

        /* An EMPTY existing folder is still initialised: it is a home for the
           project and nothing of his is in it. */
        let empty = scratch.0.join("empty");
        fs::create_dir_all(&empty).unwrap();
        assert_eq!(
            prepare_at(&empty, "main", &[], Path::new("/usr/bin/git")),
            ProjectRepoOutcome::Ready {
                path: empty.to_string_lossy().into_owned(),
                folder: FolderReceipt::Existing,
                repository: RepositoryReceipt::Initialized,
            }
        );
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_folder_owned_through_a_symlink_alias() {
        let scratch = Scratch::new("owner");
        let owned = scratch.0.join("owned");
        let alias = scratch.0.join("alias");
        fs::create_dir_all(&owned).unwrap();
        std::os::unix::fs::symlink(&owned, &alias).unwrap();

        let outcome = prepare_at(
            &alias,
            "main",
            &[ProjectFolderOwner {
                name: "North".to_string(),
                path: owned.to_string_lossy().into_owned(),
            }],
            Path::new("/usr/bin/git"),
        );

        assert_eq!(
            outcome,
            ProjectRepoOutcome::FolderTaken {
                owner: "North".to_string()
            }
        );
        assert!(!owned.join(".git").exists());
    }

    #[test]
    fn folder_failure_returns_only_the_closed_kind() {
        let scratch = Scratch::new("folder-refused");
        fs::create_dir_all(&scratch.0).unwrap();
        let file = scratch.0.join("not-a-folder");
        fs::write(&file, b"held").unwrap();

        let outcome = prepare_at(
            &file.join("northgate"),
            "main",
            &[],
            Path::new("/usr/bin/git"),
        );

        assert_eq!(outcome, ProjectRepoOutcome::FolderRefused);
    }

    #[test]
    fn failed_git_removes_only_the_folder_this_command_created() {
        let scratch = Scratch::new("git-refused");
        let project = scratch.0.join("northgate");

        let outcome = prepare_at(&project, "main", &[], Path::new("/dmux/no-such-git"));

        assert_eq!(outcome, ProjectRepoOutcome::RepositoryRefused);
        assert!(!project.exists());
    }
}
