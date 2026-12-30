const path = require('node:path');
const { app, BrowserWindow } = require('electron');

async function run() {
  const { createServer } = await import('vite');
  const desktop = path.resolve(__dirname, '../..');
  const server = await createServer({
    configFile: false,
    root: desktop,
    server: { host: '127.0.0.1', port: 0, fs: { allow: [path.dirname(desktop)] } },
    optimizeDeps: { noDiscovery: true },
    plugins: [
      {
        name: 'remote-ui-test-page',
        configureServer({ middlewares }) {
          middlewares.use('/remote-ui-test', (_request, response) => {
            response.setHeader('content-type', 'text/html');
            response.end('<!doctype html><html><body></body></html>');
          });
        },
      },
    ],
  });
  try {
    await server.listen();
    const { port } = server.httpServer.address();
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false },
    });
    win.webContents.on('console-message', ({ level, message }) => {
      if (level === 'error') console.error(message);
    });
    try {
      await win.loadURL(`http://127.0.0.1:${port}/remote-ui-test`);
      const result = await win.webContents.executeJavaScript(
        'import("/test/ui-components/remote-ui.fixture.ts").then((test) => test.verifyRemoteComponents())'
      );
      console.log(JSON.stringify(result));
    } finally {
      win.destroy();
    }
  } finally {
    await server.close();
  }
}

app
  .whenReady()
  .then(run)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error);
      app.exit(1);
    }
  );
