use super::super::Stereo;
use std::ops::Range;

pub fn trim_range(frames: usize, delay: usize, padding: usize) -> Range<usize> {
    let start = delay.min(frames);
    start..frames.saturating_sub(padding).max(start)
}

pub fn crossfade(a: Stereo, b: Stereo, fraction: f32) -> Stereo {
    let (next, current) = (fraction.clamp(0., 1.) * std::f32::consts::FRAC_PI_2).sin_cos();
    std::array::from_fn(|ch| a[ch] * current + b[ch] * next)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn trim_and_join_without_extra_frames() {
        let first = [0, 1, 2, 0];
        let second = [0, 3, 4, 0, 0];
        let result: Vec<_> = first[trim_range(4, 1, 1)]
            .iter()
            .chain(&second[trim_range(5, 1, 2)])
            .copied()
            .collect();
        assert_eq!(result, [1, 2, 3, 4]);
        assert!(trim_range(1, 32, 4).is_empty());
    }

    #[test]
    fn constant_power() {
        for i in 0..=1000 {
            let [l, r] = crossfade([1., 0.], [0., 1.], i as f32 / 1000.);
            assert!((l * l + r * r - 1.).abs() < 0.000001);
        }
    }
}
