use super::{AudioErrorCode, AudioResult, Stereo};
use symphonia::core::{
    audio::{Channels, Position},
    codecs::{
        audio::{AudioDecoder, AudioDecoderOptions},
        registry::CodecRegistry,
    },
    common::Tier,
    errors::Error,
    formats::{probe::Hint, FormatOptions, FormatReader, SeekMode, SeekTo, TrackType},
    io::{MediaSource, MediaSourceStream},
    meta::MetadataOptions,
    units::{Time, TimeBase},
};
use symphonia_opus::OpusDecoder;

const DECODE: AudioErrorCode = AudioErrorCode::PlaybackDecodeError;

pub struct Decoder {
    format: Box<dyn FormatReader>,
    codec: Box<dyn AudioDecoder>,
    id: u32,
    time_base: Option<TimeBase>,
    pub duration: Option<f64>,
    pub delay: u32,
    pub padding: u32,
    pub opus_pre_skip: u16,
    opus: bool,
    skip_opus_lead: bool,
    skip: usize,
    samples: Vec<f32>,
    frames: Vec<Stereo>,
}

impl Decoder {
    pub fn open(source: impl MediaSource + 'static) -> AudioResult<Self> {
        let stream = MediaSourceStream::new(Box::new(source), Default::default());
        let format = symphonia::default::get_probe()
            .probe(
                &Hint::new(),
                stream,
                FormatOptions::default(),
                MetadataOptions::default(),
            )
            .map_err(|_| DECODE)?;
        let track = format.default_track(TrackType::Audio).ok_or(DECODE)?;
        let params = track
            .codec_params
            .as_ref()
            .and_then(|p| p.audio())
            .ok_or(DECODE)?;
        let mut registry = CodecRegistry::new();
        symphonia::default::register_enabled_codecs(&mut registry);
        registry.register_audio_decoder_at_tier::<OpusDecoder>(Tier::Fallback);
        let codec = registry
            .make_audio_decoder(params, &AudioDecoderOptions::default())
            .map_err(|_| DECODE)?;
        let pre_skip = params
            .extra_data
            .as_deref()
            .filter(|data| data.starts_with(b"OpusHead"))
            .and_then(|data| data.get(10..12))
            .map(|data| u16::from_le_bytes([data[0], data[1]]));
        let duration = track
            .time_base
            .zip(track.duration)
            .and_then(|(base, duration)| base.calc_duration(duration))
            .map(|time| time.as_secs_f64())
            .or_else(|| {
                track
                    .num_frames
                    .zip(params.sample_rate)
                    .filter(|(_, rate)| *rate != 0)
                    .map(|(frames, rate)| frames as f64 / rate as f64)
            });
        Ok(Self {
            id: track.id,
            time_base: track.time_base,
            duration,
            delay: track.delay.unwrap_or_default(),
            padding: track.padding.unwrap_or_default(),
            opus: pre_skip.is_some(),
            opus_pre_skip: pre_skip.unwrap_or_default(),
            skip_opus_lead: pre_skip.is_some(),
            format,
            codec,
            samples: Vec::new(),
            frames: Vec::new(),
            skip: 0,
        })
    }

    pub fn seek(&mut self, position: f64) -> AudioResult<()> {
        let time = Time::try_from_secs_f64(position).ok_or(DECODE)?;
        let seek = self
            .format
            .seek(
                SeekMode::Accurate,
                SeekTo::Time {
                    time,
                    track_id: Some(self.id),
                },
            )
            .map_err(|_| DECODE)?;
        self.codec.reset();
        self.skip_opus_lead = self.opus && position == 0.;
        self.skip = self
            .time_base
            .and_then(|base| base.calc_duration(seek.required_ts.abs_delta(seek.actual_ts)))
            .filter(|_| seek.required_ts > seek.actual_ts)
            .map(|delta| {
                (delta.as_secs_f64() * self.codec.codec_params().sample_rate.unwrap_or(0) as f64)
                    .round() as usize
            })
            .unwrap_or_default();
        Ok(())
    }

    pub fn next(&mut self) -> AudioResult<Option<(u32, &[Stereo])>> {
        let mut errors = 0;
        loop {
            let packet = match self.format.next_packet() {
                Ok(Some(packet)) => packet,
                Ok(None) => return Ok(None),
                Err(Error::DecodeError(_)) if recover(&mut errors) => continue,
                Err(_) => return Err(DECODE),
            };
            if packet.track_id != self.id {
                continue;
            }
            let audio = match self.codec.decode(&packet) {
                Ok(audio) => audio,
                Err(Error::DecodeError(_)) if recover(&mut errors) => continue,
                Err(_) => return Err(DECODE),
            };
            let rate = audio.spec().rate();
            let channels = audio.spec().channels();
            if channels.count() == 0 || rate == 0 {
                return Err(DECODE);
            }
            self.samples.clear();
            audio.copy_to_vec_interleaved(&mut self.samples);
            // Symphonia's MP3/Vorbis decoders already apply packet trims. Opus
            // emits the full packet, including the Ogg pre-skip and tail padding.
            let trim = if self.opus {
                (
                    packet.trim_start.get() as usize,
                    packet.trim_end.get() as usize,
                )
            } else {
                (0, 0)
            };
            let range = super::dsp::mixer::trim_range(audio.frames(), trim.0, trim.1);
            if self.skip_opus_lead {
                self.skip = usize::from(self.opus_pre_skip).saturating_sub(trim.0);
                self.skip_opus_lead = false;
            }
            let skip = self.skip.min(range.len());
            self.skip -= skip;
            let begin = (range.start + skip) * channels.count();
            let end = range.end * channels.count();
            if begin == end {
                continue;
            }
            self.frames.clear();
            downmix(&self.samples[begin..end], channels, &mut self.frames);
            return Ok(Some((rate, &self.frames)));
        }
    }
}

fn recover(errors: &mut usize) -> bool {
    *errors += 1;
    *errors <= 8
}

fn downmix(samples: &[f32], channels: &Channels, frames: &mut Vec<Stereo>) {
    let count = channels.count();
    let weights: Vec<Stereo> = match channels {
        Channels::Positioned(positions) if count > 2 => positions
            .iter()
            .map(|pos| {
                use Position as P;
                let side = std::f32::consts::FRAC_1_SQRT_2;
                match pos {
                    P::FRONT_LEFT => [1., 0.],
                    P::FRONT_RIGHT => [0., 1.],
                    P::SIDE_LEFT | P::REAR_LEFT | P::FRONT_LEFT_CENTER => [side, 0.],
                    P::SIDE_RIGHT | P::REAR_RIGHT | P::FRONT_RIGHT_CENTER => [0., side],
                    P::FRONT_CENTER => [side, side],
                    _ => [0.5, 0.5],
                }
            })
            .collect(),
        _ => (0..count)
            .map(|i| match i {
                0 => [1., 0.],
                1 => [0., 1.],
                _ => [0.5, 0.5],
            })
            .collect(),
    };
    for input in samples.chunks_exact(count) {
        let mut stereo = [0.; 2];
        if count == 1 {
            stereo = [input[0]; 2];
        } else {
            for (&sample, weight) in input.iter().zip(&weights) {
                stereo[0] += sample * weight[0];
                stereo[1] += sample * weight[1];
            }
        }
        frames.push(stereo.map(|s| if s.is_finite() { s.clamp(-8., 8.) } else { 0. }));
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use std::io::Cursor;

    pub fn wav(frames: usize, rate: u32) -> Vec<u8> {
        let len = (frames * 2) as u32;
        let mut bytes = b"RIFF".to_vec();
        bytes.extend((len + 36).to_le_bytes());
        bytes.extend(b"WAVEfmt ");
        bytes.extend(16u32.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(rate.to_le_bytes());
        bytes.extend((rate * 2).to_le_bytes());
        bytes.extend(2u16.to_le_bytes());
        bytes.extend(16u16.to_le_bytes());
        bytes.extend(b"data");
        bytes.extend(len.to_le_bytes());
        for i in 0..frames {
            bytes.extend(((i % 16000) as i16).to_le_bytes());
        }
        bytes
    }

    #[test]
    fn mono_wav_and_accurate_seek() {
        let mut decoder = Decoder::open(Cursor::new(wav(48000, 48000))).unwrap();
        assert_eq!(decoder.duration, Some(1.));
        decoder.seek(0.25).unwrap();
        let (rate, frames) = decoder.next().unwrap().unwrap();
        assert_eq!(rate, 48000);
        assert_eq!(frames[0], [12000. / 32768.; 2]);
    }

    #[test]
    fn damaged_mp3_frame_is_skipped_and_decoder_recovers() {
        // MPEG-1 Layer III, 128 kbps, 44.1 kHz. Invalid side information
        // in one frame, followed by valid empty granules.
        let mut data = Vec::new();
        for i in 0..6 {
            let mut frame = [0u8; 417];
            frame[..4].copy_from_slice(&[0xff, 0xfb, 0x90, 0x00]);
            if i == 2 {
                frame[4..36].fill(0xff);
            }
            data.extend(frame);
        }
        let mut decoder = Decoder::open(Cursor::new(data)).unwrap();
        let mut decoded = 0;
        while let Some((_, block)) = decoder.next().unwrap() {
            decoded += block.len();
        }
        assert_eq!(decoded, 5 * 1152);
    }

    #[test]
    fn opus_preskip_and_padding_are_applied_once() {
        use symphonia::core::{checksum::Crc32, io::Monitor};
        fn page(index: u32, flags: u8, granule: u64, packet: &[u8]) -> Vec<u8> {
            let mut data = b"OggS\0".to_vec();
            data.push(flags);
            data.extend(granule.to_le_bytes());
            data.extend(1u32.to_le_bytes());
            data.extend(index.to_le_bytes());
            data.extend([0; 4]);
            data.extend([1, packet.len() as u8]);
            data.extend(packet);
            let mut crc = Crc32::new(0);
            crc.process_buf_bytes(&data);
            data[22..26].copy_from_slice(&crc.crc().to_le_bytes());
            data
        }
        let mut head = b"OpusHead\x01\x02".to_vec();
        head.extend(312u16.to_le_bytes());
        head.extend(48000u32.to_le_bytes());
        head.extend([0; 3]);
        let mut data = page(0, 2, 0, &head);
        data.extend(page(1, 0, 0, b"OpusTags\0\0\0\0\0\0\0\0"));
        data.extend(page(2, 0, 960, &[0xf8, 0xff, 0xfe]));
        data.extend(page(3, 4, 1800, &[0xf8, 0xff, 0xfe]));
        let mut decoder = Decoder::open(Cursor::new(data)).unwrap();
        assert_eq!(decoder.opus_pre_skip, 312);
        let mut frames = 0;
        while let Some((_, block)) = decoder.next().unwrap() {
            frames += block.len();
        }
        assert_eq!(frames, 1800 - 312);
    }

    #[test]
    fn center_and_surround_downmix() {
        let mut out = Vec::new();
        downmix(
            &[0., 0., 1., 0., 0., 0., 0., 0., 0., 0., 1., 0.],
            &Channels::Positioned(Position::from_wave_channel_count(6).unwrap()),
            &mut out,
        );
        assert_eq!(out[0][0], out[0][1]);
        assert!(out[0][0] > 0.7);
        assert!(out[1][0] > 0.7 && out[1][1] == 0.);
    }
}
