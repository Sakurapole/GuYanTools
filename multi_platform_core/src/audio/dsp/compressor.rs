use super::super::Stereo;

pub(super) struct Compressor {
    rms_squared: f32,
    attack: f32,
    release: f32,
    threshold: f32,
    slope: f32,
    makeup: f32,
}

impl Compressor {
    pub fn new() -> Self {
        Self {
            rms_squared: 0.,
            attack: 0.,
            release: 0.,
            threshold: 0.,
            slope: 0.,
            makeup: 0.,
        }
    }

    pub fn set(&mut self, rate: u32, amount: f32) {
        let coeff = |sec: f32| 1. - (-1. / (rate as f32 * sec)).exp();
        self.attack = coeff(0.025 - amount * 0.022);
        self.release = coeff(0.3 - amount * 0.2);
        self.threshold = -24. * amount;
        self.slope = 1. - 1. / (1. + amount * 7.);
        self.makeup = -self.threshold * self.slope * 0.35;
    }

    pub fn process(&mut self, frame: Stereo) -> Stereo {
        if self.slope == 0. {
            return frame;
        }
        let power = (frame[0] * frame[0] + frame[1] * frame[1]) * 0.5;
        let coeff = if power > self.rms_squared {
            self.attack
        } else {
            self.release
        };
        self.rms_squared += (power - self.rms_squared) * coeff;
        let db = 10. * self.rms_squared.max(1e-12).log10();
        let reduction = (db - self.threshold).max(0.) * self.slope;
        let gain = 10f32.powf((self.makeup - reduction) / 20.);
        frame.map(|x| x * gain)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compresses_loud_signals() {
        let mut c = Compressor::new();
        c.set(48000, 1.);
        let mut out = [0.; 2];
        for _ in 0..48000 {
            out = c.process([0.95; 2]);
        }
        assert!(out[0] > 0. && out[0] < 0.4);
    }
}
