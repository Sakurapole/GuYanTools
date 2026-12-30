use super::super::Stereo;

pub fn process(frame: Stereo, amount: f32) -> Stereo {
    if amount == 0. {
        return frame;
    }
    let drive = 1. + 8. * amount;
    let compensation = 1. / drive.sqrt();
    frame.map(|x| x + amount * ((x * drive).tanh() * compensation - x))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn soft_saturation_adds_third_harmonic() {
        let mut third = 0.;
        for n in 0..480 {
            let phase = std::f32::consts::TAU * n as f32 / 480.;
            let y = process([phase.sin(); 2], 1.)[0];
            assert!(y.abs() < 1.);
            third += y * (3. * phase).sin();
        }
        assert!(third.abs() / 480. > 0.03);
        assert!(process([0.2; 2], 1.)[0] < process([0.3; 2], 1.)[0]);
    }
}
