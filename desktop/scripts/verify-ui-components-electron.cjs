const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const desktop = path.resolve(__dirname, '..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'guyantools-ui-runtime-'));
const appMode = process.argv.includes('--app');
const child = spawn(require('electron'), [path.join(desktop, 'test/ui-components', appMode ? 'app-smoke-main.cjs' : 'electron-main.cjs'), output], {
  cwd: desktop, windowsHide: true,
  env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'ELECTRON_RUN_AS_NODE')),
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (chunk) => { log += chunk; });
child.stderr.on('data', (chunk) => { log += chunk; });
const timer = setTimeout(() => child.kill(), appMode ? 60000 : 45000);
child.on('exit', (code) => {
  clearTimeout(timer);
  const result = path.join(output, appMode ? 'app-smoke.json' : 'result.json');
  if (fs.existsSync(result)) {
    const details = JSON.parse(fs.readFileSync(result, 'utf8'));
    console.log(JSON.stringify(details.passed ? { passed: true, elements: details.elements, checks: details.checks?.length, pages: details.pages?.map((page) => ({ route: page.route, hosts: page.hosts, unhydrated: page.unhydrated, overflow: page.overflow })), themes: details.themes, errors: details.errors ?? details.rendererErrors, warnings: details.rendererWarnings } : details, null, 2));
  } else console.error(log);
  console.log(`Runtime artifacts: ${output}`);
  fs.writeFileSync(path.join(output, 'main.log'), log);
  process.exitCode = fs.existsSync(result) ? code ?? 1 : 1;
});
