use super::super::{DspConfig, ReplayGainInfo, ReplayGainMode};

pub fn gain(config: &DspConfig, info: ReplayGainInfo) -> f32 {
    let (db, peak) = match config.replay_gain_mode {
        ReplayGainMode::Off => return 1.,
        ReplayGainMode::Track => (info.track_gain, info.track_peak),
        ReplayGainMode::Album => (info.album_gain, info.album_peak),
    };
    let linear = 10f32.powf((db.unwrap_or_default().clamp(-60., 60.) + config.preamp_db) / 20.);
    match peak.filter(|peak| *peak > 0.) {
        Some(peak) => linear.min(1. / peak),
        None => linear,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn peak_protection() {
        let mut cfg = DspConfig {
            preamp_db: 6.,
            ..Default::default()
        };
        let info = ReplayGainInfo {
            track_gain: Some(3.),
            track_peak: Some(0.5),
            album_gain: Some(-6.),
            ..Default::default()
        };
        assert_eq!(gain(&cfg, info), 1.);
        cfg.replay_gain_mode = ReplayGainMode::Track;
        assert_eq!(gain(&cfg, info), 2.);
        cfg.replay_gain_mode = ReplayGainMode::Album;
        assert_eq!(gain(&cfg, info), 1.);
    }
}
