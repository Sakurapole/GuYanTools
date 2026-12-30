use super::{AudioSink, Render};
use crate::audio::{AudioDeviceInfo, AudioResult, Stereo};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct MockState {
    render: Option<Render>,
    paused: bool,
    frames: Vec<Stereo>,
    clock: u64,
    changed: bool,
}

#[derive(Clone)]
pub struct MockAudioSink {
    rate: u32,
    state: Arc<Mutex<MockState>>,
}

impl MockAudioSink {
    pub fn new(rate: u32) -> Self {
        Self {
            rate,
            state: Default::default(),
        }
    }
    pub fn pause(&self, paused: bool) {
        self.state.lock().unwrap().paused = paused;
    }
    pub fn change_device(&self) {
        self.state.lock().unwrap().changed = true;
    }
    pub fn clock(&self) -> u64 {
        self.state.lock().unwrap().clock
    }
    pub fn take_frames(&self) -> Vec<Stereo> {
        std::mem::take(&mut self.state.lock().unwrap().frames)
    }
    pub fn advance(&self, count: usize) {
        let mut state = self.state.lock().unwrap();
        for _ in 0..count {
            let frame = if state.paused {
                [0.; 2]
            } else {
                state.render.as_mut().map_or([0.; 2], Render::next_frame)
            };
            state.clock += 1;
            state.frames.push(frame);
        }
    }

    pub fn underrun(&self) -> bool {
        self.state
            .lock()
            .unwrap()
            .render
            .as_ref()
            .is_some_and(|render| render.signals.underrun.load(Ordering::Acquire))
    }
}

impl AudioSink for MockAudioSink {
    fn devices(&self) -> AudioResult<Vec<AudioDeviceInfo>> {
        Ok(vec![AudioDeviceInfo {
            id: "mock".into(),
            name: "Mock".into(),
            is_default: true,
            sample_rate: Some(self.rate),
        }])
    }
    fn sample_rate(&mut self, _: Option<&str>) -> AudioResult<u32> {
        Ok(self.rate)
    }
    fn start(&mut self, _: Option<&str>, render: Render) -> AudioResult<()> {
        self.state.lock().unwrap().render = Some(render);
        Ok(())
    }
    fn stop(&mut self) {
        self.state.lock().unwrap().render = None;
    }
    fn device_changed(&mut self) -> bool {
        std::mem::take(&mut self.state.lock().unwrap().changed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::sink::{Output, Signals};
    #[test]
    fn gate_underrun_recovery_and_device_change() {
        let mut sink = MockAudioSink::new(48000);
        let (mut tx, rx) = rtrb::RingBuffer::new(2);
        let signals = Arc::new(Signals::default());
        signals.volume.store(1f32.to_bits(), Ordering::Release);
        signals.playing.store(true, Ordering::Release);
        sink.start(None, Render::new(rx, signals.clone(), 48000))
            .unwrap();
        sink.advance(500);
        assert!(sink.underrun());
        sink.pause(true);
        tx.push(Output {
            generation: 0,
            sequence: 1,
            frame: [0.25; 2],
        })
        .unwrap();
        sink.advance(1);
        sink.pause(false);
        sink.advance(1);
        let frames = sink.take_frames();
        assert_eq!(frames[..501], [[0.; 2]; 501]);
        assert_eq!(frames[501], [0.25; 2]);
        assert_eq!(sink.clock(), 502);
        sink.change_device();
        assert!(sink.device_changed());
        assert!(!sink.device_changed());
    }
}
