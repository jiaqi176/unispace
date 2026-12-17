use std::{fs, path::Path};

fn main() {
    tauri_build::build();

    let key_path = Path::new("logbrew.key");
    println!("cargo:rerun-if-changed=logbrew.key");
    if let Ok(key) = fs::read_to_string(key_path) {
        let key = key.trim();
        if !key.is_empty() {
            println!("cargo:rustc-env=UNISPACE_LOGBREW_KEY={key}");
        }
    }
}
