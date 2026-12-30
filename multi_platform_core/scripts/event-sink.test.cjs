const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

// Exercise the real N-API handles in a separate process. A retained callback keeps Node alive.
if (process.argv[2] === 'child') {
  const core = require('..');
  const db = core.JsDatabase.newInMemory();
  const audio = new core.JsAudioEngineHost();
  const hosts = [
    new core.JsTerminalHost(),
    new core.JsMultiDeviceClipboardHost(db),
    new core.JsSshHost(db),
    new core.JsFtpHost(db),
    audio,
  ];
  for (const host of hosts) {
    host.registerEventSink(() => {});
    host.registerEventSink(() => {});
    host.unregisterEventSink();
    host.unregisterEventSink();
    host.registerEventSink(() => {});
    host.unregisterEventSink();
  }
  audio.registerChunkReader(() => {});
  audio.registerChunkReader(() => {});
  audio.unregisterChunkReader();
  audio.unregisterChunkReader();
  audio.registerChunkReader(() => {});
  audio.unregisterChunkReader();
  const config = audio.getDspConfig();
  assert.equal(config.effectsConfig.eqBands.length, 10);
  assert.equal(config.effectsConfig.effects.stereoWidth, 100);
  config.crossfadeSec = 20;
  config.effectsConfig.effects.highPassHz = -5;
  audio.setDspConfig(JSON.stringify(config));
  assert.equal(audio.getDspConfig().crossfadeSec, 12);
  assert.equal(audio.getDspConfig().effectsConfig.effects.highPassHz, 20);
  assert.throws(() => audio.startTrack(JSON.stringify({
    trackId: 'unsafe', mime: 'audio/wav', size: 12, seekable: true, initialPosition: 0,
    url: 'https://example.org/audio',
  })), /INVALID_ARGUMENT/);
  audio.registerChunkReader(() => {});
  audio.registerEventSink(() => {});
  audio.dispose();
  audio.dispose();
  console.log('sinks released');
} else {
  test('event sinks can be replaced, removed and subscribed again without blocking exit', () => {
    const result = spawnSync(process.execPath, [__filename, 'child'], {
      encoding: 'utf8', timeout: 15000, windowsHide: true,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /sinks released/);
    assert.doesNotMatch(result.stderr, /panicked|failed to delete napi ref|ThreadsafeFunction was aborted/);
  });
}
