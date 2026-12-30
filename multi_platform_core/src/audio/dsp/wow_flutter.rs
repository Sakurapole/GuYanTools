use super::super::Stereo;

pub(super) struct WowFlutter {
    delay: Vec<Stereo>,
    index: usize,
    phase: f32,
    rate: f32,
}

impl WowFlutter {
    pub fn new(rate: u32) -> Self {
        Self {
            delay: vec![[0.; 2]; (rate as f32 * 0.03).ceil() as usize + 2],
            index: 0,
            phase: 0.,
            rate: rate as f32,
        }
    }

    pub fn process(&mut self, frame: Stereo, amount: f32) -> Stereo {
        self.delay[self.index] = frame;
        let lfo = 0.85 * self.phase.sin() + 0.15 * (12. * self.phase).sin();
        self.phase = (self.phase + std::f32::consts::PI / self.rate) % std::f32::consts::TAU;
        let delay = (1. + lfo) * 0.015 * self.rate * amount;
        let len = self.delay.len();
        let i = (self.index + len - delay as usize) % len;
        let a = self.delay[i];
        let b = self.delay[(i + len - 1) % len];
        self.index = (self.index + 1) % len;
        std::array::from_fn(|ch| a[ch] + (b[ch] - a[ch]) * delay.fract())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn modulated_delay_interpolates_and_wraps() {
        let mut effect = WowFlutter::new(48000);
        let mut changed = false;
        for i in 0..48000 {
            let frame = [(i as f32 * 0.1).sin(); 2];
            let out = effect.process(frame, 1.);
            assert!(out[0].abs() <= 1.);
            changed |= i > 1500 && (frame[0] - out[0]).abs() > 0.5;
        }
        assert!(changed);
        assert_eq!(effect.process([0.1; 2], 0.), [0.1; 2]);
    }
}
