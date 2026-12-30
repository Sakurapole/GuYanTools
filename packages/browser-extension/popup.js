const app = document.querySelector('#app');

const pairingErrors = new Set([
  'PAIRING_REQUIRED',
  'PAIRING_REQUEST_NOT_FOUND',
  'BROWSER_PAIRING_REQUIRED',
  'BROWSER_PAIRING_REVOKED',
]);

function clearApp() {
  app.replaceChildren();
}

function addSection(title, body) {
  const section = document.createElement('section');
  const heading = document.createElement('h2');
  heading.textContent = title;
  section.append(heading, body);
  app.append(section);
  return section;
}

function addText(text, className = '') {
  const element = document.createElement('p');
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function isPairingRequired(value) {
  return pairingErrors.has(value?.error) || Boolean(value?.pairingRequestId);
}

async function readDirectory() {
  return chrome.runtime.sendMessage({ type: 'directory.get' }).catch((error) => ({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  }));
}

function renderPairing(directory) {
  const section = document.createElement('section');
  section.className = 'state-card';
  section.append(
    addText('Browser connection needs approval', 'state-title'),
    addText('Pair this browser profile with the current GuYanTools workspace.')
  );
  const button = document.createElement('button');
  button.textContent = 'Pair browser';
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = 'Pairing…';
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: 'pairing.approve' });
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (result?.sessionToken) {
      await render();
      return;
    }
    button.disabled = false;
    button.textContent = 'Pair browser';
    section.replaceChildren(
      addText('Browser connection needs approval', 'state-title'),
      addText(`Pairing failed: ${result?.error ?? directory?.error ?? 'PAIRING_REQUIRED'}`),
      button
    );
  });
  section.append(button);
  app.append(section);
}

function renderConnectionError(directory) {
  const section = document.createElement('section');
  section.className = 'state-card error';
  section.append(
    addText('GuYanTools is unavailable', 'state-title'),
    addText(directory?.error ?? 'LOOPBACK_UNAVAILABLE'),
    addText('Start the desktop app and refresh this popup.')
  );
  app.append(section);
}

function renderActions(actions) {
  const grouped = new Map();
  for (const action of actions) {
    const group = grouped.get(action.pluginId) ?? { name: action.pluginName, actions: [] };
    group.actions.push(action);
    grouped.set(action.pluginId, group);
  }

  if (!grouped.size) {
    addSection(
      'Plugin actions',
      addText('No authorized browser actions are available in this workspace.')
    );
    return;
  }

  for (const group of grouped.values()) {
    const body = document.createElement('div');
    for (const action of group.actions) {
      const row = document.createElement('p');
      const trigger = action.trigger.replace('contextMenu.', '').replace('downloads.', 'download ');
      row.textContent = `${action.title ?? action.id} · ${trigger}`;
      body.append(row);
    }
    addSection(group.name, body);
  }
}

function renderShareRequests(requests) {
  for (const request of requests) {
    const section = document.createElement('section');
    section.className = 'state-card';
    section.append(addText('Share page with GuYanTools', 'state-title'));
    section.append(addText(`Requested fields: ${request.fields?.join(', ') ?? 'page data'}`));
    const actions = document.createElement('div');
    const confirm = document.createElement('button');
    confirm.textContent = 'Share';
    confirm.addEventListener('click', async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const result = {};
      if (request.fields.includes('pageUrl') && tab?.url) result.pageUrl = tab.url;
      if (request.fields.includes('pageTitle') && tab?.title) result.pageTitle = tab.title;
      await chrome.runtime.sendMessage({
        type: 'browser.result',
        requestId: request.requestId,
        result,
      });
      section.remove();
    });
    const reject = document.createElement('button');
    reject.textContent = 'Decline';
    reject.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({
        type: 'browser.result',
        requestId: request.requestId,
        result: { rejected: true },
      });
      section.remove();
    });
    actions.append(confirm, reject);
    section.append(actions);
    app.append(section);
  }
}

async function render() {
  clearApp();
  const directory = await readDirectory();
  if (isPairingRequired(directory)) {
    renderPairing(directory);
    return;
  }
  if (directory?.error) {
    renderConnectionError(directory);
    return;
  }

  const header = document.createElement('section');
  header.className = 'connection-summary';
  header.append(
    addText('Connected to GuYanTools', 'state-title'),
    addText('Pairing active for this browser profile'),
    addText(`${directory.actions?.length ?? 0} browser actions available`)
  );
  const controls = document.createElement('div');
  const refresh = document.createElement('button');
  refresh.textContent = 'Refresh actions';
  refresh.addEventListener('click', async () => {
    refresh.disabled = true;
    try {
      await chrome.runtime.sendMessage({ type: 'directory.get' });
      await render();
    } finally {
      refresh.disabled = false;
    }
  });
  const forget = document.createElement('button');
  forget.className = 'secondary';
  forget.textContent = 'Forget pairing';
  forget.addEventListener('click', async () => {
    if (!window.confirm('Forget this browser pairing and pair again?')) return;
    forget.disabled = true;
    forget.textContent = 'Forgetting…';
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: 'pairing.revoke' });
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (result?.ok === false) {
      forget.disabled = false;
      forget.textContent = 'Forget pairing';
      return;
    }
    await render();
  });
  controls.append(refresh, forget);
  header.append(controls);
  app.append(header);
  renderActions(directory.actions ?? []);

  const stored = await chrome.storage.local.get('lastDownloadInterception');
  const last = stored.lastDownloadInterception;
  const lastDetail = last?.message ?? last?.reason;
  addSection(
    'Download interception',
    addText(
      last ? `${last.state}${lastDetail ? ` · ${lastDetail}` : ''}` : 'No download observed yet'
    )
  );

  const pending = await chrome.runtime
    .sendMessage({ type: 'browser.poll' })
    .catch(() => ({ requests: [] }));
  renderShareRequests(pending.requests ?? []);
}

await render();
