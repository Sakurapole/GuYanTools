//! External OLE drops submit paths for assignment. The source must retain its files.
use crate::{model::Id, worker::Event, CardWindow};
use std::{
    cell::Cell, ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf, ptr::null_mut,
    sync::mpsc::Sender,
};
use windows::Win32::{
    Foundation::{HWND, POINT, POINTL},
    System::{
        Com::{
            CoCreateInstance, IDataObject, CLSCTX_INPROC_SERVER, DVASPECT_CONTENT, FORMATETC,
            TYMED_HGLOBAL,
        },
        Ole::{
            IDropTarget, IDropTarget_Impl, RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop,
            CF_HDROP, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_NONE,
        },
        SystemServices::MODIFIERKEYS_FLAGS,
    },
    UI::Shell::{CLSID_DragDropHelper, IDropTargetHelper},
};
use windows_core::{implement, Ref, Result};
use windows_sys::Win32::UI::Shell::{DragQueryFileW, HDROP};

#[derive(Clone)]
pub(super) struct Receiver {
    pub id: Id,
    pub tx: Sender<Event>,
    pub ui: slint::Weak<CardWindow>,
}

impl Receiver {
    fn accepts(&self) -> bool {
        self.ui.upgrade().is_some_and(|ui| {
            let data = ui.get_data();
            data.kind == "desktop" && !data.click_through
        })
    }

    fn highlight(&self, active: bool) {
        if let Some(ui) = self.ui.upgrade() {
            ui.set_drop_target(active);
        }
    }

    pub unsafe fn receive(&self, handle: HDROP) {
        if !self.accepts() || handle.is_null() {
            return;
        }
        let count = DragQueryFileW(handle, u32::MAX, null_mut(), 0);
        let mut files = Vec::new();
        for index in 0..count.min(512) {
            let len = DragQueryFileW(handle, index, null_mut(), 0);
            if !(1..=32767).contains(&len) {
                continue;
            }
            let mut path = vec![0u16; len as usize + 1];
            if DragQueryFileW(handle, index, path.as_mut_ptr(), len + 1) == len {
                files.push(PathBuf::from(OsString::from_wide(&path[..len as usize])));
            }
        }
        let _ = self.tx.send(Event::DropFiles(self.id, files));
    }
}

fn format() -> FORMATETC {
    FORMATETC {
        cfFormat: CF_HDROP.0,
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
        ..Default::default()
    }
}

#[implement(IDropTarget)]
struct Target {
    receiver: Receiver,
    allowed: Cell<bool>,
    hwnd: HWND,
    image: Option<IDropTargetHelper>,
}

impl Target {
    fn effect(&self, output: *mut DROPEFFECT) -> bool {
        let Some(value) = (unsafe { output.as_mut() }) else {
            return false;
        };
        let available = if self.allowed.get() {
            *value
        } else {
            DROPEFFECT_NONE
        };
        *value = if available.0 & DROPEFFECT_LINK.0 != 0 {
            DROPEFFECT_LINK
        } else if available.0 & DROPEFFECT_COPY.0 != 0 {
            DROPEFFECT_COPY
        } else {
            DROPEFFECT_NONE
        };
        *value != DROPEFFECT_NONE
    }
}

impl IDropTarget_Impl for Target_Impl {
    fn DragEnter(
        &self,
        data: Ref<IDataObject>,
        _: MODIFIERKEYS_FLAGS,
        position: &POINTL,
        output: *mut DROPEFFECT,
    ) -> Result<()> {
        self.allowed.set(
            self.receiver.accepts()
                && data
                    .as_ref()
                    .is_some_and(|data| unsafe { data.QueryGetData(&format()).is_ok() }),
        );
        self.receiver.highlight(self.effect(output));
        if let (Some(image), Some(data), Some(effect)) =
            (&self.image, data.as_ref(), unsafe { output.as_ref() })
        {
            let point = POINT {
                x: position.x,
                y: position.y,
            };
            let _ = unsafe { image.DragEnter(self.hwnd, data, &point, *effect) };
        }
        Ok(())
    }

    fn DragOver(
        &self,
        _: MODIFIERKEYS_FLAGS,
        position: &POINTL,
        output: *mut DROPEFFECT,
    ) -> Result<()> {
        self.effect(output);
        if let (Some(image), Some(effect)) = (&self.image, unsafe { output.as_ref() }) {
            let point = POINT {
                x: position.x,
                y: position.y,
            };
            let _ = unsafe { image.DragOver(&point, *effect) };
        }
        Ok(())
    }

    fn DragLeave(&self) -> Result<()> {
        self.allowed.set(false);
        self.receiver.highlight(false);
        if let Some(image) = &self.image {
            let _ = unsafe { image.DragLeave() };
        }
        Ok(())
    }

    fn Drop(
        &self,
        data: Ref<IDataObject>,
        _: MODIFIERKEYS_FLAGS,
        position: &POINTL,
        output: *mut DROPEFFECT,
    ) -> Result<()> {
        self.receiver.highlight(false);
        let accepted = self.effect(output);
        if let (Some(image), Some(data), Some(effect)) =
            (&self.image, data.as_ref(), unsafe { output.as_ref() })
        {
            let point = POINT {
                x: position.x,
                y: position.y,
            };
            let _ = unsafe { image.Drop(data, &point, *effect) };
        }
        if accepted {
            self.allowed.set(false);
            unsafe {
                let mut medium = data.ok()?.GetData(&format())?;
                if medium.tymed == TYMED_HGLOBAL.0 as u32 {
                    self.receiver.receive(medium.u.hGlobal.0);
                }
                ReleaseStgMedium(&mut medium);
            }
        }
        Ok(())
    }
}

pub(super) fn register(hwnd: windows_sys::Win32::Foundation::HWND, receiver: Receiver) -> bool {
    let target: IDropTarget = Target {
        receiver,
        allowed: Cell::new(false),
        hwnd: HWND(hwnd),
        image: unsafe { CoCreateInstance(&CLSID_DragDropHelper, None, CLSCTX_INPROC_SERVER).ok() },
    }
    .into();
    unsafe { RegisterDragDrop(HWND(hwnd), &target).is_ok() }
}

pub(super) unsafe fn revoke(hwnd: windows_sys::Win32::Foundation::HWND) {
    let _ = RevokeDragDrop(HWND(hwnd));
}

#[test]
fn shell_drop_reads_the_real_unicode_file_list_and_never_advertises_source_deletion() {
    use slint::ComponentHandle;
    use windows::Win32::{
        System::Ole::DROPEFFECT_MOVE,
        UI::Shell::{BHID_DataObject, IShellItem, SHCreateItemFromParsingName},
    };
    use windows_core::HSTRING;
    let _ole = crate::platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let ui = CardWindow::new().unwrap();
    ui.set_data(crate::Face {
        kind: "desktop".into(),
        ..Default::default()
    });
    let (tx, rx) = std::sync::mpsc::channel();
    let receiver = Receiver {
        id: 33,
        tx,
        ui: ui.as_weak(),
    };
    let target: IDropTarget = Target {
        receiver,
        allowed: Cell::new(false),
        hwnd: HWND::default(),
        image: None,
    }
    .into();
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("桌面拖放测试.txt");
    std::fs::write(&source, "example").unwrap();
    unsafe {
        let item: IShellItem =
            SHCreateItemFromParsingName(&HSTRING::from(source.as_os_str()), None).unwrap();
        let data: IDataObject = item.BindToHandler(None, &BHID_DataObject).unwrap();
        let mut effect = DROPEFFECT_MOVE;
        let pos = POINTL::default();
        target
            .DragEnter(&data, MODIFIERKEYS_FLAGS(0), pos, &mut effect)
            .unwrap();
        assert_eq!(effect, DROPEFFECT_NONE);
        target.DragLeave().unwrap();
        assert!(!ui.get_drop_target());
        let mut effect = DROPEFFECT_LINK | DROPEFFECT_COPY | DROPEFFECT_MOVE;
        target
            .DragEnter(&data, MODIFIERKEYS_FLAGS(0), pos, &mut effect)
            .unwrap();
        assert!(ui.get_drop_target());
        assert_eq!(effect, DROPEFFECT_LINK);
        target
            .Drop(&data, MODIFIERKEYS_FLAGS(0), pos, &mut effect)
            .unwrap();
        assert_eq!(effect, DROPEFFECT_LINK);
        assert!(!ui.get_drop_target());
        let Event::DropFiles(33, files) = rx.try_recv().unwrap() else {
            panic!("expected virtual drop")
        };
        assert_eq!(files, vec![source.clone()]);
        assert_eq!(std::fs::read_to_string(source).unwrap(), "example");
    }
}
