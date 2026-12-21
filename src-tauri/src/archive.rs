// zips read from where they are on the disk, so one of any size can be imported: its list of files is read first
// and then each file on its own, straight into the vault, with never more than a small piece in memory
use crate::{paths, vault};
use flate2::{read::DeflateDecoder, Crc};
use rayon::prelude::*;
use serde_json::{json, Value};
use std::fs::{self, File};
use std::io::{self, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

type Result<T> = std::result::Result<T, String>;

const LOCAL: u32 = 0x0403_4b50;
const CENTRAL: u32 = 0x0201_4b50;
const END: u32 = 0x0605_4b50;
const END64: u32 = 0x0606_4b50;
const END64_LOCATOR: u32 = 0x0706_4b50;
const STORED: u16 = 0;
const DEFLATED: u16 = 8;
// a zip in a zip in a zip is as deep as an export goes
const MAX_DEPTH: usize = 2;
// a page or a table is read into memory, where one this large could not be used anyway
const MAX_READ: u64 = 500 * 1024 * 1024;
const UNREADABLE: u32 = u32::MAX;
const TEMP: &str = "import-";
// what the bytes 128 to 255 of a name mean in a zip that does not say it uses utf-8
const CP437: &str = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u{a0}";

// a zip on the disk, or one kept as it is inside another
#[derive(Clone)]
struct Part {
    file: Arc<PathBuf>,
    start: u64,
    len: u64,
}

struct Entry {
    path: String,
    size: u64,
    packed: u64,
    method: u16,
    locked: bool,
    crc: u32,
    file: Arc<PathBuf>,
    // where its own header is in the file
    at: u64,
}

impl Entry {
    fn readable(&self) -> bool {
        !self.locked && (self.method == STORED || self.method == DEFLATED)
    }
}

struct Archive {
    entries: Vec<Entry>,
    // what was copied into the vault so far, taken out again when the import is stopped
    saved: Mutex<Vec<String>>,
    turn: u64,
    _temp: Unpacked,
}

// the folder zips packed inside a zip are unpacked to, gone again with the archive
struct Unpacked(PathBuf);

impl Drop for Unpacked {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

static OPEN: Mutex<Option<Arc<Archive>>> = Mutex::new(None);
// goes up when a zip is opened or let go of, which stops what is still being read from the one before
static TURN: AtomicU64 = AtomicU64::new(0);

fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn u16_at(bytes: &[u8], at: usize) -> u16 {
    bytes
        .get(at..at + 2)
        .map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
}

fn u32_at(bytes: &[u8], at: usize) -> u32 {
    bytes
        .get(at..at + 4)
        .map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

fn u64_at(bytes: &[u8], at: usize) -> u64 {
    u64::from(u32_at(bytes, at)) | u64::from(u32_at(bytes, at + 4)) << 32
}

fn read_at(file: &mut File, at: u64, len: usize) -> io::Result<Vec<u8>> {
    let mut bytes = vec![0; len];
    file.seek(SeekFrom::Start(at))?;
    file.read_exact(&mut bytes)?;
    Ok(bytes)
}

// the fields that follow a name, each with an id and a length
fn extra_field(extra: &[u8], wanted: u16) -> Option<&[u8]> {
    let mut at = 0;
    while at + 4 <= extra.len() {
        let len = usize::from(u16_at(extra, at + 2));
        let field = extra.get(at + 4..at + 4 + len)?;
        if u16_at(extra, at) == wanted {
            return Some(field);
        }
        at += 4 + len;
    }
    None
}

fn name_of(raw: &[u8], extra: &[u8]) -> String {
    // a name written again as utf-8 beside the old one, for tools that know to look
    if let Some(name) = extra_field(extra, 0x7075)
        .filter(|field| field.len() > 5)
        .and_then(|field| std::str::from_utf8(&field[5..]).ok())
    {
        return name.to_string();
    }
    // macs write utf-8 without saying so, and nothing else reads as utf-8 by chance
    std::str::from_utf8(raw).map_or_else(
        |_| {
            raw.iter()
                .map(|&byte| match byte {
                    0..=127 => char::from(byte),
                    _ => CP437.chars().nth(usize::from(byte) - 128).unwrap_or('_'),
                })
                .collect()
        },
        String::from,
    )
}

// every file of a zip, from the list at its end
fn list(part: &Part) -> io::Result<Vec<Entry>> {
    let broken = || io::Error::new(io::ErrorKind::InvalidData, "This is not a zip file.");
    let mut file = File::open(&*part.file)?;
    // the end has a comment of up to 64 kb after it
    let tail_len = part.len.min(22 + 65_535);
    let tail_at = part.len - tail_len;
    let tail = read_at(&mut file, part.start + tail_at, tail_len as usize)?;
    let end = (0..(tail.len() + 1).saturating_sub(22))
        .rev()
        .find(|&at| {
            u32_at(&tail, at) == END && at + 22 + usize::from(u16_at(&tail, at + 20)) <= tail.len()
        })
        .ok_or_else(broken)?;
    let mut count = u64::from(u16_at(&tail, end + 10));
    let mut size = u64::from(u32_at(&tail, end + 12));
    let mut offset = u64::from(u32_at(&tail, end + 16));
    let mut list_end = tail_at + end as u64;
    // a zip over 4 gb, or of over 65,535 files, has a second end with room for the larger numbers
    if list_end >= 20 {
        let locator = read_at(&mut file, part.start + list_end - 20, 20)?;
        if u32_at(&locator, 0) == END64_LOCATOR {
            let at = u64_at(&locator, 8);
            // it says where it is counted from the start, which something put in front of the zip moves
            let near = list_end.checked_sub(20 + 56).ok_or_else(broken)?;
            let record = [at, near]
                .into_iter()
                .filter(|&at| at + 56 <= part.len)
                .filter_map(|at| {
                    let bytes = read_at(&mut file, part.start + at, 56).ok()?;
                    (u32_at(&bytes, 0) == END64).then_some((at, bytes))
                })
                .next();
            let (at, record) = record.ok_or_else(broken)?;
            count = u64_at(&record, 32);
            size = u64_at(&record, 40);
            offset = u64_at(&record, 48);
            list_end = at;
        }
    }
    let list_at = list_end.checked_sub(size).ok_or_else(broken)?;
    // anything in front of the zip, such as a program that unpacks it, moves everything along
    let moved = list_at.checked_sub(offset).ok_or_else(broken)?;
    let bytes = read_at(&mut file, part.start + list_at, size as usize)?;
    let mut entries = Vec::with_capacity(count.min(1_000_000) as usize);
    let mut at = 0;
    while at + 46 <= bytes.len() && u32_at(&bytes, at) == CENTRAL {
        let (name_len, extra_len, comment_len) = (
            usize::from(u16_at(&bytes, at + 28)),
            usize::from(u16_at(&bytes, at + 30)),
            usize::from(u16_at(&bytes, at + 32)),
        );
        let name_at = at + 46;
        let name = bytes.get(name_at..name_at + name_len).ok_or_else(broken)?;
        let extra = bytes
            .get(name_at + name_len..name_at + name_len + extra_len)
            .ok_or_else(broken)?;
        let mut entry = Entry {
            path: name_of(name, extra),
            size: u64::from(u32_at(&bytes, at + 24)),
            packed: u64::from(u32_at(&bytes, at + 20)),
            method: u16_at(&bytes, at + 10),
            locked: u16_at(&bytes, at + 8) & 1 == 1,
            crc: u32_at(&bytes, at + 16),
            file: part.file.clone(),
            at: u64::from(u32_at(&bytes, at + 42)),
        };
        if let Some(large) = extra_field(extra, 1) {
            // only the numbers that did not fit are there, in this order
            let mut next = 0;
            for number in [&mut entry.size, &mut entry.packed, &mut entry.at] {
                if *number == u64::from(u32::MAX) && next + 8 <= large.len() {
                    *number = u64_at(large, next);
                    next += 8;
                }
            }
        }
        entry.at = entry
            .at
            .checked_add(part.start + moved)
            .ok_or_else(broken)?;
        if !entry.path.ends_with(['/', '\\']) {
            entries.push(entry);
        }
        at = name_at + name_len + extra_len + comment_len;
    }
    // a list cut short is a broken zip, not one with fewer files
    if (entries.is_empty() && count > 0 && at == 0) || at != bytes.len() {
        return Err(broken());
    }
    Ok(entries)
}

// where the bytes of a file start, after its own header
fn data_at(entry: &Entry, file: &mut File) -> io::Result<u64> {
    let head = read_at(file, entry.at, 30)?;
    if u32_at(&head, 0) != LOCAL {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(entry.at + 30 + u64::from(u16_at(&head, 26)) + u64::from(u16_at(&head, 28)))
}

// copies a file of the zip, false when it can't be read or is not what the zip says it should be. a problem with
// where it is written to is an error
fn copy(entry: &Entry, to: &mut impl Write, turn: u64, progress: impl Fn(u64)) -> Result<bool> {
    if !entry.readable() {
        return Ok(false);
    }
    let packed = File::open(&*entry.file).and_then(|mut file| {
        let at = data_at(entry, &mut file)?;
        file.seek(SeekFrom::Start(at))?;
        Ok(BufReader::with_capacity(1 << 18, file).take(entry.packed))
    });
    let Ok(packed) = packed else {
        return Ok(false);
    };
    let mut plain: Box<dyn Read> = match entry.method {
        DEFLATED => Box::new(DeflateDecoder::new(packed)),
        _ => Box::new(packed),
    };
    let mut crc = Crc::new();
    let mut done = 0u64;
    let mut buffer = vec![0; 1 << 18];
    loop {
        if TURN.load(Ordering::Relaxed) != turn {
            return Err("The import was stopped.".into());
        }
        let read = match plain.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => read,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => return Ok(false),
        };
        done += read as u64;
        if done > entry.size {
            return Ok(false);
        }
        crc.update(&buffer[..read]);
        to.write_all(&buffer[..read]).map_err(err)?;
        progress(done);
    }
    Ok(done == entry.size && crc.sum() == entry.crc)
}

fn has_ending(path: &str, endings: &[&str]) -> bool {
    path.rsplit_once('.')
        .is_some_and(|(_, ending)| endings.contains(&ending.to_ascii_lowercase().as_str()))
}

// the files of a zip and, when there is no page in it, those of the zips it holds: notion puts the parts of a large
// export in one more zip. a zip beside pages is a file of one of them
fn gather(part: &Part, depth: usize, temp: &Path, turn: u64, out: &mut Vec<Entry>) -> Result<()> {
    let entries = list(part).map_err(err)?;
    let pages = entries
        .iter()
        .any(|entry| has_ending(&entry.path, &["md", "markdown", "csv", "html", "htm"]));
    for entry in entries {
        if pages || depth == MAX_DEPTH || !has_ending(&entry.path, &["zip"]) {
            out.push(entry);
            continue;
        }
        let inner = if entry.method == STORED && !entry.locked {
            File::open(&*entry.file)
                .and_then(|mut file| data_at(&entry, &mut file))
                .ok()
                .map(|start| Part {
                    file: entry.file.clone(),
                    start,
                    len: entry.size,
                })
        } else {
            fs::create_dir_all(temp).map_err(err)?;
            let path = temp.join(format!("{}.zip", out.len()));
            let mut file = File::create(&path).map_err(err)?;
            copy(&entry, &mut file, turn, |_| ())?.then(|| Part {
                file: Arc::new(path),
                start: 0,
                len: entry.size,
            })
        };
        // one that is no zip after all, or is broken, stays a file
        let before = out.len();
        match inner.map(|part| gather(&part, depth + 1, temp, turn, out)) {
            Some(Ok(())) => {}
            _ => {
                out.truncate(before);
                out.push(entry);
            }
        }
    }
    Ok(())
}

fn open_in(files: &[PathBuf], temp: PathBuf, turn: u64) -> Result<Archive> {
    let temp = Unpacked(temp);
    let mut entries = Vec::new();
    for path in files {
        let file = Arc::new(path.clone());
        fs::metadata(path)
            .map_err(err)
            .and_then(|info| {
                let len = info.len();
                let part = Part {
                    file,
                    start: 0,
                    len,
                };
                gather(&part, 0, &temp.0, turn, &mut entries)
            })
            .map_err(|error| {
                let name = path.file_name().unwrap_or_default().to_string_lossy();
                format!("{name}: {error}")
            })?;
    }
    Ok(Archive {
        entries,
        saved: Mutex::default(),
        turn,
        _temp: temp,
    })
}

// opens zips as if they were one, since pages link from one part of an export to the next. gives the name and size of
// every file in them, and whether it can be read
pub fn open(files: &[PathBuf]) -> Result<Vec<Value>> {
    let turn = close(true);
    let folder = paths::data_dir();
    // what an import that never ended, as when the computer went off, left behind
    for old in fs::read_dir(&folder).into_iter().flatten().flatten() {
        if old.file_name().to_string_lossy().starts_with(TEMP) {
            let _ = fs::remove_dir_all(old.path());
        }
    }
    let archive = open_in(files, folder.join(format!("{TEMP}{turn}")), turn)?;
    let list = archive
        .entries
        .iter()
        .map(
            |entry| json!({ "path": entry.path, "size": entry.size, "readable": entry.readable() }),
        )
        .collect();
    if let Ok(mut open) = OPEN.lock() {
        *open = Some(Arc::new(archive));
    }
    Ok(list)
}

fn current() -> Result<Arc<Archive>> {
    OPEN.lock()
        .ok()
        .and_then(|open| open.clone())
        .ok_or_else(|| "No zip is open.".into())
}

// lets go of the zip, and stops a file that is still being copied out of it. an import that did not go through
// takes the files it made with it, and no others
pub fn close(keep: bool) -> u64 {
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    let archive = OPEN.lock().ok().and_then(|mut open| open.take());
    if let Some(archive) = archive.filter(|_| !keep) {
        for path in archive.saved.lock().iter().flat_map(|saved| saved.iter()) {
            let _ = vault::discard(path);
        }
    }
    turn
}

// several files of the zip at once, each after its length
pub fn read(indexes: &[usize]) -> Result<Vec<u8>> {
    let archive = current()?;
    let files: Vec<Option<Vec<u8>>> = indexes
        .par_iter()
        .map(|&index| {
            let entry = archive
                .entries
                .get(index)
                .filter(|entry| entry.size <= MAX_READ)?;
            let mut bytes = Vec::with_capacity(entry.size.min(1 << 20) as usize);
            copy(entry, &mut bytes, archive.turn, |_| ())
                .ok()?
                .then_some(bytes)
        })
        .collect();
    let mut out =
        Vec::with_capacity(files.iter().flatten().map(Vec::len).sum::<usize>() + 4 * files.len());
    for file in files {
        let len = file.as_ref().map_or(UNREADABLE, |bytes| bytes.len() as u32);
        out.extend_from_slice(&len.to_le_bytes());
        out.extend(file.unwrap_or_default());
    }
    Ok(out)
}

// writes a file of the zip into the vault as a new file, false when it could not be read
pub fn save(index: usize, to: &str, progress: impl Fn(u64)) -> Result<bool> {
    let archive = current()?;
    let entry = archive.entries.get(index).ok_or("No such file.")?;
    if !vault::create_with(to, |file| copy(entry, file, archive.turn, progress))? {
        return Ok(false);
    }
    let mut saved = archive.saved.lock().map_err(err)?;
    if TURN.load(Ordering::SeqCst) != archive.turn {
        let _ = vault::discard(to);
        return Err("The import was stopped.".into());
    }
    saved.push(to.to_string());
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::DeflateEncoder, Compression};

    struct Made {
        name: Vec<u8>,
        data: Vec<u8>,
        method: u16,
        flags: u16,
        extra: Vec<u8>,
    }

    fn file(name: &str, data: &[u8], method: u16) -> Made {
        Made {
            name: name.as_bytes().to_vec(),
            data: data.to_vec(),
            method,
            flags: 0,
            extra: Vec::new(),
        }
    }

    // a zip written by hand, with the large numbers of a zip over 4 gb when asked for
    fn zip(files: &[Made], large: bool) -> Vec<u8> {
        let (mut out, mut list) = (Vec::new(), Vec::new());
        for made in files {
            let mut crc = Crc::new();
            crc.update(&made.data);
            let packed = if made.method == DEFLATED {
                let mut to = DeflateEncoder::new(Vec::new(), Compression::fast());
                to.write_all(&made.data).unwrap();
                to.finish().unwrap()
            } else {
                made.data.clone()
            };
            let at = out.len() as u64;
            let sizes = [made.data.len() as u64, packed.len() as u64, at];
            let mut extra = made.extra.clone();
            if large {
                extra.extend([1, 0, 24, 0]);
                extra.extend(sizes.iter().flat_map(|size| size.to_le_bytes()));
            }
            let short = |size: u64| if large { u32::MAX } else { size as u32 }.to_le_bytes();
            let mut middle = Vec::new();
            middle.extend(20u16.to_le_bytes());
            middle.extend(made.flags.to_le_bytes());
            middle.extend(made.method.to_le_bytes());
            middle.extend([0; 4]);
            middle.extend(crc.sum().to_le_bytes());
            middle.extend(short(sizes[1]));
            middle.extend(short(sizes[0]));
            middle.extend((made.name.len() as u16).to_le_bytes());
            out.extend(LOCAL.to_le_bytes());
            out.extend(&middle);
            out.extend([0; 2]);
            out.extend(&made.name);
            out.extend(&packed);
            list.extend(CENTRAL.to_le_bytes());
            list.extend([20, 0]);
            list.extend(&middle);
            list.extend((extra.len() as u16).to_le_bytes());
            list.extend([0; 10]);
            list.extend(short(at));
            list.extend(&made.name);
            list.extend(&extra);
        }
        let (list_at, list_len, count) = (out.len() as u64, list.len() as u64, files.len() as u64);
        out.extend(&list);
        if large {
            let end = out.len() as u64;
            out.extend(END64.to_le_bytes());
            out.extend(44u64.to_le_bytes());
            out.extend([45, 0, 45, 0]);
            out.extend([0; 8]);
            for number in [count, count, list_len, list_at] {
                out.extend(number.to_le_bytes());
            }
            out.extend(END64_LOCATOR.to_le_bytes());
            out.extend([0; 4]);
            out.extend(end.to_le_bytes());
            out.extend(1u32.to_le_bytes());
        }
        let (count, len, at) = if large {
            (u16::MAX, u32::MAX, u32::MAX)
        } else {
            (count as u16, list_len as u32, list_at as u32)
        };
        out.extend(END.to_le_bytes());
        out.extend([0; 4]);
        out.extend(count.to_le_bytes());
        out.extend(count.to_le_bytes());
        out.extend(len.to_le_bytes());
        out.extend(at.to_le_bytes());
        out.extend(7u16.to_le_bytes());
        out.extend(b"comment");
        out
    }

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("morrow-zip-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&dir).unwrap();
            Folder(dir)
        }
        fn open(&self, bytes: &[u8]) -> Result<Archive> {
            let path = self.0.join("made.zip");
            fs::write(&path, bytes).unwrap();
            open_in(&[path], self.0.join("temp"), TURN.load(Ordering::SeqCst))
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn contents(archive: &Archive, index: usize) -> Option<Vec<u8>> {
        let mut out = Vec::new();
        copy(&archive.entries[index], &mut out, archive.turn, |_| ())
            .unwrap()
            .then_some(out)
    }

    fn names(archive: &Archive) -> Vec<&str> {
        archive
            .entries
            .iter()
            .map(|entry| entry.path.as_str())
            .collect()
    }

    #[test]
    fn reads_the_files_of_a_zip_of_any_size() {
        let folder = Folder::new();
        let long: Vec<u8> = (0..700_000u32).flat_map(|n| n.to_le_bytes()).collect();
        for large in [false, true] {
            let mut bytes = zip(
                &[
                    file("Trip/Plan.md", b"# Plan", DEFLATED),
                    file("Trip/", b"", STORED),
                    file("Trip/map.bin", &long, DEFLATED),
                    file("Trip/kept.txt", b"as it is", STORED),
                ],
                large,
            );
            for moved in [false, true] {
                if moved {
                    bytes.splice(0..0, *b"a program that unpacks it");
                }
                let archive = folder.open(&bytes).unwrap();
                assert_eq!(
                    names(&archive),
                    ["Trip/Plan.md", "Trip/map.bin", "Trip/kept.txt"]
                );
                assert_eq!(archive.entries[1].size, long.len() as u64);
                assert_eq!(contents(&archive, 0).unwrap(), b"# Plan");
                assert_eq!(contents(&archive, 1).unwrap(), long);
                assert_eq!(contents(&archive, 2).unwrap(), b"as it is");
            }
        }
    }

    #[test]
    fn opens_the_zips_of_an_export_in_parts_but_not_one_beside_pages() {
        let folder = Folder::new();
        let part = |name: &str| zip(&[file(name, b"text", DEFLATED)], false);
        for method in [STORED, DEFLATED] {
            let archive = folder
                .open(&zip(
                    &[
                        file("Part-1.zip", &part("One.md"), method),
                        file("Part-2.zip", &part("Two.md"), method),
                        file("Broken.zip", b"not a zip", method),
                    ],
                    false,
                ))
                .unwrap();
            assert_eq!(names(&archive), ["One.md", "Two.md", "Broken.zip"]);
            assert_eq!(contents(&archive, 1).unwrap(), b"text");
            assert_eq!(folder.0.join("temp").exists(), method == DEFLATED);
            drop(archive);
            assert!(!folder.0.join("temp").exists());
        }
        let beside = zip(
            &[
                file("Page.md", b"[files](Files.zip)", STORED),
                file("Files.zip", &part("One.md"), STORED),
            ],
            false,
        );
        assert_eq!(
            names(&folder.open(&beside).unwrap()),
            ["Page.md", "Files.zip"]
        );
    }

    #[test]
    fn names_are_read_in_the_letters_they_were_written_in() {
        let folder = Folder::new();
        let old = Made {
            name: b"Caf\x82.md".to_vec(),
            ..file("", b"", STORED)
        };
        let mut again = vec![0x75, 0x70, 13, 0, 1, 0, 0, 0, 0];
        again.extend("Кофе".as_bytes());
        let both = Made {
            name: b"????".to_vec(),
            extra: again,
            ..file("", b"", STORED)
        };
        let archive = folder
            .open(&zip(&[old, file("Café.md", b"", STORED), both], false))
            .unwrap();
        assert_eq!(names(&archive), ["Café.md", "Café.md", "Кофе"]);
    }

    #[test]
    fn a_damaged_or_locked_file_is_left_out_and_a_cut_zip_refused() {
        let folder = Folder::new();
        let locked = Made {
            flags: 1,
            ..file("Locked.md", b"secret", STORED)
        };
        let other = file("Other.md", b"packed some other way", 12);
        let mut bytes = zip(&[file("Page.md", b"words", STORED), locked, other], false);
        let at = bytes.windows(5).position(|part| part == b"words").unwrap();
        bytes[at] = b'W';
        let archive = folder.open(&bytes).unwrap();
        for index in 0..3 {
            assert_eq!(contents(&archive, index), None);
        }
        assert!(folder.open(&bytes[..bytes.len() - 40]).is_err());
        assert!(folder.open(b"").is_err());
        assert!(folder.open(&[0; 100]).is_err());
    }
}
