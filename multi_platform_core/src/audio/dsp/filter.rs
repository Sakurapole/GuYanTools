use super::super::Stereo;
use biquad::{Biquad, Coefficients, DirectForm2Transposed, ToHertz, Type, Q_BUTTERWORTH_F64};

const IDENTITY: Coefficients<f64> = Coefficients {
    a1: 0.,
    a2: 0.,
    b0: 1.,
    b1: 0.,
    b2: 0.,
};

pub(super) struct Filter {
    channels: [DirectForm2Transposed<f64>; 2],
    current: Coefficients<f64>,
    target: Coefficients<f64>,
    remaining: u32,
    bypass: bool,
}

impl Filter {
    pub fn new() -> Self {
        Self {
            channels: std::array::from_fn(|_| DirectForm2Transposed::<f64>::new(IDENTITY)),
            current: IDENTITY,
            target: IDENTITY,
            remaining: 0,
            bypass: true,
        }
    }

    pub fn set(&mut self, rate: u32, hz: f64, kind: Type<f64>, q: f64, active: bool) {
        self.target = if active && hz < rate as f64 * 0.49 {
            Coefficients::<f64>::from_params(kind, (rate as f64).hz(), hz.hz(), q)
                .unwrap_or(IDENTITY)
        } else {
            IDENTITY
        };
        self.remaining = (rate / 100).max(1);
        self.bypass = false;
    }

    pub fn process(&mut self, mut frame: Stereo) -> Stereo {
        if self.bypass {
            return frame;
        }
        if self.remaining != 0 {
            let step = 1. / self.remaining as f64;
            let c = &mut self.current;
            let t = &self.target;
            c.a1 += (t.a1 - c.a1) * step;
            c.a2 += (t.a2 - c.a2) * step;
            c.b0 += (t.b0 - c.b0) * step;
            c.b1 += (t.b1 - c.b1) * step;
            c.b2 += (t.b2 - c.b2) * step;
            self.remaining -= 1;
            for channel in &mut self.channels {
                channel.update_coefficients(*c);
            }
            if self.remaining == 0 && self.target.b0 == 1. && self.target.a1 == 0. {
                self.bypass = true;
                for channel in &mut self.channels {
                    channel.s1 = 0.;
                    channel.s2 = 0.;
                }
                return frame;
            }
        }
        for (sample, filter) in frame.iter_mut().zip(&mut self.channels) {
            *sample = filter.run(*sample as f64) as f32;
        }
        frame
    }
}

pub(super) struct Cutoffs {
    high: Filter,
    low: Filter,
}

impl Cutoffs {
    pub fn new() -> Self {
        Self {
            high: Filter::new(),
            low: Filter::new(),
        }
    }
    pub fn set(&mut self, rate: u32, high: f32, low: f32) {
        self.high.set(
            rate,
            high as f64,
            Type::HighPass,
            Q_BUTTERWORTH_F64,
            high > 20.,
        );
        self.low.set(
            rate,
            low as f64,
            Type::LowPass,
            Q_BUTTERWORTH_F64,
            low < 20000.,
        );
    }
    pub fn process(&mut self, frame: Stereo) -> Stereo {
        self.low.process(self.high.process(frame))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn butterworth_cutoffs() {
        for (high, low) in [(1000., 20000.), (20., 1000.)] {
            let mut filters = Cutoffs::new();
            filters.set(48000, high, low);
            let db = super::super::tests::response(1000., |input| filters.process(input));
            assert!((db + 3.01).abs() < 0.05);
            let stopband = if high > 20. { 100. } else { 10000. };
            assert!(super::super::tests::response(stopband, |input| filters.process(input)) < -35.);
        }
    }
}
