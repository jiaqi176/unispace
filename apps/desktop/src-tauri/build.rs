use std::{fs, path::Path};

fn main() {
    tauri_build::build();

    println!("cargo:rerun-if-changed=rustrak.dsn");
    if let Ok(dsn) = fs::read_to_string(Path::new("rustrak.dsn")) {
        println!("cargo:rustc-env=UNISPACE_WINDOWS_DSN={}", dsn.trim());
    }
}
