pub mod cpal_sink;
pub mod mock_sink;

use super::{AudioDeviceInfo, AudioResult, Stereo};
use rtrb::Consumer;
use std::sync::{
    atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
    Arc,
};

pub trait AudioSink: Send + 'static {
    fn devices(&self) -> AudioResult<Vec<AudioDeviceInfo>>;
    fn sample_rate(&mut self, device: Option<&str>) -> AudioResult<u32>;
    fn start(&mut self, device: Option<&str>, render: Render) -> AudioResult<()>;
    fn stop(&mut self);
    fn device_changed(&mut self) -> bool;
}

#[derive(Default)]
pub(super) struct Signals {
    pub generation: AtomicU64,
    pub consumed: AtomicU64,
    pub playing: AtomicBool,
    pub volume: AtomicU32,
    pub underrun: AtomicBool,
    pub device_error: AtomicBool,
}

pub(super) struct Output {
    pub generation: u64,
    pub sequence: u64,
    pub frame: Stereo,
}

pub struct Render {
    queue: Consumer<Output>,
    signals: Arc<Signals>,
    generation: u64,
    last: Stereo,
    fade: Stereo,
    gain: f32,
    step: f32,
    remaining: f32,
}

impl Render {
    pub(super) fn new(queue: Consumer<Output>, signals: Arc<Signals>, rate: u32) -> Self {
        Self {
            queue,
            signals,
            generation: 0,
            last: [0.; 2],
            fade: [0.; 2],
            gain: 0.,
            step: 100. / rate as f32,
            remaining: 0.,
        }
    }

    pub fn next_frame(&mut self) -> Stereo {
        let generation = self.signals.generation.load(Ordering::Acquire);
        if generation != self.generation {
            self.generation = generation;
            self.fade = self.last;
            self.remaining = 1.;
            self.gain = 0.;
        }
        let playing = self.signals.playing.load(Ordering::Acquire);
        // Stale samples are discarded by the consumer, the only owner of the read cursor.
        while self
            .queue
            .peek()
            .is_ok_and(|item| item.generation < generation)
        {
            let _ = self.queue.pop();
        }
        let mut frame = [0.; 2];
        if playing {
            if self
                .queue
                .peek()
                .is_ok_and(|item| item.generation == generation)
            {
                if let Ok(item) = self.queue.pop() {
                    frame = item.frame;
                    self.signals
                        .consumed
                        .store(item.sequence, Ordering::Release);
                }
            } else {
                self.signals.underrun.store(true, Ordering::Release);
            }
        }
        let volume = if playing {
            f32::from_bits(self.signals.volume.load(Ordering::Relaxed))
        } else {
            0.
        };
        self.gain += (volume - self.gain).clamp(-self.step, self.step);
        self.remaining = (self.remaining - self.step).max(0.);
        let gain = self.gain.min(1. - self.remaining);
        self.last = std::array::from_fn(|i| frame[i] * gain + self.fade[i] * self.remaining);
        self.last
    }
}
