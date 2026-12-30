import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export function fingerprint(publicKey) {
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 publisher key');
  return createHash('sha256')
    .update(key.export({ type: 'spki', format: 'der' }))
    .digest('hex');
}

export function checkSignature(payload, signature, expectedKey) {
  if (
    !signature ||
    signature.algorithm !== 'ed25519' ||
    (expectedKey && fingerprint(signature.publicKey) !== expectedKey) ||
    !verify(
      null,
      Buffer.from(payload),
      signature.publicKey,
      Buffer.from(signature.signature, 'base64')
    )
  )
    throw new Error('Invalid marketplace signature or unexpected publisher');
  return fingerprint(signature.publicKey);
}

export async function signPayloads(payloads, initialize = false) {
  const pem = process.env.GUYANTOOLS_CATALOG_SIGNING_KEY;
  let publicKey, signatures;
  if (pem) {
    const key = createPrivateKey(pem);
    publicKey = createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString();
    signatures = payloads.map((payload) =>
      sign(null, Buffer.from(payload), key).toString('base64')
    );
  } else {
    if (process.platform !== 'win32') throw new Error('Set GUYANTOOLS_CATALOG_SIGNING_KEY');
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gt-sign-'));
    try {
      const request = path.join(temp, 'payloads.json');
      const response = path.join(temp, 'signatures.json');
      await fs.writeFile(request, JSON.stringify(payloads), { flag: 'wx' });
      const electron = createRequire(new URL('../../desktop/package.json', import.meta.url))(
        'electron'
      );
      execFileSync(
        electron,
        [
          path.join(import.meta.dirname, 'windows-signer.cjs'),
          request,
          response,
          initialize ? 'initialize' : 'sign',
        ],
        { windowsHide: true, timeout: 30000, stdio: ['ignore', 'ignore', 'inherit'] }
      );
      ({ publicKey, signatures } = JSON.parse(await fs.readFile(response, 'utf8')));
    } finally {
      await fs.rm(temp, { recursive: true, force: true });
    }
  }
  const keyId = fingerprint(publicKey);
  const signedAt = new Date().toISOString();
  return payloads.map((payload, i) => {
    const signature = { algorithm: 'ed25519', publicKey, signature: signatures[i], signedAt };
    checkSignature(payload, signature, keyId);
    return signature;
  });
}
