// One browser Worker serves all instances. The host owns the DOM and session IDs.
const api = window.pluginAPI;
const sessions = new Map();

const tasks = ['Review', 'Follow up', 'Plan'];
const css = `
  .tasks { font: inherit; color: inherit; font-variant-numeric: tabular-nums; }
  header, button { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
  header { font-size: 12px; line-height: 18px; white-space: nowrap; }
  small { overflow: hidden; text-overflow: ellipsis; opacity: .8; }
  ul { display: grid; gap: 2px; list-style: none; margin: 2px 0 0; padding: 0; }
  button { width: 100%; min-height: 25px; padding: 2px 7px; font: inherit; color: inherit;
    background: color-mix(in srgb, currentColor 8%, transparent); border: 1px solid transparent;
    border-radius: 6px; cursor: pointer; }
  button:hover { background: color-mix(in srgb, currentColor 16%, transparent); }
  button:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
  @container (max-height: 105px) {
    header { line-height: 15px; }
    ul { margin: 0; gap: 1px; }
    button { min-height: 24px; padding: 0 5px; font-size: 12px; line-height: 16px; }
  }
  @container (max-width: 175px) { small { display: none; } }
  @container (min-height: 160px) { ul { gap: 6px; } button { min-height: 38px; } }
  @container (min-width: 330px) and (min-height: 160px) {
    ul { grid-template-columns: repeat(3, 1fr); margin-top: 10px; }
    button { flex-direction: column; justify-content: center; min-height: 90px; }
    b { font-size: 22px; }
  }
`;

function taskRow(label, index, count) {
  const id = 4 + index * 4;
  return {
    id: id + 1,
    tag: 'li',
    children: [
      {
        id,
        tag: 'button',
        props: { 'aria-label': 'Finish task: ' + label, title: 'Finish task: ' + label },
        events: { click: index + 1 },
        children: [
          { id: id + 2, tag: 'span', text: label },
          { id: id + 3, tag: 'b', text: String(count) + '  +' },
        ],
      },
    ],
  };
}

function send(state, frame) {
  state.revision = frame.revision;
  state.sent = state.counts.slice();
  api.remoteUI.send({ ...frame, sessionId: state.sessionId }).catch((error) => {
    if (sessions.get(state.sessionId) === state) console.error('Dashboard frame failed', error);
  });
}

function snapshot(state, revision) {
  send(state, {
    type: 'snapshot',
    revision,
    css,
    root: {
      id: 1,
      tag: 'div',
      props: { class: 'tasks', lang: 'en' },
      children: [
        {
          id: 16,
          tag: 'header',
          children: [
            {
              id: 3,
              tag: 'strong',
              props: { role: 'status', 'aria-live': 'polite' },
              text: 'Completed: ' + state.completed,
            },
            { id: 2, tag: 'small', text: state.instanceId },
          ],
        },
        {
          id: 17,
          tag: 'ul',
          props: { 'aria-label': 'Recurring tasks' },
          children: tasks.map((label, i) => taskRow(label, i, state.counts[i])),
        },
      ],
    },
  });
}

// Coalesce rapid clicks into the latest value behind one unacknowledged frame.
function flush(state) {
  if (!state.visible) return;
  if (state.resync) {
    state.resync = false;
    snapshot(state, state.revision + 1);
    return;
  }
  if (state.acked !== state.revision) return;
  const operations = [];
  state.counts.forEach((value, index) => {
    if (value !== state.sent[index])
      operations.push({ op: 'setText', nodeId: 7 + index * 4, value: String(value) + '  +' });
  });
  if (!operations.length) return;
  operations.push({ op: 'setText', nodeId: 3, value: 'Completed: ' + state.completed });
  send(state, {
    type: 'patch',
    baseRevision: state.revision,
    revision: state.revision + 1,
    operations,
  });
}

api.remoteUI.onMessage((message) => {
  const { sessionId, type } = message;
  if (type === 'mount') {
    const state = {
      sessionId,
      instanceId: message.instanceId,
      visible: message.visible,
      completed: 0,
      counts: tasks.map(() => 0),
      acked: 0,
    };
    sessions.set(sessionId, state);
    snapshot(state, 1);
    return;
  }
  const state = sessions.get(sessionId);
  if (!state) return;
  switch (type) {
    case 'dispose':
      sessions.delete(sessionId);
      return;
    case 'resync':
      // A hidden host discards pending paints. Resume with one current snapshot.
      state.revision = Math.max(state.revision, message.revision);
      state.resync = true;
      break;
    case 'ack':
      if (message.revision !== state.revision) return;
      state.acked = message.revision;
      break;
    case 'visibility':
      state.visible = message.visible;
      break;
    case 'event': {
      const index = message.bindingId - 1;
      if (message.name !== 'click' || !tasks[index] || message.nodeId !== 4 + index * 4) return;
      state.counts[index]++;
      state.completed++;
      break;
    }
    default:
      return;
  }
  flush(state);
});
await api.lifecycle.ready();
