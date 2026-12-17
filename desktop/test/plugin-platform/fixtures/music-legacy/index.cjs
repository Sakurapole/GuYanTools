const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Pass the test profile as tempParent to include this copy in its normal cleanup.
function createLegacyMusicFixture(dist, tempParent = os.tmpdir()) {
  const source = fs.realpathSync(dist);
  const parent = fs.realpathSync(tempParent);
  const relative = path.relative(source, parent);
  if (!relative || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..')) {
    throw new Error('The temporary profile must be outside the music dist');
  }

  const filename = 'guyantools.plugin.json';
  const manifest = JSON.parse(fs.readFileSync(path.join(source, filename), 'utf8'));
  const widget = manifest.contributes.widgets.find((item) => item.id === 'player');
  if (manifest.id !== 'guyantools.music-player' || !widget || !manifest.entry.worker) {
    throw new Error('Expected a built music-player plugin with a player widget and Worker');
  }
  // Reconstruct a complete, structurally valid pre-pool package. A missing
  // entry or a pooled/custom hybrid would only exercise manifest validation.
  delete manifest.workerRuntime;
  delete manifest.executionApiVersion;
  delete manifest.activationEvents;
  manifest.hostVersionRange = '>=1.1.0';
  manifest.runtime = 'hybrid';
  manifest.permissions = manifest.permissions.filter((key) => key !== 'media.playback');
  manifest.entry = { ui: 'dist/index.html', worker: 'dist/worker.html' };
  widget.render = 'custom';
  widget.entry = 'dist/widgets/player.html';
  delete widget.remoteUiVersion;

  const root = fs.mkdtempSync(path.join(parent, 'music-legacy-'));
  const copy = path.join(root, 'dist');
  fs.mkdirSync(path.join(copy, 'widgets'), { recursive: true });
  for (const entry of Object.values(manifest.entry)) {
    fs.writeFileSync(path.join(root, entry), '<!doctype html><title>Legacy music</title>');
  }
  for (const file of ['player.html', 'legacy-player.js']) {
    fs.copyFileSync(path.join(__dirname, file), path.join(copy, 'widgets', file));
  }
  const json = JSON.stringify(manifest, null, 2) + '\n';
  fs.writeFileSync(path.join(root, filename), json);
  fs.writeFileSync(path.join(copy, filename), json);
  return { root, manifest, widget };
}

module.exports = { createLegacyMusicFixture };
