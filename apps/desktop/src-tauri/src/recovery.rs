use std::{os::windows::process::CommandExt, process::Command, time::Duration};
use windows_sys::Win32::{
    Foundation::{CloseHandle, WAIT_OBJECT_0, WAIT_TIMEOUT},
    System::Threading::{
        GetExitCodeProcess, OpenProcess, WaitForSingleObject, CREATE_NO_WINDOW,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    },
};

const MAX_RESTARTS: u8 = 3;

pub fn arm() {
    let attempt = std::env::args()
        .find_map(|arg| {
            arg.strip_prefix("--recovery=")
                .and_then(|n| n.parse::<u8>().ok())
        })
        .unwrap_or(0);
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let _ = Command::new(exe)
        .arg("--host-watchdog")
        .arg(std::process::id().to_string())
        .arg(attempt.to_string())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}

pub fn run_guard() -> bool {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some("--host-watchdog") {
        return false;
    }
    let Some(pid) = args.next().and_then(|value| value.parse::<u32>().ok()) else {
        return true;
    };
    let Some(mut attempt) = args.next().and_then(|value| value.parse::<u8>().ok()) else {
        return true;
    };
    if pid == 0 || pid == std::process::id() {
        return true;
    }
    // SAFETY: the process handle stays owned by this guard until its wait is complete.
    let handle = unsafe {
        OpenProcess(
            PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
            0,
            pid,
        )
    };
    if handle.is_null() {
        return true;
    }
    let exit_code = unsafe {
        let mut wait = WaitForSingleObject(handle, 60_000);
        if wait == WAIT_TIMEOUT {
            attempt = 0;
            wait = WaitForSingleObject(handle, u32::MAX);
        }
        let mut code = 0;
        let exited = wait == WAIT_OBJECT_0 && GetExitCodeProcess(handle, &mut code) != 0;
        CloseHandle(handle);
        exited.then_some(code)
    };
    if exit_code.is_some_and(|status| status != 0) && attempt < MAX_RESTARTS {
        std::thread::sleep(Duration::from_secs(2));
        if let Ok(exe) = std::env::current_exe() {
            let _ = Command::new(exe)
                .arg("--tray")
                .arg(format!("--recovery={}", attempt + 1))
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
        }
    }
    true
}
