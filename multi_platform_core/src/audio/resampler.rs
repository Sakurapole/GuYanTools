use super::{AudioErrorCode, AudioResult, Stereo};
use rubato::audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Async, FixedAsync, Indexing, Resampler, SincInterpolationParameters, WindowFunction};

const BLOCK: usize = 512;
const ERROR: AudioErrorCode = AudioErrorCode::PlaybackDecodeError;

pub struct StereoResampler {
    sinc: Option<Async<f32>>,
    input: Vec<f32>,
    output: Vec<f32>,
    frames: Vec<Stereo>,
    delay: usize,
    received: usize,
    emitted: usize,
    ratio: f64,
}

impl StereoResampler {
    pub fn new(source: u32, target: u32) -> AudioResult<Self> {
        if source == 0 || target == 0 {
            return Err(ERROR);
        }
        let ratio = target as f64 / source as f64;
        if !(1. / 64. ..=64.).contains(&ratio) {
            return Err(ERROR);
        }
        let sinc = if source == target {
            None
        } else {
            let params = SincInterpolationParameters::new(192, WindowFunction::BlackmanHarris2);
            Some(
                Async::new_sinc(ratio, 1., &params, BLOCK, 2, FixedAsync::Input)
                    .map_err(|_| ERROR)?,
            )
        };
        let capacity = sinc.as_ref().map_or(0, Resampler::output_frames_max);
        let delay = sinc.as_ref().map_or(0, Resampler::output_delay);
        Ok(Self {
            sinc,
            ratio,
            delay,
            received: 0,
            emitted: 0,
            input: Vec::with_capacity(BLOCK * 2),
            output: vec![0.; capacity * 2],
            frames: Vec::with_capacity(capacity),
        })
    }

    pub fn reset(&mut self) {
        if let Some(sinc) = &mut self.sinc {
            sinc.reset();
            self.delay = sinc.output_delay();
        }
        self.input.clear();
        self.received = 0;
        self.emitted = 0;
    }

    pub fn process<'a>(&'a mut self, mut frames: &'a [Stereo]) -> AudioResult<&'a [Stereo]> {
        if self.sinc.is_none() {
            return Ok(frames);
        }
        self.frames.clear();
        self.received += frames.len();
        while !frames.is_empty() {
            let len = (BLOCK - self.input.len() / 2).min(frames.len());
            self.input.extend_from_slice(frames[..len].as_flattened());
            frames = &frames[len..];
            if self.input.len() == BLOCK * 2 {
                self.convert()?;
            }
        }
        Ok(&self.frames)
    }

    fn convert(&mut self) -> AudioResult<()> {
        let sinc = self.sinc.as_mut().ok_or(ERROR)?;
        let len = self.input.len() / 2;
        let input = InterleavedSlice::new(&self.input, 2, len).map_err(|_| ERROR)?;
        let capacity = self.output.len() / 2;
        let mut output =
            InterleavedSlice::new_mut(&mut self.output, 2, capacity).map_err(|_| ERROR)?;
        let (_, count) = sinc
            .process_into_buffer(&input, &mut output, Some(&Indexing::new().partial_len(len)))
            .map_err(|_| ERROR)?;
        let skip = count.min(self.delay);
        self.delay -= skip;
        let expected = (self.received as f64 * self.ratio).round() as usize;
        let emit = (count - skip).min(expected.saturating_sub(self.emitted));
        for pair in self.output[skip * 2..(skip + emit) * 2].chunks_exact(2) {
            self.frames.push([pair[0], pair[1]]);
        }
        self.emitted += emit;
        self.input.clear();
        Ok(())
    }

    pub fn finish(&mut self) -> AudioResult<&[Stereo]> {
        self.frames.clear();
        let expected = (self.received as f64 * self.ratio).round() as usize;
        // A partial block and the sinc tail can require an extra conversion.
        // Bound the flush even if the backend fails to advance.
        for _ in 0..3 {
            if self.emitted >= expected {
                return Ok(&self.frames);
            }
            self.convert()?;
        }
        if self.emitted < expected {
            return Err(ERROR);
        }
        Ok(&self.frames)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transparent_same_rate() {
        let mut r = StereoResampler::new(48000, 48000).unwrap();
        let input = [[0.5, -0.25]; 32];
        assert_eq!(r.process(&input).unwrap().as_ptr(), input.as_ptr());
    }

    #[test]
    fn sinc_length_amplitude_and_reset() {
        for (src, dst) in [(44100, 48000), (96000, 44100)] {
            let mut r = StereoResampler::new(src, dst).unwrap();
            let signal: Vec<_> = (0..src / 10)
                .map(|i| {
                    let s = (std::f32::consts::TAU * 1000. * i as f32 / src as f32).sin();
                    [s, -s]
                })
                .collect();
            let mut result = Vec::new();
            for block in signal.chunks(137) {
                result.extend_from_slice(r.process(block).unwrap());
            }
            result.extend_from_slice(r.finish().unwrap());
            assert_eq!(result.len(), dst as usize / 10);
            // Rubato reports an integer delay. The first output sample can
            // therefore differ by up to one sample of fractional phase.
            let step = std::f32::consts::TAU * 1000. / dst as f32;
            let error = result
                .iter()
                .enumerate()
                .skip(200)
                .take(1000)
                .map(|(i, frame)| (frame[0] - (step * i as f32).sin()).abs())
                .fold(0f32, f32::max);
            assert!(error <= step + 0.005, "{src} -> {dst}: {error}");
            assert!(result
                .iter()
                .all(|frame| (frame[0] + frame[1]).abs() < 0.0001));
            r.reset();
            assert!(r
                .process(&[[0.; 2]; 1024])
                .unwrap()
                .iter()
                .all(|x| *x == [0.; 2]));
        }
    }
}
