use super::super::Stereo;

struct Delay {
    data: Vec<f32>,
    index: usize,
    damped: f32,
}

impl Delay {
    fn new(length: usize, rate: u32) -> Self {
        Self {
            data: vec![0.; (length * rate as usize / 44100).max(1)],
            index: 0,
            damped: 0.,
        }
    }

    fn exchange(&mut self, value: f32) {
        self.data[self.index] = value;
        self.index = (self.index + 1) % self.data.len();
    }

    fn comb(&mut self, input: f32, feedback: f32, damping: f32) -> f32 {
        let delayed = self.data[self.index];
        self.damped = delayed * (1. - damping) + self.damped * damping;
        self.exchange(input + self.damped * feedback);
        delayed
    }

    fn allpass(&mut self, input: f32) -> f32 {
        let value = self.data[self.index];
        self.exchange(input + value * 0.5);
        value - input
    }
}

struct Room {
    combs: [Delay; 4],
    allpass: [Delay; 2],
}

pub(super) struct Reverb([Room; 2]);

impl Reverb {
    pub fn new(rate: u32) -> Self {
        Self(std::array::from_fn(|ch| {
            let delay = |length| Delay::new(length + 23 * ch, rate);
            Room {
                combs: [1116, 1188, 1356, 1422].map(delay),
                allpass: [556, 441].map(delay),
            }
        }))
    }

    pub fn process(&mut self, frame: Stereo, amount: f32) -> Stereo {
        if amount == 0. {
            return frame;
        }
        let input = (frame[0] + frame[1]) * 0.08;
        let mut result = frame;
        for (sample, room) in result.iter_mut().zip(&mut self.0) {
            let mut wet = 0.;
            for comb in &mut room.combs {
                wet += comb.comb(input, 0.46 + 0.42 * amount, 0.6 - 0.35 * amount);
            }
            for allpass in &mut room.allpass {
                wet = allpass.allpass(wet);
            }
            *sample += (wet - *sample * 0.4) * amount;
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stereo_impulse_tail_decays() {
        let mut reverb = Reverb::new(48000);
        reverb.process([1.; 2], 0.7);
        let mut energy = [0.; 3];
        let mut stereo = false;
        for window in &mut energy {
            for _ in 0..24000 {
                let [left, right] = reverb.process([0.; 2], 0.7);
                stereo |= left != right;
                *window += left * left;
            }
        }
        assert!(stereo && energy[0] > energy[1] && energy[1] > energy[2] && energy[2] > 0.);
    }
}
