use super::super::Stereo;

pub fn process([left, right]: Stereo, width: f32) -> Stereo {
    if width == 1. {
        return [left, right];
    }
    let mid = (left + right) * 0.5;
    let side = (left - right) * 0.5 * width;
    [mid + side, mid - side]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mid_side_matrix() {
        let input = [0.75, 0.25];
        assert_eq!(process(input, 0.), [0.5; 2]);
        assert_eq!(process(input, 1.), input);
        assert_eq!(process(input, 2.), [1., 0.]);
    }
}
