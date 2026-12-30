use super::*;

impl Controller {
    pub(super) fn needs_scan(&self) -> bool {
        self.layout.cards.iter().any(|card| {
            card.kind == Kind::Desktop || (card.kind == Kind::Folder && card.folder.is_some())
        })
    }

    pub(super) fn refresh(&mut self) -> Result<(), PlatformError> {
        if self.preview {
            return Ok(());
        }
        self.images.reload_icons();
        #[cfg(windows)]
        {
            self.shell.next_layout = None;
        }
        self.rebuild()?;
        self.scan();
        Ok(())
    }

    pub(super) fn scan(&mut self) {
        self.next_scan = Instant::now() + Duration::from_secs(3);
        if self.preview {
            return;
        }
        self.scan_generation = self.scan_generation.wrapping_add(1);
        if self.hidden || !self.needs_scan() {
            self.scan_again = false;
            self.pending_drops.clear();
            let _ = self.io.scans.send(crate::watch::Command::Pause);
            if !self.needs_scan() {
                self.snapshot = Snapshot::default();
            }
            return;
        }
        if self.scanning {
            self.scan_again = true;
            return;
        }
        let folders = self
            .layout
            .cards
            .iter()
            .filter(|c| c.kind == Kind::Folder && c.folder.is_some())
            .filter_map(|c| {
                let base = c.folder.as_ref()?;
                let path = self
                    .widgets
                    .get(&c.id)
                    .and_then(|w| w.nav.folder.as_ref())
                    .unwrap_or(base);
                Some((c.id, base.clone(), path.clone()))
            })
            .collect();
        let request = Scan {
            watch: self.layout.options.watch,
            generation: self.scan_generation,
            root: if self.layout.fallback() == 0 {
                None
            } else {
                self.desktop.clone()
            },
            shared_root: if self.layout.fallback() == 0 {
                None
            } else {
                self.shared_desktop.clone()
            },
            folders,
        };
        self.scanning = self
            .io
            .scans
            .send(crate::watch::Command::Scan(request))
            .is_ok();
    }

    pub(super) fn assign_path(
        &mut self,
        picker: Picker,
        path: PathBuf,
    ) -> Result<(), PlatformError> {
        match picker {
            Picker::Folder(id) => {
                let mut next = self.layout.clone();
                let id = match id {
                    Some(id) => id,
                    None => match next.add(Kind::Folder) {
                        Ok(id) => id,
                        Err(e) => {
                            self.notice(e, true);
                            return Ok(());
                        }
                    },
                };
                if let Some(c) = next.card_mut(id).filter(|c| c.kind == Kind::Folder) {
                    if c.folder.is_none() {
                        if let Some(name) = path
                            .file_name()
                            .and_then(|s| s.to_str())
                            .filter(|s| label(s, 32))
                        {
                            c.title = name.into();
                        }
                    }
                    c.folder = Some(path);
                } else {
                    return Ok(());
                }
                if let Err(message) = next.validate() {
                    self.notice(message, true);
                    return Ok(());
                }
                self.layout = next;
                self.set_showing(true, false);
                self.selected = id;
                self.snapshot.folders.remove(&id);
                if let Some(w) = self.widgets.get_mut(&id) {
                    w.nav = Navigation::default();
                }
                self.arrange(false);
                self.invalidate_move();
                self.rebuild()?;
                self.form();
                self.scan();
            }
            Picker::Picture(id) => {
                if let Some(id) = id {
                    let look = self.layout.look.clone();
                    if let Some(c) = self.layout.card_mut(id) {
                        c.look.get_or_insert(look).picture = Some(path);
                    }
                } else {
                    self.layout.look.picture = Some(path);
                }
                self.images.retain_backgrounds(&self.layout);
                self.sync_faces();
            }
        }
        self.save_later();
        Ok(())
    }

    pub(super) fn invalidate_move(&mut self) {
        self.moves.invalidated = true;
        if self.moves.preview.take().is_some() {
            self.moves.included.clear();
            self.sync_moves();
            self.notice("分组已变化，请重新预览移动清单", false);
        }
    }

    pub(super) fn sync_moves(&self) {
        self.bridge.changed();
        let d = self.panel.global::<Desk>();
        let mut rows = Vec::new();
        let mut issues = self.moves.issues.clone();
        let (step, batch) = if let Some(log) = &self.moves.journal {
            ("undo", Some(log))
        } else if let Some(preview) = &self.moves.preview {
            issues.extend_from_slice(&preview.skipped);
            ("preview", Some(&preview.batch))
        } else {
            ("idle", None)
        };
        if let Some(batch) = batch {
            for (i, e) in batch.entries.iter().enumerate() {
                rows.push(TransferRow {
                    name: e.name.as_str().into(),
                    destination: e.relative().display().to_string().into(),
                    included: self.moves.included.get(i).copied().unwrap_or(false),
                    directory: e.directory(),
                    skipped: false,
                });
            }
        }
        let report = if step == "preview" {
            format!(
                "可移动 {} 项，跳过 {} 项。确认前不会创建文件夹。",
                rows.len(),
                issues.len()
            )
        } else if step == "undo" {
            format!("保留了 {} 项撤销记录。", rows.len())
        } else {
            String::new()
        };
        rows.extend(issues.into_iter().map(|s| TransferRow {
            name: s.into(),
            destination: "已跳过，原有文件保持不变".into(),
            skipped: true,
            ..Default::default()
        }));
        d.set_report(report.into());
        d.set_step(step.into());
        d.set_checked_count(self.moves.included.iter().filter(|v| **v).count() as i32);
        d.set_transfers(view::model(rows));
    }

    pub(super) fn file_action(&mut self, key: &str, i: usize) {
        if self.preview || self.moves.busy || self.read_only {
            return;
        }
        match key {
            "preview" if self.moves.journal.is_none() => {
                self.moves.invalidated = false;
                self.moves.busy = true;
                self.request(Job::Preview(Box::new(self.layout.clone())));
                return;
            }
            "include" => {
                if let Some(v) = self.moves.included.get_mut(i) {
                    *v = !*v;
                }
            }
            "check-all" => {
                let include = !self.moves.included.iter().any(|v| *v);
                self.moves.included.fill(include);
            }
            "cancel-transfer" => {
                self.moves.preview = None;
                self.moves.included.clear();
                self.notice("已取消预览，未移动任何文件", false);
            }
            "move" if self.moves.journal.is_none() && !self.moves.invalidated => {
                let Some(preview) = self.moves.preview.as_ref() else {
                    return;
                };
                let mut batch = preview.batch.clone();
                batch.entries = batch
                    .entries
                    .into_iter()
                    .zip(&self.moves.included)
                    .filter_map(|(entry, included)| included.then_some(entry))
                    .collect();
                if batch.entries.is_empty() {
                    return;
                }
                if let Err(reason) = crate::transfer::check_references(&batch, &self.layout, false)
                {
                    self.notice(&reason, true);
                    return;
                }
                self.moves.busy = true;
                self.request(Job::Move(batch, false));
            }
            "undo" => {
                if let Some(batch) = self.moves.journal.clone() {
                    if let Err(reason) =
                        crate::transfer::check_references(&batch, &self.layout, true)
                    {
                        self.notice(&reason, true);
                        return;
                    }
                    self.moves.busy = true;
                    self.request(Job::Move(batch, true));
                }
            }
            "finish" if self.moves.journal.is_some() => {
                self.moves.busy = true;
                self.request(Job::Finish);
            }
            _ => return,
        }
        self.sync_moves();
    }
}
