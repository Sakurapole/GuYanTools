// Headless Electron helper. Only signatures and the public key leave this process.
// Windows safeStorage binds the encrypted private key to the publisher's OS account.
const { app, safeStorage } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(process.env.LOCALAPPDATA, 'GuYanTools', 'marketplace-publisher');
fs.mkdirSync(dir, { recursive: true });
app.setPath('userData', dir);
app.disableHardwareAcceleration();
app
  .whenReady()
  .then(async () => {
    if (process.platform !== 'win32' || !(await safeStorage.isAsyncEncryptionAvailable()))
      throw new Error('Windows safe storage unavailable');
    const file = path.join(dir, 'publisher-ed25519.bin');
    const [request, response, mode] = process.argv.slice(2);
    if (mode === 'initialize' && !fs.existsSync(file)) {
      const { privateKey } = crypto.generateKeyPairSync('ed25519');
      const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      fs.writeFileSync(file, await safeStorage.encryptStringAsync(pem), { flag: 'wx' });
    }
    if (!fs.existsSync(file))
      throw new Error('Missing publisher key. Initialize once with --init-key.');
    const key = crypto.createPrivateKey(
      (await safeStorage.decryptStringAsync(fs.readFileSync(file))).result
    );
    const publicKey = crypto
      .createPublicKey(key)
      .export({ type: 'spki', format: 'pem' })
      .toString();
    const payloads = JSON.parse(fs.readFileSync(request, 'utf8'));
    const signatures = payloads.map((payload) =>
      crypto.sign(null, Buffer.from(payload), key).toString('base64')
    );
    fs.writeFileSync(response, JSON.stringify({ publicKey, signatures }), { flag: 'wx' });
    // A graceful quit flushes Chromium's DPAPI-protected local state.
    app.quit();
  })
  .catch((error) => {
    console.error('Cannot sign marketplace release:', error.message);
    app.exit(1);
  });
