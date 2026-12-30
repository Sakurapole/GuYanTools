mod bitcrusher;
mod compressor;
mod eq;
mod filter;
pub mod limiter;
pub mod mixer;
pub mod presets;
pub mod replay_gain;
mod reverb;
mod saturation;
mod stereo_width;
mod vinyl_noise;
mod wow_flutter;

use super::{DspConfig, ReplayGainInfo, Stereo};
use bitcrusher::Bitcrusher;
use compressor::Compressor;
use eq::Eq;
use filter::Cutoffs;
use reverb::Reverb;
use vinyl_noise::Vinyl;
use wow_flutter::WowFlutter;

pub struct DspChain {
    rate: u32,
    eq: Eq,
    cutoffs: Cutoffs,
    bitcrusher: Bitcrusher,
    wow: WowFlutter,
    vinyl: Vinyl,
    reverb: Reverb,
    compressor: Compressor,
    mix: f32,
    target_mix: f32,
    gain: f32,
    target_gain: f32,
    parameters: [f32; 6],
    target: [f32; 6],
    remaining: u32,
    active_frames: u32,
}

impl DspChain {
    pub fn new(rate: u32, config: &DspConfig, replay: ReplayGainInfo) -> Self {
        let mut chain = Self {
            rate,
            eq: Eq::new(),
            cutoffs: Cutoffs::new(),
            bitcrusher: Bitcrusher::new(),
            wow: WowFlutter::new(rate),
            vinyl: Vinyl::new(rate),
            reverb: Reverb::new(rate),
            compressor: Compressor::new(),
            mix: 0.,
            target_mix: 0.,
            gain: 1.,
            target_gain: 1.,
            parameters: [0.; 6],
            target: [0.; 6],
            remaining: 0,
            active_frames: 0,
        };
        chain.update(config, replay);
        chain.gain = chain.target_gain;
        chain.parameters = chain.target;
        chain
    }

    pub fn update(&mut self, config: &DspConfig, replay: ReplayGainInfo) {
        let fx = config.effects_config;
        let e = fx.effects;
        self.eq.set(self.rate, fx.eq_bands);
        self.cutoffs.set(self.rate, e.high_pass_hz, e.low_pass_hz);
        self.compressor.set(self.rate, e.compressor / 100.);
        self.target_gain = replay_gain::gain(config, replay);
        self.target_mix = if fx.enabled { 1. } else { 0. };
        self.target = [
            e.saturation,
            e.bitcrush,
            e.wow_flutter,
            e.vinyl_noise,
            e.stereo_width,
            e.reverb,
        ]
        .map(|x| x / 100.);
        self.remaining = (self.rate / 100).max(1);
    }

    pub fn process(&mut self, frame: Stereo, playing: bool) -> Stereo {
        if self.remaining > 0 {
            let step = 1. / self.remaining as f32;
            self.mix += (self.target_mix - self.mix) * step;
            self.gain += (self.target_gain - self.gain) * step;
            for (p, t) in self.parameters.iter_mut().zip(self.target) {
                *p += (t - *p) * step;
            }
            self.remaining -= 1;
            if self.remaining == 0 {
                self.mix = self.target_mix;
                self.gain = self.target_gain;
                self.parameters = self.target;
            }
        }
        let dry = frame.map(|s| s * self.gain);
        if self.mix == 0. {
            return dry;
        }
        let [saturation, bitcrush, wow, vinyl, width, reverb] = self.parameters;
        if playing && dry.iter().any(|v| v.abs() > 0.0001) {
            self.active_frames = self.rate / 100;
        } else {
            self.active_frames = self.active_frames.saturating_sub(1);
        }
        let active = playing && self.active_frames > 0;
        let wet = self.eq.process(dry);
        let wet = self.cutoffs.process(wet);
        let wet = saturation::process(wet, saturation);
        let wet = self.bitcrusher.process(wet, bitcrush, active);
        let wet = self.wow.process(wet, wow);
        let wet = self.vinyl.process(wet, vinyl, active);
        let wet = stereo_width::process(wet, width);
        let wet = self.reverb.process(wet, reverb);
        let wet = self.compressor.process(wet);
        std::array::from_fn(|i| dry[i] + self.mix * (wet[i] - dry[i]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::{AudioEffectPresetId, ReplayGainMode};

    pub fn response(freq: f64, mut process: impl FnMut(Stereo) -> Stereo) -> f32 {
        let mut sum = 0.;
        for n in 0..96000 {
            let input = (std::f64::consts::TAU * n as f64 * freq / 48000.).sin() as f32;
            let output = process([input; 2]);
            if n >= 48000 {
                sum += output[0] * output[0];
            }
        }
        10. * (sum / 24000.).log10()
    }

    #[test]
    fn smooth_bypass_preserves_replay_gain() {
        let mut cfg = DspConfig {
            replay_gain_mode: ReplayGainMode::Track,
            preamp_db: -6.,
            ..Default::default()
        };
        cfg.effects_config.enabled = true;
        cfg.effects_config.select(AudioEffectPresetId::Radio);
        let mut chain = DspChain::new(48000, &cfg, Default::default());
        for _ in 0..2000 {
            chain.process([0.2; 2], true);
        }
        cfg.effects_config.enabled = false;
        chain.update(&cfg, Default::default());
        let original = 0.2 * 10f32.powf(-6. / 20.);
        let mut last = chain.process([0.2; 2], true)[0];
        assert!((last - original).abs() > 0.01);
        for _ in 1..480 {
            let sample = chain.process([0.2; 2], true)[0];
            assert!((sample - last).abs() < 0.001);
            last = sample;
        }
        assert_eq!(chain.process([0.2; 2], true), [original; 2]);
    }

    #[test]
    fn noise_effects_are_silent_on_idle_and_stop() {
        let mut cfg = DspConfig::default();
        cfg.effects_config.enabled = true;
        cfg.effects_config.effects.bitcrush = 100.;
        cfg.effects_config.effects.vinyl_noise = 100.;
        let mut chain = DspChain::new(48000, &cfg, Default::default());
        for _ in 0..1000 {
            assert_eq!(chain.process([0.; 2], true), [0.; 2]);
        }
        for _ in 0..1000 {
            chain.process([0.5; 2], true);
        }
        for _ in 0..1000 {
            chain.process([0.; 2], false);
        }
        assert_eq!(chain.process([0.; 2], false), [0.; 2]);
    }
}
