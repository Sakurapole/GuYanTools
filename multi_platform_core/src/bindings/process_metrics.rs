use napi_derive::napi;
use std::mem::size_of;
use windows_sys::Win32::{
    Foundation::{CloseHandle, FILETIME},
    System::{
        ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX},
        Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    },
};

#[napi(object)]
pub struct ProcessCounters {
    pub pid: u32,
    pub creation_ms: f64,
    pub cpu_ms: f64,
    pub working_set_kib: Option<f64>,
    pub private_kib: Option<f64>,
}

fn ticks(value: FILETIME) -> u64 {
    (u64::from(value.dwHighDateTime) << 32) | u64::from(value.dwLowDateTime)
}

// Only the host supplies PIDs, from its own child handles. No enumeration or retained handles.
#[napi(js_name = "readProcessCounters")]
pub fn read_process_counters(pids: Vec<u32>) -> Vec<ProcessCounters> {
    pids.into_iter()
        .filter_map(|pid| unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return None;
            }
            let mut created = FILETIME::default();
            let mut exited = FILETIME::default();
            let mut kernel = FILETIME::default();
            let mut user = FILETIME::default();
            let timed =
                GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user) != 0;
            let mut memory = PROCESS_MEMORY_COUNTERS_EX::default();
            let size = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
            let measured = K32GetProcessMemoryInfo(handle, (&raw mut memory).cast(), size) != 0;
            CloseHandle(handle);
            if !timed || ticks(exited) != 0 {
                return None;
            }
            Some(ProcessCounters {
                pid,
                creation_ms: (ticks(created) / 10_000) as f64 - 11_644_473_600_000.,
                cpu_ms: (ticks(kernel) + ticks(user)) as f64 / 10_000.,
                working_set_kib: measured.then_some((memory.WorkingSetSize / 1024) as f64),
                private_kib: measured.then_some((memory.PrivateUsage / 1024) as f64),
            })
        })
        .collect()
}
