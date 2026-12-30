use super::{super::Stereo, filter::Filter};
use biquad::Type;
pub const CENTERS: [f64; 10] = [
    31., 62., 125., 250., 500., 1000., 2000., 4000., 8000., 16000.,
];

pub(super) struct Eq([Filter; 10]);

impl Eq {
    pub fn new() -> Self {
        Self(std::array::from_fn(|_| Filter::new()))
    }
    pub fn set(&mut self, rate: u32, gains: [f32; 10]) {
        for ((filter, hz), db) in self.0.iter_mut().zip(CENTERS).zip(gains) {
            filter.set(rate, hz, Type::PeakingEQ(db as f64), 1.41, db != 0.);
        }
    }
    pub fn process(&mut self, mut frame: Stereo) -> Stereo {
        for filter in &mut self.0 {
            frame = filter.process(frame);
        }
        frame
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ten_centers_with_positive_and_negative_gain() {
        for (index, freq) in CENTERS.into_iter().enumerate() {
            for db in [-12., 6.] {
                let mut eq = Eq::new();
                let mut bands = [0.; 10];
                bands[index] = db;
                eq.set(48000, bands);
                let measured = super::super::tests::response(freq, |x| eq.process(x));
                assert!((measured - db).abs() < 0.5, "{freq} Hz: {measured}");
            }
        }
    }
}
