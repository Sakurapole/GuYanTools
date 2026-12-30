use super::{super::Stereo, vinyl_noise::Noise};

pub(super) struct Bitcrusher {
    held: Stereo,
    remaining: u32,
    noise: Noise,
}

impl Bitcrusher {
    pub fn new() -> Self {
        Self {
            held: [0.; 2],
            remaining: 0,
            noise: Noise::new(0x332211),
        }
    }
    pub fn process(&mut self, frame: Stereo, amount: f32, active: bool) -> Stereo {
        if !active || amount == 0. {
            self.remaining = 0;
            self.held = [0.; 2];
            return frame;
        }
        if self.remaining == 0 {
            let bits = 16 - (amount * 12.).round() as u32;
            let scale = (1u32 << (bits - 1)) as f32;
            self.held = frame.map(|s| (s * scale + self.noise.next() * 0.15).round() / scale);
            self.remaining = 1 + (15. * amount).round() as u32;
        }
        self.remaining -= 1;
        self.held
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_quantization_noise_or_held_samples_on_silence() {
        let mut fx = Bitcrusher::new();
        assert_eq!(fx.process([0.51; 2], 1., true), [0.5; 2]);
        assert_eq!(fx.process([0.1; 2], 1., true), [0.5; 2]);
        assert_eq!(fx.process([0.; 2], 1., false), [0.; 2]);
        assert_eq!(fx.process([0.1; 2], 1., true), [0.125; 2]);
    }
}
