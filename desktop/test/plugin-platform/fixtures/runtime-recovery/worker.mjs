// Self-contained T21 fixture. An acknowledged storage write survives the lost reply.
// No retries or idempotency keys here: a replay must be visible in the ledger.
export async function activate(api, context, signal) {
  if (
    !(self instanceof DedicatedWorkerGlobalScope) ||
    !Object.isFrozen(context.permissions) ||
    typeof Worker !== 'undefined' ||
    typeof BroadcastChannel !== 'undefined' ||
    typeof fetch !== 'undefined' ||
    typeof document !== 'undefined' ||
    typeof process !== 'undefined'
  ) {
    throw Error('EXPECTED_DEDICATED_WORKER');
  }
  const owner = context.pluginId;
  if (!context.permissions.includes('storage.self')) throw Error('STORE_GRANT_REQUIRED');
  const previous = await api.storage.get('owner');
  if (previous && previous.id !== owner) throw Error('STORE_OWNER_MISMATCH');
  const boot = (previous?.boot ?? 0) + 1;
  await api.storage.set('owner', { id: owner, boot });
  // Keep the publication window observable to the shell during an automatic retry.
  if (boot > 1) await new Promise((resolve) => setTimeout(resolve, 180));
  const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  const identity = { owner, boot, nonce };
  let parked = false;
  await api.commands.register(owner + '.inspect', async () => {
    signal.throwIfAborted();
    const stored = await api.storage.get('owner');
    if (stored?.id !== owner || stored.boot !== boot) throw Error('STALE_OWNER');
    return {
      ...identity,
      parked,
      workerWrites: (await api.storage.get('write.worker')) ?? 0,
      hostWrites: (await api.storage.get('write.host')) ?? 0,
    };
  });
  await api.commands.register(owner + '.write', async ({ stage }) => {
    if (stage !== 'worker' && stage !== 'host') throw Error('UNKNOWN_STAGE');
    const key = 'write.' + stage;
    await api.storage.set(key, ((await api.storage.get(key)) ?? 0) + 1);
    parked = true;
    // Keep the real request outstanding. Even an undetected fault cannot make it pass.
    await new Promise((resolve) => setTimeout(resolve, 20000));
    throw Error('FAULT_NOT_DELIVERED');
  });
  await api.commands.register(owner + '.crash', async () => {
    // A rejected handler is just a command error. Escape it to fire Worker.onerror
    // in the actual broker preload; no fake IPC or host test hook is involved.
    setTimeout(() => {
      throw Error('T21_INJECTED_WORKER_FAULT');
    }, 0);
    return new Promise(() => {});
  });
  await api.commands.register(owner + '.slow', async () => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return 'T21_LATE_RESULT';
  });
  signal.throwIfAborted();
  await api.lifecycle.ready();
}
