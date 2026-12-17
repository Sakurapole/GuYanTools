// Called only by music-electron.cjs in the isolated real shell. Supply the original
// HTML-based distribution separately, not the small compatibility test fixture.
const assert = require('node:assert/strict');
const { processes, counters } = require('./benchmark-metrics.cjs');
async function measureMusic({
  app,
  win,
  manifest,
  widget,
  fixture,
  invoke,
  run,
  until,
  delay,
  evaluate,
  matching,
  workers,
  createCard,
}) {
  const remote = widget.render === 'remote';
  await invoke('registerLocalPlugin', fixture, manifest.permissions);
  await invoke('enablePlugin', manifest.id);
  const worker = await until(() => workers()[0], 'shared worker');
  function control(index, selector) {
    if (remote)
      return run(
        (i, s) => {
          const r = document.querySelectorAll('.remote-plugin-widget')[i]?.shadowRoot;
          if (!r?.querySelector('.play')) return;
          if (s) r.querySelector(s).click();
          return {
            title: r.querySelector('h1').textContent,
            playing: r.querySelector('.play').ariaLabel === '暂停',
            progress: r.querySelector('.timeline input').valueAsNumber,
            cover: r.querySelector('.sleeve').naturalWidth,
          };
        },
        index,
        selector
      );
    const wc = matching(widget.entry)[index];
    if (wc)
      return evaluate(
        wc,
        (s) => {
          if (!document.querySelector('.play')) return;
          if (s) document.querySelector(s).click();
          return {
            title: document.querySelector('h1').textContent,
            playing: document.querySelector('.play').ariaLabel === '暂停',
            progress: document.querySelector('.timeline input').valueAsNumber,
            cover: document.querySelector('.sleeve').naturalWidth,
          };
        },
        selector
      );
  }
  for (const count of [1, 2]) {
    await createCard();
    await until(async () => (await control(count - 1))?.cover, 'decoded cover');
    await control(count - 1, count === 1 ? '.play' : '.transport button:last-child');
    await until(async () => {
      const p = await control(0);
      return p?.playing && p.progress > 0 && p.title === (count === 1 ? '落日航线' : '雾林漫步');
    }, 'playing and in sync');
    await delay(950);
    assert.equal(workers().length, 1);
    assert.equal(workers()[0], worker);
    const all = [win.webContents, worker, ...matching(widget.entry)];
    assert.equal(all.length, remote ? 2 : count + 2);
    const views = all.map((wc) => ({ pid: wc.getOSProcessId() }));
    const samples = [];
    for (let i = 0; i < 7; i++) {
      const { homeAndWorkers, main, gpu, app: overall } = processes(app.getAppMetrics(), views);
      samples.push({
        main: main.privateKiB,
        gpu: gpu.privateKiB,
        overall: overall.privateKiB,
        private: homeAndWorkers.privateKiB,
        working: homeAndWorkers.workingSetKiB,
        cpu: homeAndWorkers.cpuPercent,
      });
      await delay(90);
    }
    const cdp = [];
    for (const wc of all) cdp.push(await counters(wc));
    console.log(
      'MUSIC_AB ' +
        JSON.stringify({
          mode: widget.render,
          count,
          pids: new Set(views.map((v) => v.pid)).size,
          samples,
          cdp,
        })
    );
  }
  await invoke('disablePlugin', manifest.id);
  await until(() => worker.isDestroyed(), 'release');
}
module.exports = { measureMusic };
