use super::*;
use serde_json::{json, Value};
use std::{fs, io::Read, path::Path};

type Result<T> = std::result::Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn selected(value: Value) -> Result<Option<PathBuf>> {
    if value.is_null() {
        return Ok(None);
    }
    value["path"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .map(Some)
        .ok_or_else(|| "宿主未返回有效路径".into())
}
fn name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}
fn read(path: PathBuf) -> Result<Document> {
    // Keep the flat text buffer bounded, even if the file grows while reading.
    const MAX: u64 = 8 * 1024 * 1024;
    let mut bytes = vec![];
    fs::File::open(&path)
        .map_err(err)?
        .take(MAX + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() > MAX as usize {
        return Err("文件超过 8 MiB，无法打开".into());
    }
    let text = String::from_utf8(bytes).map_err(|_| "请打开 UTF-8 文本文件")?;
    if text.contains('\0') {
        return Err("不支持二进制文件".into());
    }
    Ok(Document::new(name(&path), Some(path), text))
}
fn host(sdk: &GuyanApp, channel: &str, payload: Value) -> Result<Value> {
    // Leave room for the SDK envelope. Escaped JSON can be larger than the UTF-8 text.
    if serde_json::to_vec(&payload).map_err(err)?.len() > 1024 * 1024 - 1024 {
        return Err("内容超过宿主 1 MiB 消息限制".into());
    }
    sdk.request(channel, payload).map_err(err)
}

impl Editor {
    fn begin(&mut self, label: &str) {
        self.busy = true;
        self.failed = false;
        self.closing = None;
        self.message = label.into();
    }
    fn finish<T>(&mut self, result: Result<Option<T>>, apply: impl FnOnce(&mut Self, T)) {
        self.busy = false;
        match result {
            Ok(Some(value)) => {
                self.message.clear();
                apply(self, value);
            }
            Ok(None) => self.message = "已取消".into(),
            Err(e) => {
                self.failed = true;
                self.message = e;
            }
        }
    }
    pub fn open(&mut self, path: Option<PathBuf>, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.begin("正在打开…");
        let prompt = (self.preview && path.is_none()).then(|| {
            cx.prompt_for_paths(PathPromptOptions {
                files: true,
                directories: false,
                multiple: false,
                prompt: Some("打开".into()),
            })
        });
        let sdk = self.sdk.clone();
        let executor = cx.background_executor().clone();
        cx.spawn(async move |weak, cx| {
            let result = async {
                let selected_path = if let Some(rx) = prompt {
                    rx.await
                        .map_err(err)?
                        .map_err(err)?
                        .and_then(|v| v.into_iter().next())
                } else if path.is_some() {
                    path
                } else {
                    executor
                        .spawn(async move {
                            selected(host(&sdk, "files.open", json!({"kind":"text"}))?)
                        })
                        .await?
                };
                executor
                    .spawn(async move { selected_path.map(read).transpose() })
                    .await
            }
            .await;
            let _ = weak.update(cx, |this, cx| {
                this.finish(result, |this, doc| {
                    let idx = if let Some(i) = this.docs.iter().position(|d| d.path == doc.path) {
                        i
                    } else if this.doc().path.is_none() && !this.doc().dirty() {
                        *this.doc_mut() = doc;
                        this.active
                    } else {
                        this.docs.push(doc);
                        this.docs.len() - 1
                    };
                    this.select(idx);
                });
                cx.notify();
            });
        })
        .detach();
    }
    pub fn save(&mut self, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.begin("正在保存…");
        let d = self.doc();
        let snapshot = d.text.clone();
        let filename = d.name.clone();
        let sdk = self.sdk.clone();
        let prompt = self.preview.then(|| {
            cx.prompt_for_new_path(
                d.path
                    .as_deref()
                    .and_then(Path::parent)
                    .unwrap_or(Path::new("")),
                Some(&filename),
            )
        });
        let executor = cx.background_executor().clone();
        cx.spawn(async move |weak, cx| {
            let result = async {
                if let Some(rx) = prompt {
                    let Some(path) = rx.await.map_err(err)?.map_err(err)? else {
                        return Ok(None);
                    };
                    executor
                        .spawn(async move {
                            fs::write(&path, &snapshot).map_err(err)?;
                            Ok(Some((path, snapshot)))
                        })
                        .await
                } else {
                    executor
                        .spawn(async move {
                            let path = selected(host(
                                &sdk,
                                "files.save",
                                json!({"name":filename,"text":snapshot}),
                            )?)?;
                            Ok(path.map(|p| (p, snapshot)))
                        })
                        .await
                }
            }
            .await;
            let _ = weak.update(cx, |this, cx| {
                this.finish(result, |this, (path, snapshot)| {
                    this.doc_mut().saved_as(name(&path), path, snapshot);
                    this.message = if this.doc().dirty() {
                        "已保存，仍有新更改"
                    } else {
                        "已保存"
                    }
                    .into();
                });
                cx.notify();
            });
        })
        .detach();
    }
    pub fn clipboard(&mut self, key: &str, cx: &mut Context<Self>) {
        let paste = key == "v";
        let cut = key == "x";
        let range = self.doc().selection();
        if !paste && range.is_empty() {
            return;
        }
        let text = self.doc().text[range.clone()].to_owned();
        if self.preview {
            if paste {
                if let Some(s) = cx.read_from_clipboard().and_then(|item| item.text()) {
                    self.doc_mut().insert(&s);
                }
            } else {
                cx.write_to_clipboard(ClipboardItem::new_string(text));
                if cut {
                    self.doc_mut().insert("");
                }
            }
            self.edited(cx);
            return;
        }
        self.begin("正在访问剪贴板…");
        let sdk = self.sdk.clone();
        let before = self.doc().text.clone();
        let task = cx.background_executor().spawn(async move {
            if paste {
                let value = host(&sdk, "clipboard.read", json!({}))?;
                value
                    .as_str()
                    .or_else(|| value["text"].as_str())
                    .map(|s| Some(s.to_owned()))
                    .ok_or_else(|| "无法读取剪贴板文本".into())
            } else {
                host(&sdk, "clipboard.write", json!({"text":text}))?;
                Ok(Some(String::new()))
            }
        });
        cx.spawn(async move |weak, cx| {
            let result = task.await;
            let _ = weak.update(cx, |this, cx| {
                this.finish(result, |this, s| {
                    if cut || (paste && !s.is_empty()) {
                        if before == this.doc().text && range == this.doc().selection() {
                            this.doc_mut().insert(&s);
                            this.view.reveal = true;
                        } else {
                            this.message = "文稿已变化，已取消编辑".into();
                        }
                    } else {
                        this.message = if paste {
                            "剪贴板为空"
                        } else {
                            "已复制"
                        }
                        .into();
                    }
                });
                cx.notify();
            });
        })
        .detach();
    }
}

#[cfg(test)]
mod tests {
    use super::{host, json, selected, GuyanApp, Path, Value};
    #[test]
    fn host_cancel_is_not_an_invalid_path() {
        assert_eq!(selected(Value::Null).unwrap(), None);
        assert!(selected(json!({"path":""})).is_err());
        assert_eq!(
            selected(json!({"name":"文.txt","path":"a/文.txt"}))
                .unwrap()
                .unwrap(),
            Path::new("a/文.txt")
        );
    }
    #[test]
    fn frame_limit_accounts_for_escaped_content() {
        let error = host(
            &GuyanApp::preview(),
            "files.save",
            json!({"text":"\n".repeat(530000)}),
        )
        .unwrap_err();
        assert!(error.contains("1 MiB"));
    }
}
