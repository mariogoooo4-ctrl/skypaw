//! Lock screen lab (lab/lockscreen/README.md). Runs Skypaw's own lock screen code
//! (src/lock_screen.rs, included as-is) on a CI machine:
//!
//!   lockscreen_lab readback            what the system reports now
//!   lockscreen_lab apply <dir> [n]     put generated test picture n (1 or 2) on the lock screen
//!   lockscreen_lab restore <dir>       put the original picture back
//!   lockscreen_lab full <dir>          readback, apply 1, apply 2, restore, readback (exit 1 on any error)
//!   lockscreen_lab png <file> [n]      only write test picture n (touches nothing else; no guard)
//!
//! It CHANGES the lock screen (Windows) / desktop picture (macOS) of the machine it runs on, so it
//! refuses to run unless SKYPAW_LOCKSCREEN_LAB=1. Only for throwaway CI runners.
#![allow(dead_code)]

#[path = "../src/lock_screen.rs"]
mod lock_screen;

use std::path::{Path, PathBuf};

fn main() {
    // `png <file> [n]` only writes the test picture (no system call): safe anywhere.
    let a: Vec<String> = std::env::args().skip(1).collect();
    if a.first().map(String::as_str) == Some("png") {
        let n = a.get(2).and_then(|n| n.parse().ok()).unwrap_or(1);
        std::fs::write(a.get(1).expect("png <file>"), test_png(1920, 1080, n)).expect("write");
        return;
    }
    if std::env::var("SKYPAW_LOCKSCREEN_LAB").as_deref() != Ok("1") {
        eprintln!("lockscreen_lab changes this machine's lock screen. Set SKYPAW_LOCKSCREEN_LAB=1 on a CI runner to run it.");
        std::process::exit(2);
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mode = args.first().map(String::as_str).unwrap_or("full");
    let dir = args.get(1).map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("skypaw-lockscreen-lab")).join(lock_screen::DIR_NAME);
    println!("platform={} supported={} dir={}", lock_screen::PLATFORM, lock_screen::SUPPORTED, dir.display());
    let ok = match mode {
        "readback" => { println!("{}", lock_screen::read_back()); true }
        "apply" => apply(&dir, args.get(2).and_then(|n| n.parse().ok()).unwrap_or(1)),
        "restore" => restore(&dir),
        _ => {
            println!("-- before\n{}", lock_screen::read_back());
            let a = apply(&dir, 1);
            let b = apply(&dir, 2);
            let r = restore(&dir);
            println!("-- after restore\n{}", lock_screen::read_back());
            list(&dir);
            a && b && r
        }
    };
    std::process::exit(if ok { 0 } else { 1 });
}

fn apply(dir: &Path, n: u8) -> bool {
    let png = test_png(1920, 1080, n);
    let id = format!("lab-test-{n}");
    let t = std::time::Instant::now();
    let r = lock_screen::apply(dir, &id, &png);
    println!("-- apply {id} ({} bytes, fingerprint {:016x}) in {:?}: {:?}", png.len(), lock_screen::fingerprint(&png), t.elapsed(), r);
    println!("{}", lock_screen::read_back());
    list(dir);
    if let Ok(s) = std::fs::read_to_string(dir.join("state.json")) { println!("state.json: {s}"); }
    r.is_ok()
}

fn restore(dir: &Path) -> bool {
    let r = lock_screen::restore(dir);
    println!("-- restore: {r:?}");
    println!("{}", lock_screen::read_back());
    r.is_ok()
}

fn list(dir: &Path) {
    let mut names: Vec<String> = std::fs::read_dir(dir).map(|rd| rd.filter_map(|e| e.ok()).map(|e| {
        let len = e.metadata().map(|m| m.len()).unwrap_or(0);
        format!("{} ({len} bytes)", e.file_name().to_string_lossy())
    }).collect()).unwrap_or_default();
    names.sort();
    println!("files: [{}]", names.join(", "));
}

// ── A test picture: an uncompressed PNG (stored deflate blocks), no dependencies ──

fn test_png(w: u32, h: u32, variant: u8) -> Vec<u8> {
    let mut raw = Vec::with_capacity(((w * 3 + 1) * h) as usize);
    for y in 0..h {
        raw.push(0);   // filter: none
        for x in 0..w {
            let (r, g, b) = if variant == 1 {
                ((x * 255 / w) as u8, (y * 255 / h) as u8, 160)
            } else {
                (40, (x * 255 / w) as u8, (255 - y * 255 / h) as u8)
            };
            // A light grid so the picture is easy to recognise on a screenshot.
            let grid = x % 160 < 4 || y % 160 < 4;
            raw.extend_from_slice(&if grid { [255, 255, 255] } else { [r, g, b] });
        }
    }
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);   // 8-bit RGB
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    chunk(&mut png, b"IHDR", &ihdr);
    chunk(&mut png, b"IDAT", &zlib_stored(&raw));
    chunk(&mut png, b"IEND", &[]);
    png
}

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let crc = crc32(&out[start..]);
    out.extend_from_slice(&crc.to_be_bytes());
}

fn zlib_stored(data: &[u8]) -> Vec<u8> {
    let mut out = vec![0x78, 0x01];
    let blocks: Vec<&[u8]> = data.chunks(65_535).collect();
    for (i, b) in blocks.iter().enumerate() {
        out.push(u8::from(i + 1 == blocks.len()));
        let len = b.len() as u16;
        out.extend_from_slice(&len.to_le_bytes());
        out.extend_from_slice(&(!len).to_le_bytes());
        out.extend_from_slice(b);
    }
    let (mut a, mut b) = (1u32, 0u32);
    for &x in data { a = (a + x as u32) % 65_521; b = (b + a) % 65_521; }
    out.extend_from_slice(&((b << 16) | a).to_be_bytes());
    out
}

fn crc32(data: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for &x in data {
        c ^= x as u32;
        for _ in 0..8 { c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 }; }
    }
    !c
}
