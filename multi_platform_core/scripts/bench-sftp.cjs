// Launched by bench-sftp.py. Never loads the desktop application's database or SSH profiles.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { JsDatabase, JsFtpHost, JsSshHost } = require(process.argv[2]);
const {
  tmp,
  endpoints,
  password,
  rtt,
  mib,
  runs,
  version,
  files,
  singleChannel,
  reconnect,
  verify,
  mbps,
  rss,
} = JSON.parse(fs.readFileSync(0, 'utf8'));
const { setTimeout: delay } = require('node:timers/promises');
const host = '127.0.0.1';
const db = new JsDatabase(path.join(tmp, 'history.db'));
const ftp = new JsFtpHost(db);
const ssh = new JsSshHost(db);
const sessions = [];
const names = Array.from({ length: files }, (_, i) => 'file-' + i + '.bin');

function digest(filename) {
  const hash = createHash('sha256');
  if (rss) {
    const input = fs.openSync(filename, 'r');
    const buf = Buffer.allocUnsafe(1024 * 1024);
    try {
      let n;
      while ((n = fs.readSync(input, buf)) > 0) hash.update(buf.subarray(0, n));
    } finally {
      fs.closeSync(input);
    }
    return hash.digest('hex');
  }
  if (files === 1) return hash.update(fs.readFileSync(filename)).digest('hex');
  assert.deepEqual(fs.readdirSync(filename).sort(), [...names].sort());
  for (const name of names) {
    const data = fs.readFileSync(path.join(filename, name));
    hash.update(name + '/' + data.length + '/').update(data);
  }
  return hash.digest('hex');
}

async function connect({ port, fingerprint }) {
  await ssh.trustHost({
    host,
    port,
    fingerprint,
    algorithm: 'ssh-ed25519',
    trustMode: 'permanent',
  });
  const profile = await ftp.createProfile({
    host,
    port,
    username: 'bench',
    label: 'loopback-' + port,
    protocol: 'sftp',
    savePassword: false,
  });
  const { sessionId } = await ftp.connect({ profileId: profile.id, password });
  sessions.push(sessionId);
  return sessionId;
}

async function measure(direction, submit, output, hash, run) {
  let events = 0;
  const done = Promise.withResolvers();
  const timeout = setTimeout(
    () => done.reject(new Error('Transfer timed out')),
    rss ? 600_000 : 180_000
  );
  if (rss) global.gc();
  const rssStart = rss ? process.memoryUsage.rss() : undefined;
  let rssPeak = rssStart;
  const sample = () => {
    rssPeak = Math.max(rssPeak, process.memoryUsage.rss());
  };
  const timer = rss ? setInterval(sample, 50) : undefined;
  ftp.registerEventSink((json) => {
    const { eventType, task } = JSON.parse(json);
    if (eventType === 'taskProgress') events++;
    if (task?.status === 'completed') done.resolve(task);
    if (task?.status === 'failed') done.reject(new Error(task.errorMessage));
  });
  try {
    const start = performance.now();
    const queued = await submit();
    const task = await done.promise;
    const ms = performance.now() - start;
    clearInterval(timer);
    if (rss) sample();
    assert.equal(task.id, queued.id);
    assert.equal(task.transferredSize, mib * 1024 * 1024);
    assert.equal(digest(output), hash);
    console.log(
      JSON.stringify({
        direction,
        run,
        rtt,
        mbps,
        mib,
        files,
        singleChannel,
        ms,
        mibps: (mib * 1000) / ms,
        events,
        sha256: hash,
        rssStart,
        rssPeak,
      })
    );
  } finally {
    clearInterval(timer);
    clearTimeout(timeout);
    ftp.unregisterEventSink();
  }
}

async function waitFor(id, match) {
  const start = performance.now();
  while (performance.now() - start < 60_000) {
    const task = ftp.listTransferTasks().find((item) => item.id === id);
    assert.ok(task, 'Task disappeared');
    if (match(task)) return task;
    if (task.status === 'failed' || task.status === 'completed') {
      throw new Error('Unexpected ' + task.status + ' ' + (task.errorMessage ?? ''));
    }
    await delay(5);
  }
  throw new Error('Task timeout');
}

async function verifyQueue(a, b) {
  const payload = createHash('shake256', { outputLength: 12 * 1024 * 1024 + 137 })
    .update('resume')
    .digest();
  const local = path.join(tmp, 'source');
  const download = path.join(tmp, 'download');
  const complete = (task) => task.status === 'completed';
  const check = (file, length = payload.length) => {
    assert.ok(
      fs.readFileSync(file).equals(payload.subarray(0, length)),
      'Content mismatch ' + file
    );
  };
  fs.writeFileSync(local, payload);
  for (const [submit, file] of [
    [() => ftp.uploadFile(a, local, '/source'), path.join(tmp, 'a', 'source')],
    [() => ftp.downloadFile(a, '/source', download), download],
    [() => ftp.fxpTransfer(a, '/source', b, '/copy'), path.join(tmp, 'b', 'copy')],
  ]) {
    const { id, direction } = await submit();
    await waitFor(id, (task) => task.status === 'transferring' && task.transferredSize > 0);
    ftp.pauseTask(id);
    const paused = await waitFor(id, (task) => task.status === 'paused');
    assert.ok(paused.transferredSize > 0 && paused.transferredSize < payload.length);
    await delay(100);
    check(file, paused.transferredSize);
    ftp.resumeTask(id);
    assert.equal((await waitFor(id, complete)).transferredSize, payload.length);
    check(file);
    console.log(JSON.stringify({ direction, pausedAt: paused.transferredSize, resumed: true }));
  }
  for (const [submit, root] of [
    [() => ftp.uploadFile(a, local, '/retry.bin'), 'a'],
    [() => ftp.fxpTransfer(a, '/source', b, '/retry.bin'), 'b'],
  ]) {
    const { id, direction } = await submit();
    const failed = await waitFor(id, (task) => task.status === 'failed');
    assert.match(failed.errorMessage, /Injected WRITE error/);
    const file = path.join(tmp, root, 'retry.bin');
    const partial = fs.statSync(file).size;
    assert.ok(partial > failed.transferredSize);
    const retry = await ftp.retryTask(id);
    assert.ok(retry.transferredSize <= failed.transferredSize);
    await waitFor(id, complete);
    check(file);
    console.log(
      JSON.stringify({ direction, partial, retryAt: retry.transferredSize, recovered: true })
    );
  }

  const tree = path.join(tmp, 'tree');
  const localCopy = path.join(tmp, 'local-copy');
  fs.mkdirSync(path.join(tree, 'nested', 'empty'), { recursive: true });
  fs.writeFileSync(path.join(tree, 'empty.bin'), '');
  let prefix = 0;
  for (let n = 0; n < 11; n++) {
    const bytes = payload.subarray(n, n + 3001 + n);
    prefix += bytes.length;
    fs.writeFileSync(path.join(tree, 'file-' + n), bytes);
  }
  const big = path.join('nested', 'large.bin');
  fs.writeFileSync(path.join(tree, big), payload);
  for (const [submit, output] of [
    [() => ftp.uploadFile(a, tree, '/tree'), path.join(tmp, 'a', 'tree')],
    [() => ftp.downloadFile(a, '/tree', localCopy), localCopy],
    [() => ftp.fxpTransfer(a, '/tree', b, '/tree'), path.join(tmp, 'b', 'tree')],
  ]) {
    const { id, direction } = await submit();
    await waitFor(id, (task) => task.status === 'transferring' && task.transferredSize > prefix);
    ftp.pauseTask(id);
    const paused = await waitFor(id, (task) => task.status === 'paused');
    const within = paused.transferredSize - prefix;
    assert.ok(within > 0 && within < payload.length);
    check(path.join(output, big), within);
    ftp.resumeTask(id);
    assert.equal((await waitFor(id, complete)).transferredSize, prefix + payload.length);
    assert.ok(fs.statSync(path.join(output, 'nested', 'empty')).isDirectory());
    assert.equal(fs.statSync(path.join(output, 'empty.bin')).size, 0);
    for (let n = 0; n < 11; n++) {
      assert.ok(
        fs.readFileSync(path.join(output, 'file-' + n)).equals(payload.subarray(n, 3001 + 2 * n))
      );
    }
    check(path.join(output, big));
    console.log(
      JSON.stringify({
        direction,
        directory: true,
        pausedAt: paused.transferredSize,
        resumed: true,
      })
    );
  }

  const small = path.join(tmp, 'small');
  fs.mkdirSync(small);
  const parts = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const verifyParts = (root) => {
    for (const part of parts) {
      assert.ok(
        fs.readFileSync(path.join(root, part)).equals(fs.readFileSync(path.join(small, part)))
      );
    }
  };
  for (const [i, part] of parts.entries())
    fs.writeFileSync(path.join(small, part), payload.subarray(i, i + 4096));
  const limited = await ftp.uploadFile(a, small, '/limited');
  await waitFor(limited.id, complete);
  verifyParts(path.join(tmp, 'a', 'limited'));
  console.log(JSON.stringify({ singleFileHandle: true }));

  parts.push('batch-fail.bin');
  fs.writeFileSync(path.join(small, 'batch-fail.bin'), payload.subarray(7, 7 + 4096));
  for (const [submit, root] of [
    [() => ftp.uploadFile(a, small, '/batch'), 'a'],
    [() => ftp.fxpTransfer(a, '/batch', b, '/batch'), 'b'],
  ]) {
    const { id, direction } = await submit();
    const failedBatch = await waitFor(id, (task) => task.status === 'failed');
    assert.match(failedBatch.errorMessage, /Injected WRITE error/);
    assert.equal(failedBatch.transferredSize, 2 * 4096);
    await ftp.retryTask(id);
    await waitFor(id, complete);
    verifyParts(path.join(tmp, root, 'batch'));
    console.log(
      JSON.stringify({ direction, failedBatchOffset: failedBatch.transferredSize, recovered: true })
    );
  }

  const queued = await Promise.all(
    [0, 1, 2, 3].map((i) => ftp.uploadFile(a, local, '/shared-' + i))
  );
  const current = ftp
    .listTransferTasks()
    .filter((task) => queued.some((item) => item.id === task.id));
  assert.ok(current.filter((task) => task.status === 'transferring').length <= 3);
  await Promise.all(queued.map((task) => waitFor(task.id, complete)));
  queued.forEach((_, i) => check(path.join(tmp, 'a', 'shared-' + i)));
  console.log(JSON.stringify({ sharedSessionUploads: queued.length }));

  ftp.updateRetryPolicy({ maxRetries: 1, baseDelaySecs: 1 });
  const auto = await ftp.fxpTransfer(a, '/source', b, '/auto-retry.bin');
  await waitFor(auto.id, (task) => task.status === 'retrying');
  await waitFor(auto.id, complete);
  check(path.join(tmp, 'b', 'auto-retry.bin'));
  console.log(JSON.stringify({ automaticRetry: true }));

  const cancelled = await ftp.uploadFile(a, local, '/cancelled');
  await waitFor(cancelled.id, (task) => task.transferredSize > 0);
  ftp.deleteTransferTask(cancelled.id);
  await delay(500 + 4 * rtt);
  const partial = fs.statSync(path.join(tmp, 'a', 'cancelled')).size;
  await delay(200 + 2 * rtt);
  assert.ok(partial < payload.length);
  assert.equal(fs.statSync(path.join(tmp, 'a', 'cancelled')).size, partial);
  assert.ok(!ftp.listTransferTasks().some((task) => task.id === cancelled.id));
  console.log(JSON.stringify({ cancelled: true }));
}

async function main() {
  ftp.updateRetryPolicy({ maxRetries: 0, baseDelaySecs: 1 });
  let a = await connect(endpoints[0]);
  let b = await connect(endpoints[1]);
  if (verify) return verifyQueue(a, b);
  const local = path.join(tmp, 'source.bin');
  if (rss) {
    const output = fs.openSync(local, 'wx');
    try {
      for (let i = 0; i < mib; i++) {
        const chunk = createHash('shake256', { outputLength: 1024 * 1024 })
          .update('GuYanTools SFTP block ' + i)
          .digest();
        fs.writeFileSync(output, chunk);
      }
    } finally {
      fs.closeSync(output);
    }
  } else {
    const payload = createHash('shake256', { outputLength: mib * 1024 * 1024 })
      .update('GuYanTools SFTP')
      .digest();
    if (files === 1) {
      fs.writeFileSync(local, payload);
    } else {
      fs.mkdirSync(local);
      const part = payload.length / files;
      names.forEach((name, i) =>
        fs.writeFileSync(path.join(local, name), payload.subarray(i * part, (i + 1) * part))
      );
    }
  }
  const hash = digest(local);
  const samples = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    await assert.rejects(ftp.loadRemoteTextFile(a, '/missing'), /failed to stat/);
    samples.push(performance.now() - start);
  }
  console.log(
    JSON.stringify({
      node: process.version,
      asyncssh: version,
      rtt,
      mbps,
      files,
      singleChannel,
      reconnect,
      statMs: samples,
    })
  );
  for (let run = 1; run <= runs; run++) {
    if (run > 1 && reconnect) {
      for (const session of sessions.splice(0)) await ftp.disconnect(session);
      a = await connect(endpoints[0]);
      b = await connect(endpoints[1]);
    }
    const name = '/source-' + run;
    const download = path.join(tmp, 'download-' + run);
    await measure(
      'upload',
      () => ftp.uploadFile(a, local, name),
      path.join(tmp, 'a', name),
      hash,
      run
    );
    await measure('download', () => ftp.downloadFile(a, name, download), download, hash, run);
    await measure(
      'relay',
      () => ftp.fxpTransfer(a, name, b, name),
      path.join(tmp, 'b', name),
      hash,
      run
    );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const session of sessions) await ftp.disconnect(session);
  });
