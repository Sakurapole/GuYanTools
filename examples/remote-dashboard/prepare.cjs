// The two historical browser benchmarks require this synchronous factory and their
// original HTML fixture. It is NOT a fallback for the production pooled entry.
const fs = require('node:fs');
const path = require('node:path');
const template = require('./guyantools.plugin.json');

function prepareBrowserFixture(directory, suffix = '') {
  const panel = { ...template.contributes.widgets[0] };
  delete panel.pageId;
  const manifest = {
    ...template,
    hostVersionRange: '>=1.1.0',
    workerRuntime: 'browser',
    entry: { worker: 'dist/worker.html' },
    permissions: ['ui.contribute'],
    activationEvents: ['onWidgetVisible:panel'],
    contributes: { widgets: [panel] },
    id: template.id + suffix,
    name: template.name + suffix,
    displayName: template.displayName + suffix,
  };
  delete manifest.executionApiVersion;
  fs.mkdirSync(directory);
  for (const file of ['worker.html', 'widgets/panel.js']) {
    fs.cpSync(path.join(__dirname, 'src', file), path.join(directory, 'dist', file));
  }
  fs.writeFileSync(
    path.join(directory, 'guyantools.plugin.json'),
    JSON.stringify(manifest, null, 2)
  );
  return manifest;
}
module.exports = prepareBrowserFixture;
if (require.main === module) {
  if (!process.argv[2]) throw Error('Usage: node prepare.cjs <new-plugin-directory>');
  const directory = path.resolve(process.argv[2]);
  const dist = path.join(__dirname, 'dist');
  if (!fs.existsSync(path.join(dist, 'worker.bundle.json')))
    throw Error('Run the pooled build first');
  fs.mkdirSync(directory);
  fs.mkdirSync(path.join(directory, 'dist'));
  for (const file of ['worker.js', 'worker.bundle.json'])
    fs.copyFileSync(path.join(dist, file), path.join(directory, 'dist', file));
  fs.copyFileSync(
    path.join(dist, 'guyantools.plugin.json'),
    path.join(directory, 'guyantools.plugin.json')
  );
}
