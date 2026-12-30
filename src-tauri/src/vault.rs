// file system access for the vault, every path is checked to stay inside the chosen folder
use crate::paths::{self, millis, normalize};
use rayon::prelude::*;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

const MAX_FILES: usize = 200_000;
const MAX_DEPTH: usize = 64;
const MAX_TEXT_BYTES: u64 = 32 * 1024 * 1024;
// a vault's name, long enough for any real one
const MAX_NAME: usize = 80;
// a vault's icon, an emoji or one of morrow's flat icons, which are all far shorter
const MAX_ICON: usize = 64;
pub const MAX_FILE_BYTES: u64 = 1024 * 1024 * 1024;
const TEMP_MARK: &str = ".morrow-tmp-";

struct Open {
    root: PathBuf,
    real_root: PathBuf,
    _watcher: Option<notify::RecommendedWatcher>,
}

static OPEN: Mutex<Option<Open>> = Mutex::new(None);
// size, modified time and hash of each file, so an unchanged file is not read again
type HashCache = HashMap<PathBuf, (u64, f64, String)>;
static HASHES: Mutex<Option<HashCache>> = Mutex::new(None);

pub type Result<T> = std::result::Result<T, String>;

// a markdown file opened by itself, from a folder that is no vault. the folder it is in stands for the vault,
// but nothing else in there is read or changed, and what morrow keeps for a vault goes with the app's own files
struct Single {
    // the file's name now, a new title renames it
    name: String,
    aside: PathBuf,
}
static SINGLE: Mutex<Option<Single>> = Mutex::new(None);

pub fn open_single(file: &Path) {
    let key = hex(&Sha256::digest(file.to_string_lossy().as_bytes()));
    if let Ok(mut single) = SINGLE.lock() {
        *single = Some(Single {
            name: base_name(file),
            aside: paths::data_dir().join("files").join(&key[..16]),
        });
    }
}

// the name of the one file that is open, None for a vault
pub fn single_name() -> Option<String> {
    SINGLE
        .lock()
        .ok()?
        .as_ref()
        .map(|single| single.name.clone())
}

// the folder morrow's own .morrow is in, the vault itself but for a file opened by itself
fn own_root(root: &Path) -> PathBuf {
    SINGLE
        .lock()
        .ok()
        .and_then(|single| single.as_ref().map(|single| single.aside.clone()))
        .unwrap_or_else(|| root.to_path_buf())
}

fn is_own(relative: &str) -> bool {
    relative == ".morrow" || relative.starts_with(".morrow/")
}

// with one file open the only page that can be written or renamed is that file
fn single_allows(op: &VaultOp) -> bool {
    let Some(name) = single_name() else {
        return true;
    };
    let fine = |path: &str| is_own(path) || path == name;
    match op {
        VaultOp::Write { path, .. } => fine(path),
        // it is only renamed where it is
        VaultOp::Rename { from, to, .. } => {
            (is_own(from) && is_own(to)) || (from == &name && !to.contains('/') && is_page(to))
        }
        VaultOp::Remove { path, .. } | VaultOp::Delete { path } | VaultOp::Rmdir { path } => {
            is_own(path)
        }
        VaultOp::Mkdir { .. } => true,
    }
}

// the vault a file is in and where it is there, of the vaults that were opened before. a folder that only
// looks like a vault is not opened as one, its plugins would run without being asked for
pub fn vault_of(file: &Path) -> Option<(String, String)> {
    let file = dunce::canonicalize(file).ok()?;
    read_list()
        .recent
        .into_iter()
        .filter_map(|(path, _)| {
            let root = dunce::canonicalize(&path).ok()?;
            let relative = to_relative(&root, &file);
            (!relative.is_empty() && !is_hidden(&relative)).then_some((path, relative))
        })
        // of a vault inside another the inner one
        .min_by_key(|(_, relative)| relative.len())
}

fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn list_file() -> PathBuf {
    paths::data_dir().join("vaults.json")
}

#[derive(Default)]
struct VaultList {
    current: Option<String>,
    recent: Vec<(String, f64)>,
}

fn read_list() -> VaultList {
    let Some(raw) = paths::read_json(&list_file()) else {
        return VaultList::default();
    };
    let current = raw["current"]
        .as_str()
        .filter(|path| Path::new(path).is_absolute())
        .map(String::from);
    let recent = raw["recent"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let path = item["path"].as_str()?;
                    Path::new(path)
                        .is_absolute()
                        .then(|| (path.to_string(), item["openedAt"].as_f64().unwrap_or(0.0)))
                })
                .take(20)
                .collect()
        })
        .unwrap_or_default();
    VaultList { current, recent }
}

fn write_list(list: &VaultList) -> Result<()> {
    let recent: Vec<Value> = list
        .recent
        .iter()
        .map(|(path, at)| json!({ "path": path, "openedAt": at }))
        .collect();
    let body = serde_json::to_vec_pretty(&json!({ "current": list.current, "recent": recent }))
        .map_err(err)?;
    paths::write_atomic_plain(&list_file(), &body).map_err(err)
}

fn is_dir(path: &Path) -> bool {
    fs::metadata(path)
        .map(|info| info.is_dir())
        .unwrap_or(false)
}

fn exists(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

// two spellings of one file, in other cases or with its accents written another way, where the disk takes those
// for the same name. two files are never one, also on a disk that keeps such names apart
fn same_file(one: &Path, other: &Path) -> bool {
    match (dunce::canonicalize(one), dunce::canonicalize(other)) {
        (Ok(one), Ok(other)) => one == other,
        _ => false,
    }
}

fn base_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

// the name a vault was given, kept in the vault so it travels with it, or else its folder's name. a folder
// called "vault" in every project would otherwise show the same name for each
fn display_name(root: &Path) -> String {
    paths::read_json(&root.join(".morrow").join("vault.json"))
        .and_then(|raw| {
            raw["name"]
                .as_str()
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(String::from)
        })
        .unwrap_or_else(|| base_name(root))
}

// an icon a vault can be given: an emoji or one of morrow's flat icons. a picture of its own is left out, as
// it is kept inside that vault and could not be shown in the menu while another vault is open
fn clean_icon(icon: &str) -> Option<String> {
    let icon = icon.trim();
    (!icon.is_empty()
        && icon.chars().count() <= MAX_ICON
        && !icon.starts_with("emoji:")
        && !icon.chars().any(char::is_control))
    .then(|| icon.to_string())
}

fn icon_in(raw: &Value) -> Option<String> {
    raw["icon"].as_str().and_then(clean_icon)
}

// the icon a vault was given, kept in the vault beside its name so it travels with it
fn vault_icon(root: &Path) -> Option<String> {
    paths::read_json(&root.join(".morrow").join("vault.json")).and_then(|raw| icon_in(&raw))
}

// vault.json with one setting given or taken away, keeping every key morrow does not know
fn with_setting(mut raw: Value, key: &str, value: Option<String>) -> Value {
    if let Some(fields) = raw.as_object_mut() {
        match value {
            Some(value) => {
                fields.insert(key.to_string(), json!(value));
            }
            None => {
                fields.remove(key);
            }
        }
    }
    raw
}

pub fn state() -> Value {
    let list = read_list();
    let recent: Vec<Value> = list
        .recent
        .iter()
        .map(|(path, _)| {
            let root = Path::new(path);
            json!({ "path": path, "name": display_name(root), "icon": vault_icon(root), "exists": is_dir(root) })
        })
        .collect();
    let current = list.current.filter(|path| is_dir(Path::new(path)));
    json!({ "current": current, "recent": recent })
}

pub fn select(dir: &str) -> Value {
    let path = Path::new(dir);
    if !path.is_absolute() {
        return json!({ "ok": false, "error": "Choose a folder." });
    }
    let resolved = normalize(path);
    if !is_dir(&resolved) {
        return json!({ "ok": false, "error": "That folder does not exist any more." });
    }
    if resolved.parent().is_none() || resolved == paths::home_dir() {
        return json!({
            "ok": false,
            "error": "Choose a folder of its own for your notes, not your whole drive or home folder."
        });
    }
    let text = resolved.to_string_lossy().into_owned();
    let mut list = read_list();
    list.current = Some(text.clone());
    list.recent.retain(|(path, _)| *path != text);
    list.recent.insert(0, (text, paths::now_ms() as f64));
    list.recent.truncate(20);
    match write_list(&list) {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

// the vaults in the order they were dragged into in settings, any left out keep their place after them
pub fn reorder(order: &[String]) -> Result<()> {
    let mut list = read_list();
    list.recent.sort_by_key(|(path, _)| {
        order
            .iter()
            .position(|item| item == path)
            .unwrap_or(usize::MAX)
    });
    write_list(&list)
}

pub fn forget(dir: &str) -> Result<()> {
    let mut list = read_list();
    list.recent.retain(|(path, _)| path != dir);
    if list.current.as_deref() == Some(dir) {
        list.current = None;
    }
    write_list(&list)
}

// a new vault named Morrow, or Morrow 2 and so on when that is taken, in the given folder
pub fn create_default_in(documents: &Path) -> Result<String> {
    let mut candidate = documents.join("Morrow");
    let mut n = 2;
    while exists(&candidate) {
        candidate = documents.join(format!("Morrow {n}"));
        n += 1;
    }
    fs::create_dir_all(&candidate).map_err(err)?;
    Ok(candidate.to_string_lossy().into_owned())
}

// the folder of a new vault with the name it was given. one that is already there is only used while it is
// empty, so a vault is never made out of someone's files unasked
pub fn create(name: &str, parent: &Path) -> Result<String> {
    let cleaned = paths::safe_file_name(name, "");
    let name = cleaned.trim_matches(|c| c == '.' || c == ' ');
    if name.is_empty() || !parent.is_absolute() {
        return Err("That name can't be used for a folder.".into());
    }
    let folder = parent.join(name);
    let empty = || fs::read_dir(&folder).is_ok_and(|mut entries| entries.next().is_none());
    if exists(&folder) && !empty() {
        return Err("exists".into());
    }
    fs::create_dir_all(&folder).map_err(err)?;
    Ok(folder.to_string_lossy().into_owned())
}

pub fn chooser_start(start: Option<String>) -> PathBuf {
    start
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && is_dir(path))
        .unwrap_or_else(paths::documents_dir)
}

fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_symlink() {
            let link = fs::read_link(entry.path())?;
            #[cfg(unix)]
            std::os::unix::fs::symlink(link, &target)?;
            #[cfg(windows)]
            {
                let _ = link;
            }
        } else if kind.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

// copies the open vault, history and all, into another folder such as a cloud app's, and returns the copy
pub fn copy_into(parent: &str) -> Value {
    let Some(root) = current() else {
        return json!({ "ok": false, "error": "No vault is open." });
    };
    let into = Path::new(parent);
    if !into.is_absolute() || !is_dir(into) {
        return json!({ "ok": false, "error": "That folder does not exist." });
    }
    let into = normalize(into);
    if paths::is_inside(&into, &root) {
        return json!({ "ok": false, "error": "Choose a folder outside this vault." });
    }
    let name = base_name(&root);
    let mut target = into.join(&name);
    let mut n = 2;
    while exists(&target) {
        target = into.join(format!("{name} {n}"));
        n += 1;
    }
    if let Err(error) = copy_tree(&root, &target) {
        let _ = fs::remove_dir_all(&target);
        return json!({ "ok": false, "error": format!("The vault could not be copied: {error}") });
    }
    json!({ "ok": true, "path": target.to_string_lossy() })
}

pub fn current() -> Option<PathBuf> {
    OPEN.lock().ok()?.as_ref().map(|open| open.root.clone())
}

fn roots() -> Result<(PathBuf, PathBuf)> {
    let guard = OPEN.lock().map_err(err)?;
    let open = guard.as_ref().ok_or("No vault is open.")?;
    Ok((open.root.clone(), open.real_root.clone()))
}

pub fn open(dir: &str, on_changes: impl Fn(Vec<Value>) + Send + 'static) -> Result<()> {
    close();
    let root = normalize(Path::new(dir));
    let real_root = dunce::canonicalize(&root).map_err(err)?;
    let watcher = start_watching(&root, on_changes);
    *OPEN.lock().map_err(err)? = Some(Open {
        root,
        real_root,
        _watcher: watcher,
    });
    Ok(())
}

pub fn close() {
    if let Ok(mut open) = OPEN.lock() {
        *open = None;
    }
}

// a vault relative path to an absolute one, refusing anything that would leave the vault
pub fn resolve(relative: &str) -> Result<PathBuf> {
    let (root, _) = roots()?;
    if is_own(relative) {
        return resolve_in(&own_root(&root), relative);
    }
    resolve_in(&root, relative)
}

fn resolve_in(root: &Path, relative: &str) -> Result<PathBuf> {
    if relative.is_empty()
        || relative.len() > 4096
        || relative.contains('\0')
        || relative.contains('\\')
    {
        return Err("Invalid path.".into());
    }
    let candidate = Path::new(relative);
    if candidate.is_absolute() || candidate.has_root() || relative.starts_with('/') {
        return Err("Invalid path.".into());
    }
    let absolute = normalize(&root.join(candidate));
    if absolute != root && !absolute.starts_with(root) {
        return Err("That path is outside the vault.".into());
    }
    Ok(absolute)
}

// writes must not follow a link out of the vault
fn check_real(absolute: &Path) -> Result<()> {
    let (root, mut real_root) = roots()?;
    let own = own_root(&root);
    if own != root && absolute.starts_with(&own) {
        fs::create_dir_all(&own).map_err(err)?;
        real_root = dunce::canonicalize(&own).map_err(err)?;
    }
    let mut dir = absolute.parent().map(Path::to_path_buf).unwrap_or_default();
    while !exists(&dir) {
        match dir.parent() {
            Some(parent) => dir = parent.to_path_buf(),
            None => break,
        }
    }
    let real = dunce::canonicalize(&dir).map_err(err)?;
    if real != real_root && !real.starts_with(&real_root) {
        return Err("That path is outside the vault.".into());
    }
    Ok(())
}

fn to_relative(root: &Path, absolute: &Path) -> String {
    absolute
        .strip_prefix(root)
        .map(|rest| {
            rest.components()
                .map(|part| part.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default()
}

fn is_hidden(relative: &str) -> bool {
    relative
        .split('/')
        .enumerate()
        .any(|(index, part)| part.starts_with('.') && !(index == 0 && part == ".trash"))
}

fn is_page(relative: &str) -> bool {
    let lower = relative.to_ascii_lowercase();
    [".md", ".canvas", ".base"]
        .iter()
        .any(|extension| lower.ends_with(extension))
}

fn birth(info: &fs::Metadata) -> f64 {
    let created = millis(info.created());
    if created > 0.0 {
        created
    } else {
        millis(info.modified())
    }
}

pub fn scan() -> Result<Value> {
    let (root, _) = roots()?;
    let mut pages: Vec<(PathBuf, String)> = Vec::new();
    let mut folders: Vec<Value> = Vec::new();
    let mut others: Vec<String> = Vec::new();
    let mut count = 0usize;
    let mut stack = vec![(root.clone(), 0usize)];
    if let Some(name) = single_name() {
        stack.clear();
        pages.push((root.join(&name), name));
    }
    while let Some((dir, depth)) = stack.pop() {
        if depth > MAX_DEPTH || count > MAX_FILES {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            count += 1;
            if count > MAX_FILES {
                break;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let absolute = entry.path();
            let relative = to_relative(&root, &absolute);
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if name.contains(TEMP_MARK) || kind.is_symlink() || is_hidden(&relative) {
                continue;
            }
            if kind.is_dir() {
                let mtime = fs::metadata(&absolute)
                    .map(|info| millis(info.modified()))
                    .unwrap_or(0.0);
                let empty = fs::read_dir(&absolute)
                    .map(|mut items| items.next().is_none())
                    .unwrap_or(false);
                folders.push(json!({ "path": relative, "mtime": mtime, "empty": empty }));
                stack.push((absolute, depth + 1));
            } else if kind.is_file() {
                if is_page(&relative) {
                    pages.push((absolute, relative));
                } else {
                    others.push(relative);
                }
            }
        }
    }
    // pages are read many at a time, which is far quicker than one by one on every kind of disk
    let read: Vec<std::result::Result<Value, String>> = pages
        .into_par_iter()
        .filter_map(|(absolute, relative)| {
            let Ok(info) = fs::metadata(&absolute) else {
                return Some(Err(relative));
            };
            if info.len() > MAX_TEXT_BYTES {
                return Some(Err(relative));
            }
            let text = fs::read(&absolute).ok()?;
            Some(Ok(json!({
                "path": relative,
                "text": String::from_utf8_lossy(&text),
                "mtime": millis(info.modified()),
                "birthtime": birth(&info),
            })))
        })
        .collect();
    let mut files = Vec::with_capacity(read.len());
    for item in read {
        match item {
            Ok(file) => files.push(file),
            Err(relative) => others.push(relative),
        }
    }
    let own = own_root(&root);
    let json_at = |relative: &str| paths::read_json(&own.join(relative)).unwrap_or(Value::Null);
    Ok(json!({
        "files": files,
        "folders": folders,
        "others": others,
        "registry": json_at(".morrow/workspace.json"),
        "recent": json_at(".morrow/recent.json"),
    }))
}

fn read_text_or_none(absolute: &Path) -> Result<Option<String>> {
    match fs::read(absolute) {
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(err(error)),
    }
}

fn random_hex(len: usize) -> String {
    use rand::Rng;
    let mut rng = rand::thread_rng();
    (0..len)
        .map(|_| format!("{:x}", rng.gen_range(0..16)))
        .collect()
}

// writes beside the target first, so a crash never leaves half a file
fn write_atomic(absolute: &Path, data: &[u8]) -> Result<()> {
    fill_atomic(absolute, |file| {
        file.write_all(data).map_err(err)?;
        Ok(true)
    })
    .map(|_| ())
}

// the same with whatever writes the file, which can say there is nothing to write after all
fn fill_atomic(absolute: &Path, fill: impl FnOnce(&mut fs::File) -> Result<bool>) -> Result<bool> {
    check_real(absolute)?;
    let parent = absolute.parent().ok_or("Invalid path.")?;
    fs::create_dir_all(parent).map_err(err)?;
    let temp = parent.join(format!("{TEMP_MARK}{}", random_hex(12)));
    let filled = fs::File::create(&temp)
        .map_err(err)
        .and_then(|mut file| fill(&mut file))
        .and_then(|filled| {
            if filled {
                fs::rename(&temp, absolute).map_err(err)?;
            }
            Ok(filled)
        });
    if !matches!(filled, Ok(true)) {
        let _ = fs::remove_file(&temp);
    }
    filled
}

fn some<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> std::result::Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum VaultOp {
    Write {
        path: String,
        text: String,
        // missing means write whatever is there, null means only when there is no file yet
        #[serde(default, deserialize_with = "some")]
        expect: Option<Option<String>>,
    },
    Rename {
        from: String,
        to: String,
        #[serde(default)]
        optional: bool,
    },
    Remove {
        path: String,
        expect: Option<String>,
    },
    Mkdir {
        path: String,
    },
    Rmdir {
        path: String,
    },
    Delete {
        path: String,
    },
}

fn failed(code: &str, message: impl Into<String>) -> Value {
    json!({ "ok": false, "code": code, "message": message.into() })
}

fn apply_one(op: VaultOp) -> Result<Value> {
    if !single_allows(&op) {
        // the folder a page's subpages would be in is nothing of a file opened by itself, it stays as it is
        if matches!(
            op,
            VaultOp::Rename { optional: true, .. } | VaultOp::Rmdir { .. }
        ) {
            return Ok(json!({ "ok": true }));
        }
        return Ok(failed("error", "Only this file is open."));
    }
    match op {
        VaultOp::Write { path, text, expect } => {
            let absolute = resolve(&path)?;
            if let Some(expect) = expect {
                let current = read_text_or_none(&absolute)?;
                if current != expect {
                    return Ok(json!({
                        "ok": false,
                        "code": "conflict",
                        "message": format!("{path} changed on disk."),
                        "current": current,
                    }));
                }
            }
            write_atomic(&absolute, text.as_bytes())?;
        }
        VaultOp::Rename {
            from: from_rel,
            to: to_rel,
            optional,
        } => {
            let from = resolve(&from_rel)?;
            let to = resolve(&to_rel)?;
            if !exists(&from) {
                return Ok(if optional {
                    json!({ "ok": true })
                } else {
                    failed("error", format!("{from_rel} is missing."))
                });
            }
            if exists(&to) && !same_file(&from, &to) {
                return Ok(failed("exists", format!("{to_rel} already exists.")));
            }
            check_real(&from)?;
            check_real(&to)?;
            if let Some(parent) = to.parent() {
                fs::create_dir_all(parent).map_err(err)?;
            }
            fs::rename(&from, &to).map_err(err)?;
            if let Ok(mut single) = SINGLE.lock() {
                if let Some(single) = single.as_mut().filter(|single| single.name == from_rel) {
                    single.name = to_rel;
                }
            }
        }
        VaultOp::Remove { path, expect } => {
            let absolute = resolve(&path)?;
            if !exists(&absolute) {
                return Ok(json!({ "ok": true }));
            }
            check_real(&absolute)?;
            if let Some(expected) = expect {
                if !absolute.is_file()
                    || absolute.is_symlink()
                    || fs::read(&absolute).map_err(err)? != expected.as_bytes()
                {
                    return Ok(failed(
                        "error",
                        format!(
                            "{path} changed on disk. Reload before converting it into a folder."
                        ),
                    ));
                }
            }
            // phones have no system trash, there the vault's own deleted folder keeps it
            #[cfg(desktop)]
            let trashed = trash::delete(&absolute).is_ok();
            #[cfg(mobile)]
            let trashed = false;
            if !trashed {
                // without a system trash the file is kept in the vault's own deleted folder instead
                let (root, _) = roots()?;
                let keep = own_root(&root)
                    .join(".morrow")
                    .join("deleted")
                    .join(format!("{}-{}", paths::now_ms(), base_name(&absolute)));
                fs::create_dir_all(keep.parent().unwrap_or(&root)).map_err(err)?;
                fs::rename(&absolute, &keep).map_err(err)?;
            }
        }
        VaultOp::Delete { path } => {
            // only morrow's own bookkeeping is ever deleted outright, pages always go to the trash
            if !path.starts_with(".morrow/") {
                return Ok(failed("error", "Only Morrow files can be deleted."));
            }
            let absolute = resolve(&path)?;
            match fs::remove_file(&absolute) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(err(error))
                }
                _ => {}
            }
        }
        VaultOp::Mkdir { path } => {
            fs::create_dir_all(resolve(&path)?).map_err(err)?;
        }
        VaultOp::Rmdir { path } => {
            // folders that still hold something stay. what finder and explorer leave behind in a folder
            // they have shown doesn't count, a mac otherwise never empties one
            let absolute = resolve(&path)?;
            if let Ok(items) = fs::read_dir(&absolute) {
                let names: Vec<String> = items
                    .flatten()
                    .map(|item| item.file_name().to_string_lossy().to_string())
                    .collect();
                if !names.is_empty()
                    && names
                        .iter()
                        .all(|name| SYSTEM_JUNK.contains(&name.as_str()))
                {
                    for name in &names {
                        let _ = fs::remove_file(absolute.join(name));
                    }
                }
            }
            let _ = fs::remove_dir(&absolute);
        }
    }
    Ok(json!({ "ok": true }))
}

// files the system keeps in folders it has shown, never anyone's notes
const SYSTEM_JUNK: [&str; 3] = [".DS_Store", "Thumbs.db", "desktop.ini"];

pub fn apply(ops: Value) -> Vec<Value> {
    let Value::Array(ops) = ops else {
        return vec![failed("error", "Invalid operations.")];
    };
    let mut results = Vec::new();
    for raw in ops {
        let result = match serde_json::from_value::<VaultOp>(raw) {
            Ok(op) => apply_one(op).unwrap_or_else(|error| failed("error", error)),
            Err(_) => failed("error", "Unknown operation."),
        };
        let ok = result["ok"].as_bool() == Some(true);
        results.push(result);
        if !ok {
            break;
        }
    }
    results
}

pub fn read_text(relative: &str) -> Result<Option<String>> {
    read_text_or_none(&resolve(relative)?)
}

pub fn read_bytes(relative: &str) -> Option<Vec<u8>> {
    let absolute = resolve(relative).ok()?;
    let info = fs::metadata(&absolute).ok()?;
    if !info.is_file() || info.len() > MAX_FILE_BYTES {
        return None;
    }
    fs::read(absolute).ok()
}

pub fn create_file(relative: &str, data: &[u8]) -> Result<()> {
    write_atomic(&new_file(relative)?, data)
}

// a new file written by what is given, false when that had nothing to write and there is no file
pub fn create_with(
    relative: &str,
    fill: impl FnOnce(&mut fs::File) -> Result<bool>,
) -> Result<bool> {
    fill_atomic(&new_file(relative)?, fill)
}

// a file made a moment ago for something that did not go through, which has no place in the trash
pub fn discard(relative: &str) -> Result<()> {
    let absolute = resolve(relative)?;
    check_real(&absolute)?;
    fs::remove_file(absolute).map_err(err)
}

fn new_file(relative: &str) -> Result<PathBuf> {
    let absolute = resolve(relative)?;
    if exists(&absolute) {
        return Err("A file with that name already exists.".into());
    }
    Ok(absolute)
}

// a file the person changed in morrow, such as a pdf they highlighted, written over the one that is there.
// it must still be there, so a file deleted or moved elsewhere in the meantime is never made again
pub fn replace_file(relative: &str, data: &[u8]) -> Result<()> {
    let absolute = resolve(relative)?;
    if !absolute.is_file() {
        return Err("The file is no longer there.".into());
    }
    write_atomic(&absolute, data)
}

pub fn path_exists(relative: &str) -> Result<bool> {
    Ok(exists(&resolve(relative)?))
}

// the files in a folder and in those inside it. without a name it is the whole vault, but for what is hidden
pub fn list(relative: &str) -> Result<Vec<Value>> {
    let (mut root, _) = roots()?;
    if is_own(relative) {
        root = own_root(&root);
    } else if single_name().is_some() {
        return Ok(Vec::new());
    }
    list_in(&root, relative)
}

fn list_in(root: &Path, relative: &str) -> Result<Vec<Value>> {
    let whole = relative.is_empty();
    let dir = if whole {
        root.to_path_buf()
    } else {
        resolve_in(root, relative)?
    };
    let mut result = Vec::new();
    let mut stack = vec![(dir, 0usize)];
    while let Some((current, depth)) = stack.pop() {
        if depth > MAX_DEPTH || result.len() > MAX_FILES {
            continue;
        }
        let Ok(entries) = fs::read_dir(&current) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if entry.file_name().to_string_lossy().contains(TEMP_MARK) || kind.is_symlink() {
                continue;
            }
            let path = to_relative(root, &entry.path());
            if whole && is_hidden(&path) {
                continue;
            }
            if kind.is_dir() {
                stack.push((entry.path(), depth + 1));
            } else if kind.is_file() {
                if let Ok(info) = entry.metadata() {
                    result.push(json!({
                        "path": path,
                        "size": info.len(),
                        "mtime": millis(info.modified()),
                        "birthtime": birth(&info),
                    }));
                }
            }
        }
    }
    Ok(result)
}

// ---- for sync between computers

// files in the vault that sync leaves alone, written in its .morrowignore the way a .gitignore is: a pattern
// a line, *.blend, renders/, /exports/*.mp4, a ! before one to take a file back, # for a note
pub const IGNORE_FILE: &str = ".morrowignore";

#[derive(Debug, Clone)]
pub struct IgnoreRule {
    pattern: String,
    negate: bool,
    dir_only: bool,
    // with a slash before its end it is matched from the vault's top, without one against any name
    anchored: bool,
}

pub fn parse_ignore(text: &str) -> Vec<IgnoreRule> {
    text.lines()
        .filter_map(|line| {
            let line = line.trim_end_matches('\r').trim();
            if line.is_empty() || line.starts_with('#') {
                return None;
            }
            let (negate, line) = match line.strip_prefix('!') {
                Some(rest) => (true, rest),
                None => (false, line),
            };
            let dir_only = line.ends_with('/');
            let line = line.trim_end_matches('/');
            let anchored = line.contains('/');
            let pattern = line.trim_start_matches('/').to_string();
            (!pattern.is_empty()).then_some(IgnoreRule {
                pattern,
                negate,
                dir_only,
                anchored,
            })
        })
        .collect()
}

// * and ? stay within a name, ** crosses folders
fn glob(pattern: &[u8], text: &[u8]) -> bool {
    match pattern.first() {
        None => text.is_empty(),
        Some(b'*') if pattern.get(1) == Some(&b'*') => {
            let rest = pattern[2..].strip_prefix(b"/").unwrap_or(&pattern[2..]);
            // at the end it takes everything left
            if rest.is_empty() {
                return true;
            }
            (0..=text.len()).any(|at| (at == 0 || text[at - 1] == b'/') && glob(rest, &text[at..]))
                || glob(rest, text)
        }
        Some(b'*') => (0..=text.len())
            .take_while(|at| *at == 0 || text[at - 1] != b'/')
            .any(|at| glob(&pattern[1..], &text[at..])),
        Some(b'?') => text.first().is_some_and(|c| *c != b'/') && glob(&pattern[1..], &text[1..]),
        Some(c) => {
            text.first().is_some_and(|t| t.eq_ignore_ascii_case(c))
                && glob(&pattern[1..], &text[1..])
        }
    }
}

fn rule_matches(rule: &IgnoreRule, path: &str, is_dir: bool) -> bool {
    if rule.dir_only && !is_dir {
        return false;
    }
    let subject = if rule.anchored {
        path
    } else {
        path.rsplit('/').next().unwrap_or(path)
    };
    glob(rule.pattern.as_bytes(), subject.as_bytes())
}

// a path is left out when the last rule that names it says so, or a folder it is in is left out
pub fn ignored_by(rules: &[IgnoreRule], path: &str, is_dir: bool) -> bool {
    if rules.is_empty() {
        return false;
    }
    let parts: Vec<&str> = path.split('/').collect();
    for end in 1..=parts.len() {
        let prefix = parts[..end].join("/");
        let dir = end < parts.len() || is_dir;
        let mut out = false;
        for rule in rules {
            if rule_matches(rule, &prefix, dir) {
                out = !rule.negate;
            }
        }
        if out {
            return true;
        }
    }
    false
}

// the vault's rules, read again only when its .morrowignore changes
fn ignore_rules() -> std::sync::Arc<Vec<IgnoreRule>> {
    type Cached = Option<(
        PathBuf,
        Option<std::time::SystemTime>,
        std::sync::Arc<Vec<IgnoreRule>>,
    )>;
    static CACHE: Mutex<Cached> = Mutex::new(None);
    let Ok((root, _)) = roots() else {
        return std::sync::Arc::new(Vec::new());
    };
    let file = root.join(IGNORE_FILE);
    let modified = fs::metadata(&file).and_then(|info| info.modified()).ok();
    let mut cache = CACHE.lock().unwrap_or_else(|poison| poison.into_inner());
    if let Some((at, when, rules)) = cache.as_ref() {
        if *at == root && *when == modified {
            return rules.clone();
        }
    }
    let rules = std::sync::Arc::new(parse_ignore(&fs::read_to_string(&file).unwrap_or_default()));
    *cache = Some((root, modified, rules.clone()));
    rules
}

pub fn ignore_text() -> String {
    roots()
        .ok()
        .and_then(|(root, _)| fs::read_to_string(root.join(IGNORE_FILE)).ok())
        .unwrap_or_default()
}

pub fn sync_ignored(relative: &str, is_dir: bool) -> bool {
    ignored_by(&ignore_rules(), relative, is_dir)
}

// the paths left out by this vault's rules or by the ones another computer sent with its list of files
pub fn sync_ignored_paths(other: &str, paths: Vec<String>) -> Vec<String> {
    let mine = ignore_rules();
    let theirs = parse_ignore(other);
    paths
        .into_iter()
        .filter(|path| {
            path != IGNORE_FILE
                && (ignored_by(&mine, path, false) || ignored_by(&theirs, path, false))
        })
        .collect()
}

// files every computer shares: pages, attachments, the trash and the shared part of morrow's bookkeeping
pub fn is_synced_path(relative: &str) -> bool {
    if relative.is_empty() || relative.contains(TEMP_MARK) || relative.contains(".morrow-move-") {
        return false;
    }
    // the vault's own list of what not to sync goes to the other computers, so they agree on it
    if relative == IGNORE_FILE {
        return true;
    }
    if sync_ignored(relative, false) {
        return false;
    }
    // what the vault keeps about itself goes to the other computers too: page order, flashcard progress,
    // the types picked for properties, tag colours, the sidebar's own sections, the calendars shown with
    // the tasks and the reminders set for their events
    if matches!(
        relative,
        ".morrow/workspace.json"
            | ".morrow/review.json"
            | ".morrow/crops.json"
            | ".morrow/property-types.json"
            | ".morrow/tag-colors.json"
            | ".morrow/sidebar-sections.json"
            | ".morrow/calendars.json"
            | ".morrow/calendar-reminders.json"
    ) || relative.starts_with(".morrow/emoji/")
    {
        return true;
    }
    !is_hidden(relative)
}

fn hash_file(absolute: &Path, size: u64, mtime: f64) -> Option<String> {
    let mut guard = HASHES.lock().ok()?;
    let cache = guard.get_or_insert_with(HashMap::new);
    if let Some((cached_size, cached_mtime, hash)) = cache.get(absolute) {
        if *cached_size == size && *cached_mtime == mtime {
            return Some(hash.clone());
        }
    }
    let data = fs::read(absolute).ok()?;
    let hash = hex(&Sha256::digest(&data));
    cache.insert(absolute.to_path_buf(), (size, mtime, hash.clone()));
    Some(hash)
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

// every synced file in the open vault with a hash of its bytes
pub fn manifest() -> Result<serde_json::Map<String, Value>> {
    let (root, _) = roots()?;
    let mut manifest = serde_json::Map::new();
    let mut count = 0usize;
    let mut stack = vec![(root.clone(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        if depth > MAX_DEPTH || count > MAX_FILES {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            count += 1;
            let absolute = entry.path();
            let relative = to_relative(&root, &absolute);
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                if (is_synced_path(&relative) && !sync_ignored(&relative, true))
                    || relative == ".morrow"
                {
                    stack.push((absolute, depth + 1));
                }
            } else if kind.is_file() && is_synced_path(&relative) {
                let Ok(info) = entry.metadata() else { continue };
                if info.len() > MAX_FILE_BYTES {
                    continue;
                }
                if let Some(hash) = hash_file(&absolute, info.len(), millis(info.modified())) {
                    manifest.insert(relative, Value::String(hash));
                }
            }
        }
    }
    Ok(manifest)
}

pub fn synced_file_base64(relative: &str) -> Option<String> {
    use base64::Engine;
    if !is_synced_path(relative) {
        return None;
    }
    read_bytes(relative).map(|bytes| base64::engine::general_purpose::STANDARD.encode(bytes))
}

// writes a file that came from another computer, only when this computer's copy is still the one the plan saw
pub fn write_synced(relative: &str, data: &str, expect: Option<String>) -> Result<Value> {
    use base64::Engine;
    if !is_synced_path(relative) {
        return Ok(failed("error", "Invalid file."));
    }
    let absolute = resolve(relative)?;
    let current = fs::read(&absolute)
        .ok()
        .map(|bytes| hex(&Sha256::digest(&bytes)));
    if current != expect {
        return Ok(json!({
            "ok": false,
            "code": "conflict",
            "message": format!("{relative} changed meanwhile."),
            "current": null,
        }));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(err)?;
    write_atomic(&absolute, &bytes)?;
    Ok(json!({ "ok": true }))
}

fn valid_id(id: &str) -> bool {
    (8..=64).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

// each vault has an id, so two computers only sync folders that are copies of the same vault
pub fn identity() -> Result<Value> {
    let (root, _) = roots()?;
    let file = own_root(&root).join(".morrow").join("vault.json");
    let name = display_name(&root);
    if let Some(id) = paths::read_json(&file).and_then(|raw| raw["id"].as_str().map(String::from)) {
        if valid_id(&id) {
            return Ok(json!({ "id": id, "name": name }));
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    let body = format!(
        "{}\n",
        serde_json::to_string_pretty(&json!({ "version": 1, "id": id })).map_err(err)?
    );
    write_atomic(&file, body.as_bytes())?;
    Ok(json!({ "id": id, "name": name }))
}

// names the open vault, an empty name or the folder's own name goes back to the folder's name
pub fn rename(name: &str) -> Result<Value> {
    let (root, _) = roots()?;
    let name: String = name.trim().chars().take(MAX_NAME).collect();
    let keep = !name.is_empty() && name != base_name(&root);
    save_setting(&root, "name", keep.then_some(name))?;
    Ok(json!({ "name": display_name(&root) }))
}

// gives the open vault an icon, none goes back to morrow's own
pub fn set_icon(icon: Option<&str>) -> Result<Value> {
    let (root, _) = roots()?;
    let icon = match icon.map(str::trim).filter(|icon| !icon.is_empty()) {
        Some(icon) => Some(clean_icon(icon).ok_or("That icon can't be used for a vault.")?),
        None => None,
    };
    save_setting(&root, "icon", icon)?;
    Ok(json!({ "icon": vault_icon(&root) }))
}

// changes one setting of the open vault in its vault.json, in place
fn save_setting(root: &Path, key: &str, value: Option<String>) -> Result<()> {
    // the id is made first, so the file the setting is kept in always has one
    identity()?;
    let file = own_root(root).join(".morrow").join("vault.json");
    let raw = paths::read_json(&file)
        .filter(Value::is_object)
        .ok_or("The vault's settings could not be read.")?;
    let next = with_setting(raw.clone(), key, value);
    // a setting given again as it was leaves the file untouched, as the user or another app last wrote it
    if next == raw {
        return Ok(());
    }
    let body = format!("{}\n", serde_json::to_string_pretty(&next).map_err(err)?);
    write_atomic(&file, body.as_bytes())
}

// prepares an empty folder to become a copy of a vault on another computer
pub fn prepare_copy(dir: &str, vault_id: &str) -> Value {
    let path = Path::new(dir);
    if !path.is_absolute() || !valid_id(vault_id) {
        return json!({ "ok": false, "error": "Invalid folder." });
    }
    let Ok(entries) = fs::read_dir(path) else {
        return json!({ "ok": false, "error": "That folder does not exist." });
    };
    if entries
        .flatten()
        .any(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
    {
        return json!({ "ok": false, "error": "Choose an empty folder for the copy." });
    }
    let body = format!("{}\n", json!({ "version": 1, "id": vault_id }));
    match paths::write_atomic_plain(&path.join(".morrow").join("vault.json"), body.as_bytes()) {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({ "ok": false, "error": error.to_string() }),
    }
}

pub fn read_sync_base(peer_id: &str) -> Value {
    let Some(root) = current().filter(|_| valid_id(peer_id)) else {
        return json!({});
    };
    paths::read_json(
        &root
            .join(".morrow")
            .join("sync")
            .join(format!("{peer_id}.json")),
    )
    .map(|raw| raw["files"].clone())
    .filter(Value::is_object)
    .unwrap_or_else(|| json!({}))
}

pub fn write_sync_base(peer_id: &str, files: Value) -> Result<()> {
    let Some(root) = current().filter(|_| valid_id(peer_id) && files.is_object()) else {
        return Ok(());
    };
    let body = json!({ "version": 1, "files": files }).to_string();
    write_atomic(
        &root
            .join(".morrow")
            .join("sync")
            .join(format!("{peer_id}.json")),
        body.as_bytes(),
    )
}

fn extension(path: &str) -> String {
    Path::new(path)
        .extension()
        .map(|ext| ext.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

// pictures, sound, video and pdfs open in the app the system uses for them. nothing that could run as a
// program is ever opened this way, whatever is in the vault
pub fn openable(path: &str) -> bool {
    matches!(
        extension(path).as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "avif"
            | "bmp"
            | "svg"
            | "ico"
            | "tif"
            | "tiff"
            | "heic"
            | "mp3"
            | "m4a"
            | "wav"
            | "ogg"
            | "oga"
            | "flac"
            | "aac"
            | "opus"
            | "mp4"
            | "m4v"
            | "webm"
            | "mov"
            | "mkv"
            | "pdf"
    )
}

// documents that open straight away, from a link in a page as well. anything else, a program above all, is only
// shown in its folder, so nothing in a vault can ever run
fn openable_document(path: &str) -> bool {
    matches!(
        extension(path).as_str(),
        "txt"
            | "md"
            | "markdown"
            | "csv"
            | "rtf"
            | "doc"
            | "docx"
            | "xls"
            | "xlsx"
            | "ppt"
            | "pptx"
            | "odt"
            | "ods"
            | "odp"
            | "epub"
            | "htm"
            | "html"
            | "json"
            | "xml"
            | "zip"
            | "7z"
            | "rar"
            | "tar"
            | "gz"
    )
}

#[derive(Debug, PartialEq)]
pub enum LinkAction {
    Open(PathBuf),
    Reveal(PathBuf),
}

// how something on the computer is opened, None when it is not there
fn action_for(target: PathBuf) -> Option<LinkAction> {
    let info = fs::metadata(&target).ok()?;
    let text = target.to_string_lossy();
    if info.is_dir() || openable(&text) || openable_document(&text) {
        Some(LinkAction::Open(target))
    } else {
        Some(LinkAction::Reveal(target))
    }
}

// how a file of the vault is opened, the way a link to it would
pub fn file_action(relative: &str) -> Option<LinkAction> {
    action_for(file_path(relative)?)
}

// a link to a file or folder on the computer: file:// addresses, paths from the home folder or a drive, and
// paths relative to the page the link is in, like ../Reading/paper.pdf
pub fn local_link(href: &str, page_path: Option<&str>) -> Option<LinkAction> {
    let value = href.trim();
    if value.is_empty() {
        return None;
    }
    let target = if value.to_ascii_lowercase().starts_with("file:") {
        url::Url::parse(value).ok()?.to_file_path().ok()?
    } else {
        let decoded = percent_encoding::percent_decode_str(value)
            .decode_utf8()
            .ok()?
            .into_owned();
        if let Some(rest) = decoded
            .strip_prefix("~/")
            .or_else(|| decoded.strip_prefix("~\\"))
        {
            paths::home_dir().join(rest)
        } else if Path::new(&decoded).is_absolute() {
            PathBuf::from(decoded)
        } else {
            let (root, _) = roots().ok()?;
            let from = match page_path.filter(|path| !path.is_empty()) {
                Some(page) => resolve_in(&root, page).ok()?.parent()?.to_path_buf(),
                None => root,
            };
            normalize(&from.join(decoded))
        }
    };
    action_for(target)
}

// the absolute path of a vault file for the file protocol, None when it is outside the vault
pub fn file_path(relative: &str) -> Option<PathBuf> {
    resolve(relative).ok()
}

// changes are gathered for a moment, then each path is looked at once
fn start_watching(
    root: &Path,
    on_changes: impl Fn(Vec<Value>) + Send + 'static,
) -> Option<notify::RecommendedWatcher> {
    use notify::{RecursiveMode, Watcher};
    let (send, receive) = mpsc::channel::<PathBuf>();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if let Ok(event) = event {
            for path in event.paths {
                let _ = send.send(path);
            }
        }
    })
    .ok()?;
    // around a file opened by itself there may be a great many others, such as in the downloads
    let mode = match single_name() {
        Some(_) => RecursiveMode::NonRecursive,
        None => RecursiveMode::Recursive,
    };
    watcher.watch(root, mode).ok()?;
    let root = root.to_path_buf();
    std::thread::spawn(move || loop {
        // the channel closes when the watcher is dropped, which ends this thread
        let Ok(first) = receive.recv() else { return };
        let mut pending: HashSet<PathBuf> = HashSet::from([first]);
        while let Ok(more) = receive.recv_timeout(Duration::from_millis(150)) {
            pending.insert(more);
        }
        let mut changes = Vec::new();
        for absolute in pending {
            let relative = to_relative(&root, &absolute);
            if relative.is_empty() || relative.contains(TEMP_MARK) || is_hidden(&relative) {
                continue;
            }
            if single_name().is_some_and(|name| name != relative) {
                continue;
            }
            describe(&root, &absolute, &relative, &mut changes, 0);
        }
        if !changes.is_empty() {
            on_changes(changes);
        }
    });
    Some(watcher)
}

fn describe(root: &Path, absolute: &Path, relative: &str, changes: &mut Vec<Value>, depth: usize) {
    let Ok(info) = fs::symlink_metadata(absolute) else {
        let page = is_page(relative);
        changes.push(json!({
            "path": relative,
            "text": null,
            "mtime": paths::now_ms(),
            "birthtime": 0,
            "dir": !page,
            "other": !page,
        }));
        return;
    };
    if info.file_type().is_symlink() {
        return;
    }
    if info.is_dir() {
        // a folder moved in from elsewhere arrives as one event, its contents are reported one by one
        if depth > 16 {
            return;
        }
        let Ok(entries) = fs::read_dir(absolute) else {
            return;
        };
        for entry in entries.flatten() {
            let child = entry.path();
            let child_relative = to_relative(root, &child);
            if entry.file_name().to_string_lossy().contains(TEMP_MARK) || is_hidden(&child_relative)
            {
                continue;
            }
            describe(root, &child, &child_relative, changes, depth + 1);
        }
    } else if info.is_file() {
        let mtime = millis(info.modified());
        let birthtime = birth(&info);
        if !is_page(relative) {
            changes.push(json!({ "path": relative, "text": "", "mtime": mtime, "birthtime": birthtime, "other": true }));
        } else if info.len() <= MAX_TEXT_BYTES {
            if let Ok(bytes) = fs::read(absolute) {
                changes.push(json!({
                    "path": relative,
                    "text": String::from_utf8_lossy(&bytes),
                    "mtime": mtime,
                    "birthtime": birthtime,
                }));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside_the_vault() {
        let root = Path::new("/notes");
        assert_eq!(
            resolve_in(root, "a/b.md").unwrap(),
            Path::new("/notes/a/b.md")
        );
        assert!(resolve_in(root, "../etc/passwd").is_err());
        assert!(resolve_in(root, "a/../../x").is_err());
        assert!(resolve_in(root, "/etc/passwd").is_err());
        assert!(resolve_in(root, "a\\b").is_err());
        assert!(resolve_in(root, "").is_err());
        assert_eq!(
            resolve_in(root, "a/../b.md").unwrap(),
            Path::new("/notes/b.md")
        );
    }

    #[test]
    fn a_file_opened_by_itself_leaves_the_rest_alone() {
        *SINGLE.lock().unwrap() = Some(Single {
            name: "Read me.md".into(),
            aside: PathBuf::from("/aside"),
        });
        let write = |path: &str| VaultOp::Write {
            path: path.into(),
            text: String::new(),
            expect: None,
        };
        let rename = |from: &str, to: &str| VaultOp::Rename {
            from: from.into(),
            to: to.into(),
            optional: false,
        };
        let allowed = [
            single_allows(&write("Read me.md")),
            single_allows(&write(".morrow/workspace.json")),
            single_allows(&rename("Read me.md", "Read this.md")),
        ];
        let refused = [
            single_allows(&write("Other.md")),
            single_allows(&rename("Read me.md", "sub/Read me.md")),
            single_allows(&rename("Other.md", "Read me.md")),
            single_allows(&VaultOp::Remove {
                path: "Other.md".into(),
                expect: None,
            }),
            single_allows(&VaultOp::Rmdir { path: "sub".into() }),
        ];
        let own = own_root(Path::new("/downloads"));
        *SINGLE.lock().unwrap() = None;
        assert_eq!(allowed, [true; 3]);
        assert_eq!(refused, [false; 5]);
        assert_eq!(own, PathBuf::from("/aside"));
        assert!(single_allows(&write("Other.md")));
        assert_eq!(own_root(Path::new("/vault")), PathBuf::from("/vault"));
    }

    #[test]
    fn knows_one_file_by_two_spellings() {
        let place = std::env::temp_dir().join(format!("morrow-spelling-{}", std::process::id()));
        fs::create_dir_all(&place).unwrap();
        // the letter é, and an e with an accent after it
        for (one, other) in [("Note.md", "note.md"), ("Caf\u{e9}.md", "Cafe\u{301}.md")] {
            fs::write(place.join(one), "mine").unwrap();
            let taken = exists(&place.join(other));
            assert_eq!(same_file(&place.join(one), &place.join(other)), taken);
            if !taken {
                fs::write(place.join(other), "another").unwrap();
                assert!(!same_file(&place.join(one), &place.join(other)));
            }
        }
        assert!(!same_file(&place.join("Note.md"), &place.join("Gone.md")));
        fs::remove_dir_all(&place).unwrap();
    }

    #[test]
    fn lists_a_folder_and_the_whole_vault_without_what_is_hidden() {
        let place = std::env::temp_dir().join(format!("morrow-list-{}", std::process::id()));
        for path in [
            "Read me.md",
            "Notes/map.png",
            "Notes/deep/plan.pdf",
            ".git/objects/ab",
            ".morrow/history/a.json",
        ] {
            let file = place.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "words").unwrap();
        }
        let listed = |relative: &str| {
            let mut paths: Vec<String> = list_in(&place, relative)
                .unwrap()
                .iter()
                .map(|file| {
                    assert_eq!(file["size"], 5);
                    assert!(file["mtime"].as_f64().unwrap() > 0.0);
                    assert!(file["birthtime"].as_f64().unwrap() > 0.0);
                    file["path"].as_str().unwrap().to_string()
                })
                .collect();
            paths.sort();
            paths
        };
        assert_eq!(
            listed(""),
            ["Notes/deep/plan.pdf", "Notes/map.png", "Read me.md"]
        );
        assert_eq!(listed("Notes"), ["Notes/deep/plan.pdf", "Notes/map.png"]);
        // morrow's own files are asked for by name
        assert_eq!(listed(".morrow/history"), [".morrow/history/a.json"]);
        fs::remove_dir_all(&place).unwrap();
    }

    #[test]
    fn makes_a_vault_with_the_name_it_is_given() {
        let place = std::env::temp_dir().join(format!("morrow-new-vault-{}", std::process::id()));
        let made = |name: &str| create(name, &place).map(PathBuf::from);
        assert_eq!(made("Work").unwrap(), place.join("Work"));
        // an empty folder of that name is as good as a new one, one with files in it is left alone
        assert_eq!(made("Work").unwrap(), place.join("Work"));
        fs::write(place.join("Work").join("a.md"), "mine").unwrap();
        assert_eq!(made("Work").unwrap_err(), "exists");
        fs::write(place.join("Notes"), "a file").unwrap();
        assert_eq!(made("Notes").unwrap_err(), "exists");
        // a name never reaches out of the folder it goes in
        assert_eq!(made("../Up/and:over ").unwrap(), place.join("Up and over"));
        assert!(made("..").is_err());
        assert!(made(" / ").is_err());
        assert!(create("Work", Path::new("somewhere")).is_err());
        fs::remove_dir_all(&place).unwrap();
    }

    #[test]
    fn leaves_out_what_morrowignore_names() {
        let rules = parse_ignore(
            "# heavy files\n*.blend\nrenders/\n/exports/*.mp4\n**/cache/**\n!keep.blend\n",
        );
        let out = |path: &str| ignored_by(&rules, path, false);
        assert!(out("scene.blend"));
        assert!(out("Projects/Car/scene.BLEND"));
        assert!(!out("Projects/keep.blend"));
        assert!(out("Projects/renders/frame1.png"));
        assert!(!out("renders.md"));
        assert!(out("exports/film.mp4"));
        assert!(!out("Projects/exports/film.mp4"));
        assert!(out("x/cache/y/z.bin"));
        assert!(!out("Notes/Idea.md"));
    }

    #[test]
    fn hidden_and_synced_paths() {
        assert!(is_hidden(".morrow/history/x.json"));
        assert!(!is_hidden(".trash/Old.md"));
        assert!(is_hidden("a/.trash/x"));
        assert!(is_synced_path(".morrow/workspace.json"));
        assert!(is_synced_path(".morrow/crops.json"));
        assert!(!is_synced_path(".morrow/recent.json"));
        assert!(is_synced_path(".morrow/tag-colors.json"));
        assert!(is_synced_path(".morrow/sidebar-sections.json"));
        assert!(is_synced_path(".morrow/calendars.json"));
        assert!(is_synced_path(".morrow/calendar-reminders.json"));
        assert!(is_synced_path(".morrow/emoji/party_cat.png"));
        assert!(is_synced_path("Notes/Page.md"));
    }

    #[test]
    fn a_vault_icon_keeps_the_rest_of_vault_json() {
        let raw = json!({ "version": 1, "id": "abcdefgh-1234", "name": "Work", "theirs": { "a": [1, 2] } });
        let given = with_setting(raw.clone(), "icon", clean_icon(" \u{1f33f} "));
        assert_eq!(icon_in(&given).as_deref(), Some("\u{1f33f}"));
        assert_eq!(given["name"], "Work");
        assert_eq!(given["theirs"], json!({ "a": [1, 2] }));
        assert_eq!(given["id"], "abcdefgh-1234");
        // the same icon again changes nothing, so the file is not written
        assert_eq!(with_setting(given.clone(), "icon", icon_in(&given)), given);
        let removed = with_setting(given, "icon", None);
        assert_eq!(removed, raw);
        assert_eq!(with_setting(removed.clone(), "icon", None), removed);
        assert_eq!(icon_in(&removed), None);
        assert_eq!(
            clean_icon("icon:folder:fill:blue").as_deref(),
            Some("icon:folder:fill:blue")
        );
        // a picture kept in one vault, an empty icon, a long one and one written by hand over lines are left out
        assert_eq!(clean_icon("emoji:party_cat"), None);
        assert_eq!(clean_icon("   "), None);
        assert_eq!(clean_icon(&"x".repeat(MAX_ICON + 1)), None);
        assert_eq!(clean_icon("a\nb"), None);
        assert_eq!(icon_in(&json!({ "icon": 3 })), None);
    }

    #[test]
    fn documents_open_and_programs_are_only_shown() {
        let place = std::env::temp_dir().join(format!("morrow-opened-{}", std::process::id()));
        fs::create_dir_all(&place).unwrap();
        let made = |name: &str| {
            let path = place.join(name);
            fs::write(&path, "").unwrap();
            path
        };
        for name in ["Plan.docx", "notes.TXT", "photo.jpg"] {
            let path = made(name);
            assert_eq!(action_for(path.clone()), Some(LinkAction::Open(path)));
        }
        for name in ["setup.exe", "run.bat", "page.lnk", "nothing"] {
            let path = made(name);
            assert_eq!(action_for(path.clone()), Some(LinkAction::Reveal(path)));
        }
        assert_eq!(action_for(place.join("gone.pdf")), None);
        fs::remove_dir_all(&place).unwrap();
    }

    #[test]
    fn ops_keep_undefined_and_null_apart() {
        let missing: VaultOp =
            serde_json::from_value(json!({ "op": "write", "path": "a.md", "text": "" })).unwrap();
        let null: VaultOp = serde_json::from_value(
            json!({ "op": "write", "path": "a.md", "text": "", "expect": null }),
        )
        .unwrap();
        assert!(matches!(missing, VaultOp::Write { expect: None, .. }));
        assert!(matches!(
            null,
            VaultOp::Write {
                expect: Some(None),
                ..
            }
        ));
    }
}
