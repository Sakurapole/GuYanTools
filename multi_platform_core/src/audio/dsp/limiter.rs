use super::super::Stereo;

pub const CEILING: f32 = 0.94406086;

pub struct Limiter {
    delay: Vec<Stereo>,
    cursor: usize,
    gain: f32,
    release: f32,
}

impl Limiter {
    pub fn new(rate: u32) -> Self {
        Self {
            delay: vec![[0.; 2]; (rate / 1000).max(1) as usize],
            cursor: 0,
            gain: 1.,
            release: 1. - (-20. / rate as f32).exp(),
        }
    }

    pub fn latency(&self) -> usize {
        self.delay.len()
    }

    pub fn reset(&mut self) {
        self.delay.fill([0.; 2]);
        self.cursor = 0;
        self.gain = 1.;
    }

    pub fn process(&mut self, frame: Stereo) -> Stereo {
        let peak = frame[0].abs().max(frame[1].abs());
        let knee = CEILING * 0.9;
        let target = if peak > knee {
            let span = CEILING - knee;
            (knee + span * ((peak - knee) / span).tanh()) / peak
        } else {
            1.
        };
        self.gain = target.min(self.gain + (1. - self.gain) * self.release);
        let delayed = std::mem::replace(&mut self.delay[self.cursor], frame);
        self.cursor = (self.cursor + 1) % self.delay.len();
        delayed.map(|x| (x * self.gain).clamp(-CEILING, CEILING))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lookahead_and_ceiling() {
        let mut limiter = Limiter::new(48000);
        let mut max = 0f32;
        for i in 0..4800 {
            let amplitude = if i % 100 == 0 { 4. } else { 0.65 };
            let output = limiter.process([amplitude, -amplitude]);
            max = max.max(output[0].abs());
            assert!(output[0].abs() <= 10f32.powf(-0.5 / 20.));
            assert_eq!(output[0], -output[1]);
        }
        assert!(max > 0.9);
    }
}
