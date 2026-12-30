use super::super::Stereo;
use super::filter::Filter;
use biquad::Type;

pub(super) struct Noise(u32);
impl Noise {
    pub fn new(seed: u32) -> Self {
        Self(seed)
    }
    pub fn next(&mut self) -> f32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        x as i32 as f32 / 2147483648.
    }
}

pub(super) struct Vinyl {
    rng: Noise,
    pink: [f32; 3],
    pulse: f32,
    band: Filter,
    envelope: f32,
    step: f32,
    probability: f32,
}

impl Vinyl {
    pub fn new(rate: u32) -> Self {
        let mut band = Filter::new();
        band.set(rate, 2000., Type::BandPass, 0.55, true);
        Self {
            rng: Noise::new(0x12c734),
            pink: [0.; 3],
            pulse: 0.,
            band,
            envelope: 0.,
            step: 100. / rate as f32,
            probability: 8. / rate as f32,
        }
    }

    pub fn process(&mut self, frame: Stereo, amount: f32, active: bool) -> Stereo {
        self.envelope = if active {
            (self.envelope + self.step).min(1.)
        } else {
            (self.envelope - self.step).max(0.)
        };
        if self.envelope == 0. || amount == 0. {
            return frame;
        }
        let white = self.rng.next();
        for (state, decay) in self.pink.iter_mut().zip([0.997, 0.97, 0.7]) {
            *state = decay * *state + (1. - decay).sqrt() * white;
        }
        if active && self.rng.next().abs() < self.probability {
            self.pulse = self.rng.next() * 0.12;
        }
        self.pulse *= 0.88;
        let noise = self.pink.iter().sum::<f32>() * 0.007 + self.pulse;
        let shaped = self.band.process([noise; 2])[0] * self.envelope * amount;
        frame.map(|x| x + shaped)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fades_to_exact_silence_when_paused_or_idle() {
        let mut vinyl = Vinyl::new(48000);
        assert_eq!(vinyl.process([0.; 2], 1., false), [0.; 2]);
        for _ in 0..2 {
            let mut energy = 0.;
            for _ in 0..2000 {
                energy += vinyl.process([0.; 2], 1., true)[0].abs();
            }
            assert!(energy > 0.);
            for _ in 0..500 {
                vinyl.process([0.; 2], 1., false);
            }
            assert_eq!(vinyl.process([0.; 2], 1., false), [0.; 2]);
        }
    }
}
