import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { catalogRepository } from './projects.mjs';

function gh(args, input, optional = false) {
  const env = { ...process.env, GH_PROMPT_DISABLED: '1' };
  delete env.GUYANTOOLS_CATALOG_SIGNING_KEY;
  delete env.GUYANTOOLS_PLUGIN_SIGNING_KEY;
  try {
    return execFileSync('gh', args, {
      windowsHide: true,
      encoding: 'utf8',
      env,
      input,
      timeout: 600000,
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 8 * 1024 * 1024,
    }).trim();
  } catch (error) {
    if (optional && /HTTP 404/.test(error.stderr)) return undefined;
    throw new Error(
      'GitHub ' + args.slice(0, 2).join(' ') + ': ' + (error.stderr || error.message)
    );
  }
}

export function api(endpoint, method = 'GET', body, optional = false) {
  const args = ['api', 'repos/' + catalogRepository + endpoint, '--method', method];
  if (body) args.push('--input', '-');
  const value = gh(args, body && JSON.stringify(body), optional);
  return value ? JSON.parse(value) : undefined;
}

export function getSource() {
  const base = api('/commits/main');
  const file = api('/contents/catalog.json?ref=' + base.sha);
  if (file.encoding !== 'base64') throw new Error('Unexpected catalog response');
  return { base: base.sha, source: JSON.parse(Buffer.from(file.content, 'base64').toString()) };
}

export function snapshot(parent, message, files) {
  const base = api('/git/commits/' + parent);
  const tree = api('/git/trees', 'POST', {
    base_tree: base.tree.sha,
    tree: Object.entries(files).map(([name, content]) => ({
      path: name,
      type: 'blob',
      mode: '100644',
      content,
    })),
  });
  return api('/git/commits', 'POST', { message, tree: tree.sha, parents: [parent] }).sha;
}

export function publishIndex(base, parent, catalog, additional = {}) {
  const json = (value) => JSON.stringify(value, null, 2) + '\n';
  const files = { ...additional, 'catalog.json': json(catalog) };
  for (const entry of catalog.plugins) {
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(entry.id)) throw new Error('Invalid plugin identity');
    files['plugins/' + entry.id + '.json'] = json(entry);
  }
  if (api('/git/ref/heads/main').object.sha !== base)
    throw new Error('Market changed. Re-run on the new catalog.');
  const commit = snapshot(parent, 'chore(marketplace): update signed plugin catalog', files);
  api('/git/refs/heads/main', 'PATCH', { sha: commit, force: false });
  const updated = getSource();
  if (updated.base !== commit || json(updated.source) !== json(catalog))
    throw new Error('Remote catalog readback mismatch');
  return commit;
}

export function pinRelease(parent, tag, files) {
  const existing = api('/git/ref/tags/' + tag, 'GET', undefined, true);
  if (existing) {
    if (existing.object.type !== 'commit') throw new Error('Unexpected existing tag type');
    const commit = api('/git/commits/' + existing.object.sha);
    // Never make an existing tag the parent of main. Check its manifests independently.
    for (const [name, contents] of Object.entries(files)) {
      const blob = api('/contents/' + name + '?ref=' + commit.sha);
      if (Buffer.from(blob.content, 'base64').toString() !== contents)
        throw new Error('Previously published tag differs: ' + name);
    }
    return { commit: commit.sha, parent };
  }
  const commit = snapshot(parent, 'chore(marketplace): pin manifests for ' + tag, files);
  api('/git/refs', 'POST', { ref: 'refs/tags/' + tag, sha: commit });
  return { commit, parent: commit };
}

export function uploadRelease(folder, tag, items, notesFile) {
  const existing = api('/releases?per_page=100').find((item) => item.tag_name === tag);
  const args = ['--repo', catalogRepository];
  // Use the returned ID directly. GitHub's list can lag behind a successful creation.
  const release =
    existing ??
    api('/releases', 'POST', {
      tag_name: tag,
      draft: true,
      body: readFileSync(notesFile, 'utf8'),
      name: 'GuYanTools 插件 · ' + new Date().toISOString().slice(0, 10),
    });
  const missing = [];
  for (const item of items) {
    const asset = release.assets.find((value) => value.name === item.archive);
    if (!asset) missing.push(path.join(folder, item.archive));
    else if (
      asset.state !== 'uploaded' ||
      (asset.digest && asset.digest !== 'sha256:' + item.packageSha256)
    )
      throw new Error('Existing asset differs: ' + item.archive);
  }
  if (missing.length && !release.draft)
    throw new Error('Incomplete published release, refusing to modify');
  if (missing.length) gh(['release', 'upload', tag, ...args, ...missing]);
  const ready = api('/releases/' + release.id);
  if (
    ready.assets.length !== items.length ||
    !items.every((item) =>
      ready.assets.some(
        (asset) =>
          asset.name === item.archive &&
          asset.state === 'uploaded' &&
          (!asset.digest || asset.digest === 'sha256:' + item.packageSha256)
      )
    )
  )
    throw new Error('Release asset verification failed');
  const published = ready.draft ? api('/releases/' + release.id, 'PATCH', { draft: false }) : ready;
  if (published.draft || published.tag_name !== tag) throw new Error('Release publication failed');
  return published.html_url;
}
