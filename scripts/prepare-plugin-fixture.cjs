const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../desktop/src/main/plugin-host/fixtures/valid');
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.copyFileSync(path.join(root, 'worker.js'), path.join(root, 'dist', 'worker.js'));
