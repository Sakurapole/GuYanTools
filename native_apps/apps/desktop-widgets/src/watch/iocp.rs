//! A single completion port for the current generation. Each directory has
//! exactly one outstanding request. Neither the buffer nor OVERLAPPED can
//! move or be freed until its completion has been dequeued.
use std::{
    os::windows::ffi::OsStrExt,
    path::Path,
    ptr::{null, null_mut},
    time::Duration,
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, GetLastError, HANDLE, INVALID_HANDLE_VALUE, WAIT_TIMEOUT},
    Storage::FileSystem::*,
    System::IO::{CancelIoEx, CreateIoCompletionPort, GetQueuedCompletionStatus, OVERLAPPED},
};

#[repr(C)]
struct Pending {
    overlapped: OVERLAPPED,
    buffer: [u32; 2048],
}

struct Directory {
    handle: HANDLE,
    recursive: bool,
    request: *mut Pending,
}

impl Directory {
    fn submit(&mut self) -> bool {
        debug_assert!(self.request.is_null());
        // The kernel owns the allocation from a successful submit until the
        // matching packet (including cancelled/failed IO) is removed.
        let pending = Box::into_raw(Box::new(Pending {
            overlapped: OVERLAPPED::default(),
            buffer: [0; 2048],
        }));
        unsafe {
            if ReadDirectoryChangesW(
                self.handle,
                std::ptr::addr_of_mut!((*pending).buffer).cast(),
                8192,
                i32::from(self.recursive),
                FILE_NOTIFY_CHANGE_FILE_NAME
                    | FILE_NOTIFY_CHANGE_DIR_NAME
                    | FILE_NOTIFY_CHANGE_ATTRIBUTES
                    | FILE_NOTIFY_CHANGE_LAST_WRITE
                    | FILE_NOTIFY_CHANGE_CREATION,
                null_mut(),
                pending.cast(),
                None,
            ) == 0
            {
                drop(Box::from_raw(pending));
                return false;
            }
        }
        self.request = pending;
        true
    }
}

impl Drop for Directory {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.handle);
        }
    }
}

pub(super) struct Port {
    handle: HANDLE,
    dirs: Vec<Directory>,
}

impl Port {
    pub fn new() -> Option<Self> {
        let handle = unsafe { CreateIoCompletionPort(INVALID_HANDLE_VALUE, null_mut(), 0, 1) };
        if handle.is_null() {
            return None;
        }
        Some(Self {
            handle,
            dirs: Vec::new(),
        })
    }

    pub fn add(&mut self, path: &Path, recursive: bool, key: usize) -> bool {
        let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
        let handle = unsafe {
            CreateFileW(
                name.as_ptr(),
                FILE_LIST_DIRECTORY,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                null(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED | FILE_FLAG_OPEN_REPARSE_POINT,
                null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            return false;
        }
        let mut dir = Directory {
            handle,
            recursive,
            request: null_mut(),
        };
        if unsafe { CreateIoCompletionPort(handle, self.handle, key, 0) }.is_null() || !dir.submit()
        {
            return false;
        }
        self.dirs.push(dir);
        true
    }

    pub fn wait(&mut self, timeout: Duration) -> Result<Option<(usize, Vec<u8>)>, ()> {
        let (mut bytes, mut key, mut request) = (0, 0, null_mut());
        let ok = unsafe {
            GetQueuedCompletionStatus(
                self.handle,
                &mut bytes,
                &mut key,
                &mut request,
                timeout.as_millis() as u32,
            )
        };
        if request.is_null() {
            return if unsafe { GetLastError() } == WAIT_TIMEOUT {
                Ok(None)
            } else {
                Err(())
            };
        }
        let dir = self
            .dirs
            .iter_mut()
            .find(|dir| dir.request.cast::<OVERLAPPED>() == request)
            .ok_or(())?;
        let completed = unsafe { Box::from_raw(std::mem::replace(&mut dir.request, null_mut())) };
        if ok == 0 || bytes == 0 || bytes > 8192 || !dir.submit() {
            return Err(());
        }
        let data = unsafe {
            std::slice::from_raw_parts(completed.buffer.as_ptr().cast::<u8>(), bytes as usize)
        };
        Ok(Some((key, data.to_vec())))
    }
}

impl Drop for Port {
    fn drop(&mut self) {
        unsafe {
            for dir in &self.dirs {
                if !dir.request.is_null() {
                    CancelIoEx(dir.handle, dir.request.cast());
                }
            }
            // CancelIoEx is asynchronous. A queued success is just as valid
            // as ERROR_OPERATION_ABORTED when tearing a generation down.
            while self.dirs.iter().any(|d| !d.request.is_null()) {
                let (mut bytes, mut key, mut request) = (0, 0, null_mut());
                GetQueuedCompletionStatus(
                    self.handle,
                    &mut bytes,
                    &mut key,
                    &mut request,
                    u32::MAX,
                );
                if request.is_null() {
                    break;
                }
                if let Some(dir) = self
                    .dirs
                    .iter_mut()
                    .find(|dir| dir.request.cast::<OVERLAPPED>() == request)
                {
                    drop(Box::from_raw(std::mem::replace(
                        &mut dir.request,
                        null_mut(),
                    )));
                }
            }
            CloseHandle(self.handle);
        }
    }
}
