const assert = require('node:assert/strict');

// Use the real shell preload and the SDK tree validator. A snapshot can arrive
// before mount resolves; subscribe first, then keep only our own session.
async function withMusicPage({ run, invoke, until, id }, inspect) {
  const { applyRemoteFrame } = await import('@guyantools/plugin-sdk');
  const sessionId = await run(async (id) => {
    const api = window.pluginHostApi;
    const frames = [];
    let session;
    const off = api.onRemoteWidgetFrame((frame) => {
      if (!session || frame.sessionId === session) frames.push(frame);
    });
    try {
      session = await api.mountRemotePage({ pluginId: id, pageId: 'main', width: 860, height: 560 });
      window.__musicPage = {
        drain: () => frames.splice(0).filter((frame) => frame.sessionId === session),
        off,
      };
      return session;
    } catch (error) {
      off();
      throw error;
    }
  }, id);
  let tree;
  let sequence = 0;
  const send = (message) => invoke('sendRemoteWidget', { sessionId, ...message });
  function flatten(node) {
    return [node, ...(node.children ?? []).flatMap(flatten)];
  }
  async function read() {
    for (const frame of await run(() => window.__musicPage.drain())) {
      if (frame.type === 'error') throw Error('Music page: ' + frame.message);
      if (frame.type === 'connection') {
        assert.equal(frame.state, 'connected', 'Unexpected page connection state');
        continue;
      }
      tree = applyRemoteFrame(tree, frame);
      await send({ type: 'ack', revision: frame.revision });
    }
    if (!tree) return;
    const nodes = flatten(tree.root);
    const actions = new Map();
    for (const node of nodes) {
      if (!node.events?.click && !node.events?.input) continue;
      const key = node.props?.['data-action-key'];
      assert(key && !actions.has(key), 'Missing or ambiguous page action: ' + key);
      actions.set(key, node);
    }
    const props = (key) => actions.get(key)?.props;
    return {
      actions,
      text: nodes.map((n) => n.text ?? '').join(''),
      tracks: nodes.filter((n) => n.tag === 'li').length,
      playing: props('toggle')?.['aria-label'] === '暂停',
      disabled: props('toggle')?.disabled === true,
      volume: Number(props('volume')?.value),
      rate: Number(props('seek')?.progressRate),
      position: Number(props('seek')?.value),
      selected: [...actions].find(([key, node]) =>
        key.startsWith('track-') && node.props?.['aria-current'] === 'true')?.[0],
    };
  }
  const wait = (match, label) => until(async () => {
    const state = await read();
    return state && match(state) && state;
  }, 'music page: ' + label);
  async function click(key) {
    const node = (await read()).actions.get(key);
    assert(node?.events?.click && !node.props?.disabled, 'Unavailable page action: ' + key);
    await send({ type: 'event', sequence: ++sequence, nodeId: node.id,
      name: 'click', bindingId: node.events.click });
  }
  try {
    assert.equal(typeof sessionId, 'string');
    await wait((s) => s.tracks === 6 && s.actions.has('toggle'), 'full library');
    await inspect({ wait, click });
  } finally {
    try {
      await run(() => {
        window.__musicPage.off();
        delete window.__musicPage;
      });
    } finally {
      await send({ type: 'dispose' });
    }
  }
}

module.exports = { withMusicPage };
