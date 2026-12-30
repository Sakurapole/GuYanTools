use super::super::*;

impl AudioEffectPresetId {
    pub fn snapshot(self, custom: &CustomPresets) -> AudioEffectSnapshot {
        use AudioEffectPresetId::*;
        let mut effects = AudioEffectsChain::default();
        let eq_bands = match self {
            Flat => [0.; 10],
            Lofi => {
                effects.high_pass_hz = 90.;
                effects.low_pass_hz = 4500.;
                effects.saturation = 18.;
                effects.bitcrush = 12.;
                effects.wow_flutter = 25.;
                effects.vinyl_noise = 22.;
                effects.compressor = 20.;
                [2., 1.5, 1., 0., -1., -1.5, -2., -3., -4., -5.]
            }
            Radio => {
                effects.high_pass_hz = 320.;
                effects.low_pass_hz = 3400.;
                effects.saturation = 22.;
                effects.stereo_width = 30.;
                effects.compressor = 35.;
                [-8., -6., -3., 1., 3., 4., 3., 0., -5., -8.]
            }
            Hall => {
                effects.stereo_width = 125.;
                effects.reverb = 48.;
                effects.compressor = 10.;
                [2., 1.5, 0.5, 0., 0., 0., 0.5, 1., 1.5, 2.]
            }
            Vocal => {
                effects.high_pass_hz = 80.;
                effects.compressor = 25.;
                effects.reverb = 10.;
                [-2., -1., 0., 1.5, 2.5, 3., 2.5, 1.5, 0., -1.]
            }
            BassBoost => {
                effects.saturation = 12.;
                effects.compressor = 15.;
                [6., 5., 3.5, 1.5, 0., 0., 0., 0.5, 1., 1.]
            }
            Custom1 => return custom.custom_1,
            Custom2 => return custom.custom_2,
        };
        AudioEffectSnapshot { eq_bands, effects }
    }
}

fn clamp(value: f32, min: f32, max: f32, default: f32) -> f32 {
    if value.is_finite() {
        value.clamp(min, max)
    } else {
        default
    }
}

impl AudioEffectSnapshot {
    fn normalize(&mut self) {
        for db in &mut self.eq_bands {
            *db = (clamp(*db, -12., 12., 0.) * 2.).round() / 2.;
        }
        let e = &mut self.effects;
        e.high_pass_hz = clamp(e.high_pass_hz, 20., 2000., 20.);
        e.low_pass_hz = clamp(e.low_pass_hz, 500., 20000., 20000.);
        e.stereo_width = clamp(e.stereo_width, 0., 200., 100.);
        for value in [
            &mut e.saturation,
            &mut e.bitcrush,
            &mut e.wow_flutter,
            &mut e.vinyl_noise,
            &mut e.reverb,
            &mut e.compressor,
        ] {
            *value = clamp(*value, 0., 100., 0.);
        }
    }
}

impl AudioEffectsConfig {
    pub fn select(&mut self, preset: AudioEffectPresetId) {
        self.active_preset = preset;
        let snapshot = preset.snapshot(&self.custom_presets);
        self.eq_bands = snapshot.eq_bands;
        self.effects = snapshot.effects;
    }
}

impl DspConfig {
    pub fn normalize(&mut self) {
        self.preamp_db = clamp(self.preamp_db, -12., 12., 0.);
        self.crossfade_sec = clamp(self.crossfade_sec, 0., 12., 0.);
        let fx = &mut self.effects_config;
        fx.custom_presets.custom_1.normalize();
        fx.custom_presets.custom_2.normalize();
        let mut current = AudioEffectSnapshot {
            eq_bands: fx.eq_bands,
            effects: fx.effects,
        };
        current.normalize();
        fx.eq_bands = current.eq_bands;
        fx.effects = current.effects;
        match fx.active_preset {
            AudioEffectPresetId::Custom1 => fx.custom_presets.custom_1 = current,
            AudioEffectPresetId::Custom2 => fx.custom_presets.custom_2 = current,
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn independent_presets_and_clamped_round_trip() {
        use AudioEffectPresetId::*;
        let mut cfg = DspConfig::default();
        for id in [Flat, Lofi, Radio, Hall, Vocal, BassBoost, Custom1, Custom2] {
            cfg.effects_config.select(id);
            assert_eq!(
                cfg.effects_config.eq_bands,
                id.snapshot(&Default::default()).eq_bands
            );
        }
        cfg.preamp_db = -20.;
        cfg.crossfade_sec = 13.;
        cfg.effects_config.eq_bands = [13.; 10];
        cfg.effects_config.effects.stereo_width = -1.;
        cfg.normalize();
        let mut restored: DspConfig =
            serde_json::from_str(&serde_json::to_string(&cfg).unwrap()).unwrap();
        assert_eq!(restored, cfg);
        restored.effects_config.select(Custom1);
        assert_eq!(restored.effects_config.eq_bands, [0.; 10]);
        restored.effects_config.select(Custom2);
        assert_eq!(restored.effects_config.eq_bands, [12.; 10]);
        assert_eq!(restored.effects_config.effects.stereo_width, 0.);
        assert_eq!((restored.preamp_db, restored.crossfade_sec), (-12., 12.));
    }
}
