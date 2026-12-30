use super::{
    decoder::Decoder,
    dsp::{limiter::Limiter, mixer::crossfade, DspChain},
    resampler::StereoResampler,
    sink::{cpal_sink::CpalAudioSink, AudioSink, Output, Render, Signals},
    source::{BufferedChunkMediaSource, ChunkReader, ChunkRouter, SourceHandle},
    *,
};
use rtrb::{Consumer, Producer, RingBuffer};
use std::{
    sync::{
        atomic::Ordering,
        mpsc::{self, Receiver, Sender},
        Arc,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const LOST: AudioErrorCode = AudioErrorCode::PlaybackOutputLost;
const POLL: Duration = Duration::from_millis(2);
pub type EventSink = Arc<dyn Fn(AudioEngineEvent) + Send + Sync>;

enum Command {
    Start(AudioTrackMeta, bool),
    Clear,
    Activate(String, f32),
    Seek(String, f64, u32),
    Close(String),
    Configure(DspConfig),
    Output(u32, Producer<Output>),
    DeviceChanged,
    Stop,
}

enum Control {
    Run(Command, Sender<AudioResult<()>>),
    Devices(Sender<AudioResult<Vec<AudioDeviceInfo>>>),
    Event(AudioEngineEvent),
    #[cfg(feature = "desktop-native")]
    Metadata(smtc::MediaUpdate, Sender<AudioResult<()>>),
}

pub struct AudioEngine {
    control: Sender<Control>,
    worker: Option<JoinHandle<()>>,
    router: Arc<ChunkRouter>,
    config: DspConfig,
}

impl AudioEngine {
    pub fn new(reader: ChunkReader, events: EventSink) -> AudioResult<Self> {
        Self::with_sink(CpalAudioSink::default(), reader, events)
    }

    pub fn with_sink(
        sink: impl AudioSink,
        reader: ChunkReader,
        events: EventSink,
    ) -> AudioResult<Self> {
        let (control, rx) = mpsc::channel();
        let router = Arc::new(ChunkRouter::default());
        let shared = router.clone();
        let tx = control.clone();
        let worker = thread::Builder::new()
            .name("audio-control".into())
            .spawn(move || control_loop(sink, reader, events, shared, tx, rx))
            .map_err(|_| LOST)?;
        Ok(Self {
            control,
            worker: Some(worker),
            router,
            config: DspConfig::default(),
        })
    }

    fn run(&self, cmd: Command) -> AudioResult<()> {
        let (tx, rx) = mpsc::channel();
        self.control.send(Control::Run(cmd, tx)).map_err(|_| LOST)?;
        rx.recv().map_err(|_| LOST)?
    }

    pub fn start_track(&self, meta: AudioTrackMeta) -> AudioResult<()> {
        meta.validate()?;
        self.run(Command::Start(meta, false))
    }

    pub fn preload_next(&self, meta: AudioTrackMeta) -> AudioResult<()> {
        meta.validate()?;
        self.run(Command::Start(meta, true))
    }

    pub fn clear_preload(&self) -> AudioResult<()> {
        self.run(Command::Clear)
    }

    pub fn activate_track(&self, id: String, volume: f32, muted: bool) -> AudioResult<()> {
        if !volume.is_finite() {
            return Err(AudioErrorCode::InvalidArgument);
        }
        self.run(Command::Activate(
            id,
            if muted { 0. } else { volume.clamp(0., 1.) },
        ))
    }

    pub fn seek_track(&self, id: String, position: f64, epoch: u32) -> AudioResult<()> {
        if !position.is_finite() || position < 0. {
            return Err(AudioErrorCode::InvalidArgument);
        }
        self.run(Command::Seek(id, position, epoch))
    }

    pub fn close_track(&self, id: String) -> AudioResult<()> {
        self.run(Command::Close(id))
    }

    pub fn resolve_chunk(&self, id: &str, bytes: &[u8]) {
        self.router.complete(id, Ok(bytes));
    }

    pub fn reject_chunk(&self, id: &str, code: AudioErrorCode) {
        self.router.complete(id, Err(code));
    }

    pub fn cancel_reads(&self) {
        self.router.cancel_all(LOST);
    }

    pub fn devices(&self) -> AudioResult<Vec<AudioDeviceInfo>> {
        let (tx, rx) = mpsc::channel();
        self.control.send(Control::Devices(tx)).map_err(|_| LOST)?;
        rx.recv().map_err(|_| LOST)?
    }

    pub fn config(&self) -> &DspConfig {
        &self.config
    }

    pub fn configure(&mut self, mut cfg: DspConfig) -> AudioResult<()> {
        cfg.normalize();
        self.run(Command::Configure(cfg.clone()))?;
        self.config = cfg;
        Ok(())
    }

    #[cfg(feature = "desktop-native")]
    pub fn update_metadata(&self, update: smtc::MediaUpdate) -> AudioResult<()> {
        update.validate()?;
        let (tx, rx) = mpsc::channel();
        self.control
            .send(Control::Metadata(update, tx))
            .map_err(|_| LOST)?;
        rx.recv().map_err(|_| LOST)?
    }
}

impl Drop for AudioEngine {
    fn drop(&mut self) {
        let _ = self.run(Command::Stop);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

fn send(tx: &Sender<(Command, Sender<AudioResult<()>>)>, cmd: Command) -> AudioResult<()> {
    let (reply, rx) = mpsc::channel();
    tx.send((cmd, reply)).map_err(|_| LOST)?;
    rx.recv().map_err(|_| LOST)?
}

fn control_loop(
    mut sink: impl AudioSink,
    reader: ChunkReader,
    events: EventSink,
    router: Arc<ChunkRouter>,
    tx: Sender<Control>,
    rx: Receiver<Control>,
) {
    let signals = Arc::new(Signals::default());
    let (commands, input) = mpsc::channel();
    let mut mixer = Mixer::new(reader, router, signals.clone(), tx);
    let Ok(producer) = thread::Builder::new()
        .name("audio-mixer".into())
        .spawn(move || mixer.run(input))
    else {
        return;
    };
    let mut device = None;
    let mut started = false;
    #[cfg(feature = "desktop-native")]
    let mut smtc = smtc::SmtcBridge::new(events.clone());
    loop {
        match rx.recv_timeout(POLL) {
            Ok(Control::Run(Command::Stop, reply)) => {
                let result = send(&commands, Command::Stop);
                let _ = reply.send(result);
                break;
            }
            Ok(Control::Run(cmd, reply)) => {
                let result = (|| {
                    let requested = match &cmd {
                        Command::Configure(cfg) if cfg.output_device_id != device => {
                            Some(cfg.output_device_id.clone())
                        }
                        Command::Start(_, _) if !started => Some(device.clone()),
                        _ => None,
                    };
                    if let Some(id) = requested {
                        let rate = sink.sample_rate(id.as_deref())?;
                        if !(8000..=384000).contains(&rate) {
                            return Err(LOST);
                        }
                        let (queue, consumer) = RingBuffer::new((rate / 20) as usize);
                        sink.start(id.as_deref(), Render::new(consumer, signals.clone(), rate))?;
                        send(&commands, Command::Output(rate, queue))?;
                        device = id;
                        started = true;
                    }
                    send(&commands, cmd)
                })();
                let _ = reply.send(result);
            }
            Ok(Control::Devices(reply)) => {
                let _ = reply.send(sink.devices());
            }
            Ok(Control::Event(event)) => events(event),
            #[cfg(feature = "desktop-native")]
            Ok(Control::Metadata(update, reply)) => {
                let _ = reply.send(smtc.update(update));
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        #[cfg(all(feature = "desktop-native", windows))]
        smtc.pump();
        if signals.device_error.swap(false, Ordering::AcqRel) || sink.device_changed() {
            let _ = send(&commands, Command::DeviceChanged);
            sink.stop();
            started = false;
            events(AudioEngineEvent::DeviceChange);
        }
    }
    drop(commands);
    let _ = producer.join();
    sink.stop();
}

enum Decoded {
    Duration(Option<f64>),
    Frame(Stereo),
    End,
    Error(AudioErrorCode),
}

struct DecodeRequest {
    position: f64,
    rate: u32,
    output: Producer<Decoded>,
}

fn decode(source: BufferedChunkMediaSource, requests: Receiver<DecodeRequest>) {
    let handle = source.handle();
    let mut decoder = Decoder::open(source);
    let mut first = true;
    while let Ok(mut job) = requests.recv() {
        let result = (|| {
            let decoder = decoder.as_mut().map_err(|e| *e)?;
            if job.position > 0. || !first {
                decoder.seek(job.position)?;
            }
            first = false;
            let mut resampler: Option<StereoResampler> = None;
            let mut source_rate = 0;
            let mut push = |item| {
                if job.output.is_abandoned() || handle.error().is_some() {
                    return Err(AudioErrorCode::Cancelled);
                }
                while job.output.is_full() {
                    if job.output.is_abandoned() || handle.error().is_some() {
                        return Err(AudioErrorCode::Cancelled);
                    }
                    thread::sleep(POLL);
                }
                job.output.push(item).map_err(|_| AudioErrorCode::Cancelled)
            };
            push(Decoded::Duration(decoder.duration))?;
            while let Some((rate, frames)) = decoder.next()? {
                if source_rate != rate {
                    source_rate = rate;
                    resampler = Some(StereoResampler::new(rate, job.rate)?);
                }
                for &frame in resampler.as_mut().unwrap().process(frames)? {
                    push(Decoded::Frame(frame))?;
                }
            }
            if let Some(mut resampler) = resampler {
                for &frame in resampler.finish()? {
                    push(Decoded::Frame(frame))?;
                }
            }
            push(Decoded::End)
        })();
        if let Err(code) = result {
            if code != AudioErrorCode::Cancelled {
                while job.output.is_full() && !job.output.is_abandoned() && handle.error().is_none()
                {
                    thread::sleep(POLL);
                }
                let _ = job.output.push(Decoded::Error(code));
            }
        }
    }
}

struct Track {
    meta: AudioTrackMeta,
    epoch: u32,
    duration: Option<f64>,
    frames: u64,
    start: u64,
    source: Arc<SourceHandle>,
    worker: Option<JoinHandle<()>>,
    request: Option<Sender<DecodeRequest>>,
    input: Consumer<Decoded>,
    dsp: DspChain,
    ready: bool,
    ended: bool,
}

impl Track {
    fn new(
        meta: AudioTrackMeta,
        rate: u32,
        cfg: &DspConfig,
        reader: ChunkReader,
        router: &ChunkRouter,
    ) -> AudioResult<Self> {
        let source = BufferedChunkMediaSource::new(meta.clone(), reader)?;
        let handle = source.handle();
        router.add(&handle);
        let (request, rx) = mpsc::channel();
        let (output, input) = RingBuffer::new(rate as usize / 2);
        request
            .send(DecodeRequest {
                position: meta.initial_position,
                rate,
                output,
            })
            .map_err(|_| LOST)?;
        let worker = thread::Builder::new()
            .name("audio-decoder".into())
            .spawn(move || decode(source, rx))
            .map_err(|_| LOST)?;
        Ok(Self {
            dsp: DspChain::new(rate, cfg, meta.replay_gain),
            meta,
            epoch: 0,
            duration: None,
            frames: 0,
            start: 0,
            source: handle,
            worker: Some(worker),
            request: Some(request),
            input,
            ready: false,
            ended: false,
        })
    }

    fn seek(&mut self, position: f64, epoch: u32, rate: u32, cfg: &DspConfig) -> AudioResult<()> {
        if !self.meta.seekable {
            return Err(AudioErrorCode::InvalidArgument);
        }
        let (output, input) = RingBuffer::new(rate as usize / 2);
        self.request
            .as_ref()
            .ok_or(LOST)?
            .send(DecodeRequest {
                position,
                rate,
                output,
            })
            .map_err(|_| LOST)?;
        self.input = input;
        self.dsp = DspChain::new(rate, cfg, self.meta.replay_gain);
        self.meta.initial_position = position;
        self.epoch = epoch;
        self.frames = 0;
        self.ready = false;
        self.ended = false;
        Ok(())
    }

    fn position(&self, sequence: u64, rate: u32) -> PlaybackPosition {
        let played = sequence.saturating_sub(self.start).min(self.frames);
        PlaybackPosition {
            track_id: self.meta.track_id.clone(),
            epoch: self.epoch,
            position: self.meta.initial_position + played as f64 / rate as f64,
            duration: self.duration,
            seekable: self.meta.seekable,
        }
    }

    fn error(&self, code: AudioErrorCode) -> AudioEngineEvent {
        AudioEngineEvent::Error {
            track_id: self.meta.track_id.clone(),
            epoch: self.epoch,
            code,
        }
    }

    fn poll(&mut self) -> AudioResult<bool> {
        if let Some(code) = self.source.error() {
            return Err(if code == AudioErrorCode::Cancelled {
                LOST
            } else {
                code
            });
        }
        loop {
            match self.input.peek() {
                Ok(Decoded::Duration(duration)) => {
                    self.duration = *duration;
                    let _ = self.input.pop();
                }
                Ok(Decoded::Error(code)) => return Err(*code),
                Ok(Decoded::Frame(_)) => return Ok(true),
                Ok(Decoded::End) => {
                    self.ended = true;
                    return Ok(false);
                }
                Err(_) if self.input.is_abandoned() => return Err(LOST),
                Err(_) => return Ok(false),
            }
        }
    }

    fn frame(&mut self) -> Option<Stereo> {
        if !matches!(self.input.peek(), Ok(Decoded::Frame(_))) {
            return None;
        }
        let Ok(Decoded::Frame(frame)) = self.input.pop() else {
            return None;
        };
        self.frames += 1;
        Some(self.dsp.process(frame, true))
    }
}

impl Drop for Track {
    fn drop(&mut self) {
        self.source.cancel(AudioErrorCode::Cancelled);
        self.request.take();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

struct Mixer {
    reader: ChunkReader,
    router: Arc<ChunkRouter>,
    events: Sender<Control>,
    signals: Arc<Signals>,
    cfg: DspConfig,
    output: Option<Producer<Output>>,
    rate: u32,
    limiter: Limiter,
    active: Option<Track>,
    next: Option<Track>,
    activated: bool,
    waiting: bool,
    last_time: Instant,
    sequence: u64,
    pending: usize,
    transition: Option<(u64, PlaybackPosition)>,
}

impl Mixer {
    fn new(
        reader: ChunkReader,
        router: Arc<ChunkRouter>,
        signals: Arc<Signals>,
        events: Sender<Control>,
    ) -> Self {
        Self {
            reader,
            router,
            signals,
            events,
            cfg: DspConfig::default(),
            output: None,
            rate: 48000,
            limiter: Limiter::new(48000),
            active: None,
            next: None,
            activated: false,
            waiting: false,
            last_time: Instant::now(),
            sequence: 0,
            pending: 0,
            transition: None,
        }
    }

    fn event(&self, event: AudioEngineEvent) {
        let _ = self.events.send(Control::Event(event));
    }

    fn run(&mut self, input: Receiver<(Command, Sender<AudioResult<()>>)>) {
        loop {
            match input.recv_timeout(POLL) {
                Ok((cmd, reply)) => {
                    let stop = matches!(cmd, Command::Stop);
                    let result = self.command(cmd);
                    if !stop {
                        self.pump();
                    }
                    let _ = reply.send(result);
                    if stop {
                        break;
                    }
                    continue;
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            self.pump();
        }
    }

    fn invalidate(&mut self) {
        self.signals.playing.store(false, Ordering::Release);
        self.signals.generation.fetch_add(1, Ordering::AcqRel);
        self.signals.underrun.store(false, Ordering::Release);
        self.waiting = false;
        self.pending = 0;
        self.transition = None;
        self.limiter.reset();
    }

    fn command(&mut self, cmd: Command) -> AudioResult<()> {
        match cmd {
            Command::Output(rate, queue) => {
                let consumed = self.signals.consumed.load(Ordering::Acquire);
                self.invalidate();
                self.output = Some(queue);
                let old_rate = self.rate;
                self.rate = rate;
                self.limiter = Limiter::new(rate);
                for slot in [&mut self.active, &mut self.next].into_iter().flatten() {
                    let position = slot.position(consumed, old_rate).position;
                    slot.seek(position, slot.epoch, rate, &self.cfg)?;
                    slot.start = self.sequence;
                }
            }
            Command::Start(meta, preload) => {
                if preload
                    && self
                        .active
                        .as_ref()
                        .is_some_and(|t| t.meta.track_id == meta.track_id)
                {
                    return Err(AudioErrorCode::InvalidArgument);
                }
                let mut track = Track::new(
                    meta,
                    self.rate,
                    &self.cfg,
                    self.reader.clone(),
                    &self.router,
                )?;
                if preload {
                    self.next = Some(track);
                } else {
                    self.invalidate();
                    self.activated = false;
                    self.next = None;
                    track.start = self.sequence;
                    self.active = Some(track);
                }
            }
            Command::Clear => self.next = None,
            Command::Activate(id, volume) => {
                if self.next.as_ref().is_some_and(|t| t.meta.track_id == id) {
                    self.invalidate();
                    self.active = self.next.take();
                    if let Some(track) = &mut self.active {
                        track.start = self.sequence;
                    }
                }
                if self.active.as_ref().is_some_and(|t| t.meta.track_id == id) {
                    self.activated = true;
                    self.signals
                        .volume
                        .store(volume.to_bits(), Ordering::Release);
                }
            }
            Command::Seek(id, position, epoch) => {
                let Some(track) = self.active.as_mut().filter(|t| t.meta.track_id == id) else {
                    return Ok(());
                };
                if epoch <= track.epoch {
                    return Ok(());
                }
                track.seek(position, epoch, self.rate, &self.cfg)?;
                track.start = self.sequence;
                self.invalidate();
            }
            Command::Close(id) => {
                if self.active.as_ref().is_some_and(|t| t.meta.track_id == id) {
                    self.invalidate();
                    self.active = None;
                    self.activated = false;
                }
                if self.next.as_ref().is_some_and(|t| t.meta.track_id == id) {
                    self.next = None;
                }
            }
            Command::Configure(cfg) => {
                for track in [&mut self.active, &mut self.next].into_iter().flatten() {
                    track.dsp.update(&cfg, track.meta.replay_gain);
                }
                self.cfg = cfg;
            }
            Command::Stop | Command::DeviceChanged => {
                self.invalidate();
                self.active = None;
                self.next = None;
                self.activated = false;
            }
        }
        Ok(())
    }

    fn poll_track(&mut self, preload: bool) -> bool {
        let slot = if preload {
            &mut self.next
        } else {
            &mut self.active
        };
        let Some(track) = slot.as_mut() else {
            return false;
        };
        match track.poll() {
            Ok(available) => available,
            Err(code) => {
                let event = track.error(code);
                if !preload {
                    self.invalidate();
                }
                if preload {
                    self.next = None;
                } else {
                    self.active = None;
                }
                self.event(event);
                false
            }
        }
    }

    fn pump(&mut self) {
        let mut next_available = self.poll_track(true);
        let available = self.poll_track(false);
        let consumed = self.signals.consumed.load(Ordering::Acquire);
        let Some(active) = self.active.as_mut() else {
            return;
        };
        let ready = !active.ready && available;
        if !self.activated {
            if ready {
                active.ready = true;
                let position = active.position(consumed, self.rate);
                self.event(AudioEngineEvent::Playing(position));
            }
            return;
        }
        if self
            .transition
            .as_ref()
            .is_some_and(|(end, _)| *end <= consumed)
        {
            let (_, position) = self.transition.take().unwrap();
            self.event(AudioEngineEvent::Ended(position));
            if let Some(track) = &self.active {
                self.event(AudioEngineEvent::Playing(
                    track.position(consumed, self.rate),
                ));
            }
        }
        let generation = self.signals.generation.load(Ordering::Acquire);
        let mut produced = false;
        let mut exhausted = false;
        let mut first = true;
        while self.output.as_ref().is_some_and(|queue| !queue.is_full()) {
            if !first {
                next_available = self.poll_track(true);
            }
            first = false;
            let Some(active) = &mut self.active else {
                return;
            };
            if let Err(code) = active.poll() {
                let error = active.error(code);
                self.invalidate();
                self.active = None;
                self.event(error);
                return;
            }
            let frame = if let Some(mut frame) = active.frame() {
                if next_available && self.cfg.crossfade_sec > 0. {
                    if let Some(duration) = active.duration {
                        let remaining = (duration - active.meta.initial_position)
                            * self.rate as f64
                            - active.frames as f64;
                        let fade = self.cfg.crossfade_sec as f64 * self.rate as f64;
                        if remaining < fade {
                            if let Some(next) = self.next.as_mut().and_then(Track::frame) {
                                frame = crossfade(frame, next, (1. - remaining / fade) as f32);
                            }
                        }
                    }
                }
                self.pending += 1;
                frame
            } else if active.ended {
                if next_available
                    && (self.cfg.gapless || self.cfg.crossfade_sec > 0.)
                    && self.transition.is_none()
                {
                    let end = self.sequence + self.pending as u64;
                    self.transition = Some((end, active.position(end, self.rate)));
                    let mut promoted = self.next.take().unwrap();
                    promoted.start = end.saturating_sub(promoted.frames);
                    promoted.ready = true;
                    self.active = Some(promoted);
                    continue;
                }
                if self.pending == 0 {
                    exhausted = true;
                    break;
                }
                [0.; 2]
            } else {
                break;
            };
            let processed = self.limiter.process(frame);
            // Future visualizer PCM tap belongs here, after limiting.
            if self.pending > self.limiter.latency()
                || self.active.as_ref().is_some_and(|t| t.ended)
            {
                self.pending -= 1;
                self.sequence += 1;
                let item = Output {
                    generation,
                    sequence: self.sequence,
                    frame: processed,
                };
                if let Some(queue) = &mut self.output {
                    let _ = queue.push(item);
                }
                produced = true;
            }
        }
        let Some(active) = &mut self.active else {
            return;
        };
        let position = active.position(consumed, self.rate);
        if exhausted && consumed >= self.sequence {
            self.signals.playing.store(false, Ordering::Release);
            self.active = None;
            self.activated = false;
            self.event(AudioEngineEvent::Ended(position));
            return;
        }
        if produced {
            active.ready = true;
            self.signals.playing.store(true, Ordering::Release);
        }
        if self.signals.underrun.swap(false, Ordering::AcqRel) && !exhausted && !self.waiting {
            self.waiting = true;
            self.event(AudioEngineEvent::Waiting(position.clone()));
        }
        if produced && (self.waiting || ready) {
            self.waiting = false;
            self.event(AudioEngineEvent::Playing(position.clone()));
        }
        if self.last_time.elapsed() >= Duration::from_millis(500)
            && self.signals.playing.load(Ordering::Acquire)
            && !self.waiting
            && self.transition.is_none()
        {
            self.last_time = Instant::now();
            self.event(AudioEngineEvent::Time(position));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::{
        decoder::tests::wav,
        sink::mock_sink::MockAudioSink,
        source::{tests::meta, ChunkRequest},
    };

    struct Fixture {
        engine: AudioEngine,
        sink: MockAudioSink,
        requests: Receiver<ChunkRequest>,
        events: Receiver<AudioEngineEvent>,
    }

    impl Fixture {
        fn new() -> Self {
            let sink = MockAudioSink::new(48000);
            let (requests, rx) = mpsc::channel();
            let (events, notifications) = mpsc::channel();
            let engine = AudioEngine::with_sink(
                sink.clone(),
                Arc::new(move |request| requests.send(request).map_err(|_| LOST)),
                Arc::new(move |event| {
                    let _ = events.send(event);
                }),
            )
            .unwrap();
            Self {
                engine,
                sink,
                requests: rx,
                events: notifications,
            }
        }

        fn feed(&self, id: &str, frames: usize, preload: bool) {
            let bytes = wav(frames, 48000);
            let mut track = meta(bytes.len() as u64);
            track.track_id = id.to_owned();
            if preload {
                self.engine.preload_next(track).unwrap();
            } else {
                self.engine.start_track(track).unwrap();
            }
            let request = self.requests.recv_timeout(Duration::from_secs(1)).unwrap();
            assert_eq!(request.track_id, id);
            self.engine.resolve_chunk(&request.request_id, &bytes);
        }

        fn event(&self) -> AudioEngineEvent {
            self.events.recv_timeout(Duration::from_secs(1)).unwrap()
        }
    }

    #[test]
    fn start_is_gated_then_seek_discards_old_audio_and_close_fades_out() {
        let fixture = Fixture::new();
        fixture.feed("one", 48000, false);
        assert!(matches!(fixture.event(), AudioEngineEvent::Playing(p) if p.epoch == 0));
        fixture.sink.advance(100);
        assert_eq!(fixture.sink.take_frames(), [[0.; 2]; 100]);
        fixture
            .engine
            .activate_track("one".into(), 1., false)
            .unwrap();
        fixture.engine.seek_track("one".into(), 0.25, 1).unwrap();
        // CPAL owns the read cursor. Advance it once to discard the pre-seek buffer.
        fixture.sink.advance(1);
        fixture.sink.take_frames();
        assert!(
            matches!(fixture.event(), AudioEngineEvent::Playing(p) if p.epoch == 1 && p.position == 0.25)
        );
        fixture.engine.seek_track("one".into(), 0., 1).unwrap();
        fixture.sink.advance(600);
        let frames = fixture.sink.take_frames();
        assert!(
            (frames[599][0] - 12599. / 32768.).abs() < 0.001,
            "first={:?}, value={:?}, last={:?}, underrun={}",
            frames[10],
            frames[400],
            frames[599],
            fixture.sink.underrun()
        );
        assert!(fixture.requests.try_recv().is_err());
        fixture.engine.close_track("one".into()).unwrap();
        fixture.sink.advance(500);
        let tail = fixture.sink.take_frames();
        assert!(tail[0][0] > 0.35);
        assert_eq!(tail[499], [0.; 2]);
    }

    #[test]
    fn seamless_gapless_transition_retains_every_frame() {
        let router = Arc::new(ChunkRouter::default());
        let source = router.clone();
        let bytes = wav(960, 48000);
        let mut first = meta(bytes.len() as u64);
        let mut second = first.clone();
        first.track_id = "first".into();
        second.track_id = "second".into();
        let reader = Arc::new(move |request: ChunkRequest| {
            source.complete(&request.request_id, Ok(&bytes));
            Ok(())
        });
        let (events, rx) = mpsc::channel();
        let signals = Arc::new(Signals::default());
        let mut mixer = Mixer::new(reader, router, signals.clone(), events);
        let (queue, consumer) = RingBuffer::new(2400);
        let mut sink = MockAudioSink::new(48000);
        sink.start(None, Render::new(consumer, signals, 48000))
            .unwrap();
        mixer.command(Command::Output(48000, queue)).unwrap();
        mixer.command(Command::Start(first, false)).unwrap();
        mixer.command(Command::Start(second, true)).unwrap();
        // Wait for both complete decoded streams before advancing the virtual clock.
        let deadline = Instant::now() + Duration::from_secs(1);
        for slot in [&mixer.active, &mixer.next] {
            let input = &slot.as_ref().unwrap().input;
            while input.slots() < 962 {
                assert!(Instant::now() < deadline);
                thread::yield_now();
            }
        }
        mixer.pump();
        mixer
            .command(Command::Activate("first".into(), 1.))
            .unwrap();
        mixer.pump();
        sink.advance(1920);
        mixer.pump();
        let output = sink.take_frames();
        assert_eq!(output.len(), 1920);
        for (i, frame) in output.iter().enumerate().skip(480) {
            assert_eq!(*frame, [(i % 960) as f32 / 32768.; 2], "sample {i}");
        }
        let events: Vec<_> = rx.try_iter().collect();
        assert!(matches!(events.as_slice(),[
            Control::Event(AudioEngineEvent::Playing(first)),
            Control::Event(AudioEngineEvent::Ended(end)),
            Control::Event(AudioEngineEvent::Playing(second)),
            Control::Event(AudioEngineEvent::Ended(tail)),
        ] if first.track_id == "first" && end.track_id == "first" && second.track_id == "second" && tail.track_id == "second"));
    }

    #[test]
    fn reject_and_dispose_interrupt_blocked_io() {
        let fixture = Fixture::new();
        fixture.engine.start_track(meta(1000)).unwrap();
        let request = fixture
            .requests
            .recv_timeout(Duration::from_secs(1))
            .unwrap();
        fixture
            .engine
            .reject_chunk(&request.request_id, AudioErrorCode::PermissionDenied);
        assert!(matches!(
            fixture.event(),
            AudioEngineEvent::Error {
                code: AudioErrorCode::PermissionDenied,
                ..
            }
        ));
        fixture.engine.start_track(meta(1000)).unwrap();
        let _ = fixture
            .requests
            .recv_timeout(Duration::from_secs(1))
            .unwrap();
        drop(fixture.engine);
    }

    #[test]
    fn device_change_cancels_pending_requests() {
        let fixture = Fixture::new();
        fixture.engine.start_track(meta(1000)).unwrap();
        let request = fixture
            .requests
            .recv_timeout(Duration::from_secs(1))
            .unwrap();
        fixture.sink.change_device();
        assert!(matches!(fixture.event(), AudioEngineEvent::DeviceChange));
        fixture
            .engine
            .resolve_chunk(&request.request_id, &[0; 1000]);
        fixture.sink.advance(1);
        assert_eq!(fixture.sink.take_frames(), [[0.; 2]]);
    }
}
