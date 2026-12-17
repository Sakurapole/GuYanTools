#[cfg(feature = "napi")]
use anyhow::{anyhow, Result};
#[cfg(feature = "napi")]
use napi::{
    threadsafe_function::{ErrorStrategy, ThreadsafeFunction, ThreadsafeFunctionCallMode},
    Status,
};
#[cfg(feature = "napi")]
use serde::Serialize;
#[cfg(feature = "napi")]
use std::sync::Mutex;

#[cfg(feature = "napi")]
pub(crate) type EventSink = ThreadsafeFunction<String, ErrorStrategy::Fatal>;

#[cfg(feature = "napi")]
pub(crate) fn emit_serialized_event<T>(
    sink_store: &Mutex<Option<EventSink>>,
    event: &T,
    scope: &str,
) where
    T: Serialize,
{
    // Borrow through the non-blocking call: cloning a TSFN during environment teardown can panic.
    let Ok(store) = sink_store.lock() else { return };
    if let Some(sink) = store.as_ref() {
        if let Ok(payload) = serde_json::to_string(event) {
            let status = sink.call(payload, ThreadsafeFunctionCallMode::NonBlocking);
            if status != Status::Ok && status != Status::Closing {
                eprintln!("[{scope}] failed to emit event: {status:?}");
            }
        }
    }
}

#[cfg(feature = "napi")]
pub(crate) fn replace_event_sink(
    sink_store: &Mutex<Option<EventSink>>,
    sink: Option<EventSink>,
    label: &str,
) -> Result<()> {
    let previous = sink_store
        .lock()
        .map(|mut store| std::mem::replace(&mut *store, sink))
        .map_err(|_| anyhow!("{label} event sink poisoned"))?;
    if let Some(previous) = previous {
        previous.abort()?;
    }
    Ok(())
}
