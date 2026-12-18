/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS integration runner. */
// Exercises the legacy refusal path; it does not claim to test a migrated editor or actual saves.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { launch, start } = require('./benchmark-shell.cjs');
const { createLegacyMusicFixture } = require('./fixtures/music-legacy/index.cjs');
const group = 'legacy-surfaces';
const root = path.resolve(__dirname, '../../../examples');
const manifestFile = 'guyantools.plugin.json';
async function check(electron) {
  const { app } = electron;
  const profile = process.env.GT_BENCH_ROOT;
  assert(!app.isPackaged && process.env.GT_BENCH_GROUP === group);
  const { invoke, delay } = await start(electron, profile);
  const created = [];
  app.on('web-contents-created', (_, contents) => created.push(contents.id));
  assert.equal((await invoke('getHostSummary')).sharedRuntimeOnly, true);
  const bounds = { x: 0, y: 0, width: 640, height: 480 };
  for (const name of ['knowledge-text','knowledge-drawio','knowledge-excalidraw']) {
    const id='legacy.'+name;
    const directory=path.join(profile,name);
    fs.mkdirSync(path.join(directory,'dist'),{recursive:true});
    fs.writeFileSync(path.join(directory,manifestFile),JSON.stringify({schemaVersion:'1.1',id,name:id,displayName:name,version:'0.0.0',description:'legacy',pluginApiVersion:'1.0.0',hostVersionRange:'>=1.0.0',trustLevel:'sandboxed',runtime:'ui',entry:{ui:'dist/index.html'},permissions:['ui.contribute'],capabilities:[],contributes:{pages:[{id:'main',title:name}],knowledgeEditors:[{id:'legacy',title:name,pageId:'main',workerRequired:false,formats:[{id:'text',displayName:'Text',extensions:['.txt']}],capabilities:['open']}]}}));
    fs.writeFileSync(path.join(directory,'dist/index.html'),'<!doctype html><title>legacy</title>');
    await assert.rejects(invoke('registerLocalPlugin',directory,['ui.contribute']),/RUNTIME_INCOMPATIBLE/);
  }
  const legacy=createLegacyMusicFixture(path.join(root,'music-player','dist'),profile);
  await assert.rejects(invoke('registerLocalPlugin',legacy.root,legacy.manifest.permissions),/RUNTIME_INCOMPATIBLE/);
  assert.equal(created.length,0);
  fs.writeFileSync(path.join(profile, 'passed'), 'ok', { flag: 'wx' });
}
if (!process.versions.electron) {
  launch(__filename, group);
  console.log('SURFACES PASS: 3 legacy editors and custom HTML card refused; 0 new WebContents');
} else {
  const electron = require('electron');
  check(electron)
    .then(() => electron.app.quit())
    .catch((err) => {
      console.error('SURFACES FAILED', err);
      electron.app.exit(1);
    });
}
