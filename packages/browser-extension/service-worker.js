const menus = new Map();
const pendingDownloads = new Set();
import {
  formatDownloadError,
  selectTakeoverDecision,
  takeoverDownload,
} from './download-adapter.js';
let sessionToken;
const LOOPBACK_ENDPOINT = 'http://127.0.0.1:32145';
const PAIRING_ERRORS = new Set([
  'PAIRING_REQUIRED',
  'BROWSER_PAIRING_REQUIRED',
  'BROWSER_PAIRING_REVOKED',
]);
async function request(message) {
  const response = await fetch(LOOPBACK_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(message),
  });
  const result = await response.json();
  if (!response.ok && !result?.error) throw new Error(`BROWSER_LOOPBACK_HTTP_${response.status}`);
  return result;
}
async function send(message, retry = true) {
  if (!sessionToken) await hello();
  const result = await request({ ...message, sessionToken });
  if (PAIRING_ERRORS.has(result?.error) && retry) {
    sessionToken = undefined;
    await hello();
    return send(message, false);
  }
  if (result?.error) throw new Error(formatDownloadError(result.error));
  return result;
}
async function hello() {
  const result = await request({
    type: 'hello',
    origin: `chrome-extension://${chrome.runtime.id}`,
    nonce: crypto.randomUUID(),
    protocolVersion: 1,
  });
  if (!result?.sessionToken) {
    if (result?.pairingRequestId) {
      await chrome.storage.local.set({ pairingRequestId: result.pairingRequestId });
      const error = new Error(formatDownloadError(result?.error ?? 'PAIRING_REQUIRED'));
      error.pairingRequestId = result.pairingRequestId;
      throw error;
    }
    throw new Error(formatDownloadError(result?.error ?? 'PAIRING_REQUIRED'));
  }
  sessionToken = result.sessionToken;
  return result;
}
async function approvePairing() {
  const stored = await chrome.storage.local.get('pairingRequestId');
  const requestId = stored.pairingRequestId;
  if (!requestId) throw new Error('PAIRING_REQUEST_NOT_FOUND');
  const result = await request({
    type: 'pairing.approve',
    requestId,
    browserProfile: 'Default',
  });
  if (!result?.sessionToken) {
    if (result?.error === 'PAIRING_REQUEST_NOT_FOUND') {
      await chrome.storage.local.remove('pairingRequestId');
      await hello();
    }
    throw new Error(result?.error ?? 'PAIRING_REQUIRED');
  }
  sessionToken = result.sessionToken;
  await chrome.storage.local.remove('pairingRequestId');
  return result;
}
async function forgetPairing() {
  if (!sessionToken) await hello();
  const result = await request({ type: 'pairing.revoke', sessionToken });
  sessionToken = undefined;
  if (result?.pairingRequestId) {
    await chrome.storage.local.set({ pairingRequestId: result.pairingRequestId });
  }
  return result;
}
async function clearMenus() {
  for (const id of menus.keys()) await chrome.contextMenus.remove(id).catch(() => undefined);
  menus.clear();
}
async function refresh() {
  await clearMenus();
  const result = await send({ type: 'directory.get' });
  for (const action of result?.actions ?? []) {
    if (action.trigger !== 'contextMenu.selection' && action.trigger !== 'contextMenu.link')
      continue;
    const id = `guyantools:${action.bindingId}`;
    menus.set(id, action);
    chrome.contextMenus.create({
      id,
      title: action.title ?? action.pluginName,
      contexts: [action.trigger === 'contextMenu.selection' ? 'selection' : 'link'],
    });
  }
}
async function saveDownloadInterception(state) {
  await chrome.storage.local.set({
    lastDownloadInterception: { ...state, at: new Date().toISOString() },
  });
}
chrome.runtime.onInstalled.addListener(() => refresh().catch(() => undefined));
chrome.runtime.onStartup.addListener(() => refresh().catch(() => undefined));
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'directory.get') return false;
  send({ type: 'directory.get' })
    .then(sendResponse)
    .catch(async (error) => {
      const stored = await chrome.storage.local.get('pairingRequestId');
      sendResponse({
        ok: false,
        actions: [],
        error: formatDownloadError(error),
        pairingRequestId: error?.pairingRequestId ?? stored.pairingRequestId,
      });
    });
  return true;
});
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'pairing.approve') return false;
  approvePairing()
    .then((result) => sendResponse(result))
    .catch((error) => sendResponse({ ok: false, error: formatDownloadError(error) }));
  return true;
});
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'pairing.revoke') return false;
  forgetPairing()
    .then((result) => sendResponse(result))
    .catch(async (error) => {
      const stored = await chrome.storage.local.get('pairingRequestId');
      sendResponse({
        ok: false,
        error: formatDownloadError(error),
        pairingRequestId: stored.pairingRequestId,
      });
    });
  return true;
});
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'browser.poll') return false;
  send({ type: 'browser.poll' })
    .then(sendResponse)
    .catch((error) => sendResponse({ ok: false, error: formatDownloadError(error) }));
  return true;
});
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'browser.result') return false;
  send({ type: 'browser.result', requestId: message.requestId, result: message.result })
    .then(sendResponse)
    .catch((error) => sendResponse({ ok: false, error: formatDownloadError(error) }));
  return true;
});
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'browser.requestShare') return false;
  send({ type: 'browser.requestShare', fields: message.fields })
    .then(sendResponse)
    .catch((error) => sendResponse({ ok: false, error: formatDownloadError(error) }));
  return true;
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  const action = menus.get(info.menuItemId);
  if (!action) return;
  send({
    type: 'browser.action',
    bindingId: action.bindingId,
    context: {
      pageUrl: tab?.url,
      pageTitle: tab?.title,
      selectionText: info.selectionText,
      linkUrl: info.linkUrl,
    },
  }).catch(() => undefined);
});
chrome.downloads.onCreated.addListener(async (item) => {
  if (pendingDownloads.has(item.id)) return;
  pendingDownloads.add(item.id);
  try {
    await saveDownloadInterception({ id: item.id, state: 'observed', url: item.url });
    const directory = await send({ type: 'directory.get' });
    const decision = selectTakeoverDecision(directory, item);
    const action = decision.action;
    if (!action) {
      await saveDownloadInterception({
        id: item.id,
        state: 'browser-fallback',
        reason: decision.reason,
      });
      return;
    }
    await saveDownloadInterception({ id: item.id, state: 'claiming', bindingId: action.bindingId });
    const result = await takeoverDownload(
      item,
      action,
      (message) => send(message),
      chrome.downloads,
      `download-${item.id}`
    );
    if (result.shouldResume) {
      try {
        await chrome.downloads.resume(item.id);
      } catch {
        // The browser item may already be terminal.
      }
    }
    if (result.requestId) {
      await send({
        type: 'handoff.status',
        requestId: result.requestId,
        status: result.status,
        taskId: result.taskId,
      });
    }
    await saveDownloadInterception({
      id: item.id,
      state: result.status,
      taskId: result.taskId,
      erased: result.erased === true,
      reason: result.reason ?? result.error,
    });
  } catch (error) {
    await saveDownloadInterception({
      id: item.id,
      state: 'error',
      message: formatDownloadError(error),
    });
    await chrome.storage.local.set({
      lastDownloadInterceptError: {
        message: formatDownloadError(error),
        at: new Date().toISOString(),
      },
    });
  } finally {
    pendingDownloads.delete(item.id);
  }
});
