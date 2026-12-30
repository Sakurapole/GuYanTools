const SAFE_DANGER_TYPES = new Set([
  undefined,
  'safe',
  'accepted',
  'allowlistedByPolicy',
  'deepScannedSafe',
]);

export function getDownloadCandidateReason(item) {
  if (!item) return 'download-item-missing';
  if (item.state !== 'in_progress') return `download-state-${item.state ?? 'unknown'}`;
  if (item.byExtensionId || item.byExtensionName || item.byExtension)
    return 'extension-created-download';
  if (item.incognito) return 'incognito-download';
  if (item.paused) return 'already-paused';
  if (!SAFE_DANGER_TYPES.has(item.danger)) return `download-danger-${item.danger ?? 'unknown'}`;
  const url = item.finalUrl || item.url;
  if (!url) return 'download-url-missing';
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return 'download-protocol-unsupported';
    if (item.method !== undefined && item.method !== 'GET') return 'download-method-unsupported';
    if (['localhost', '::1'].includes(parsed.hostname)) return 'private-network-download';
    if (/^127\./.test(parsed.hostname)) return 'private-network-download';
    if (/^10\./.test(parsed.hostname)) return 'private-network-download';
    if (/^192\.168\./.test(parsed.hostname)) return 'private-network-download';
    if (/^169\.254\./.test(parsed.hostname)) return 'private-network-download';
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(parsed.hostname)) return 'private-network-download';
    return undefined;
  } catch {
    return 'download-url-invalid';
  }
}

export function isReproducibleDownload(item) {
  return getDownloadCandidateReason(item) === undefined;
}

export function selectTakeoverDecision(directory, item) {
  const candidateReason = getDownloadCandidateReason(item);
  if (candidateReason) return { reason: candidateReason };
  const action = directory?.actions?.find(
    (entry) =>
      entry.trigger === 'downloads.created' &&
      entry.mode === 'takeover' &&
      entry.fields.includes('downloadUrl')
  );
  return action ? { action } : { reason: 'no-authorized-takeover-action' };
}

export function selectTakeoverAction(directory, item) {
  return selectTakeoverDecision(directory, item).action;
}

export async function takeoverDownload(
  item,
  action,
  bridge,
  downloads = chrome.downloads,
  requestId = String(item.id)
) {
  let taskPrepared = false;
  try {
    const prepared = await bridge({
      type: 'browser.action',
      requestId,
      bindingId: action.bindingId,
      context: {
        downloadUrl: item.url,
        finalUrl: item.finalUrl,
        filename: item.filename,
        mime: item.mime,
        totalBytes: item.totalBytes,
      },
    });
    const taskId = extractTaskId(prepared);
    if (!taskId) {
      return {
        status: 'browser-fallback',
        reason: 'prepared-task-id-missing',
        shouldResume: true,
      };
    }
    taskPrepared = true;
    try {
      await downloads.cancel(item.id);
    } catch {
      return { status: 'recovery-required', taskId, requestId, shouldResume: false };
    }
    const updated = await downloads.search({ id: item.id });
    if (updated?.[0]?.state === 'complete')
      return { status: 'original-complete', taskId, requestId };
    if (!updated?.[0] || !['canceled', 'interrupted'].includes(updated[0].state))
      return { status: 'recovery-required', taskId, requestId };
    let erased = false;
    if (typeof downloads.erase === 'function') {
      try {
        await downloads.erase({ id: item.id });
        erased = true;
      } catch {
        // A canceled browser history entry is safe when it cannot be erased.
      }
    }
    return erased
      ? { status: 'confirmed', taskId, requestId, erased: true }
      : { status: 'confirmed', taskId, requestId };
  } catch (error) {
    return {
      status: 'browser-fallback',
      error: formatDownloadError(error),
      shouldResume: !taskPrepared,
    };
  }
}

export function formatDownloadError(error) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const value = error;
    const nested = value.error && typeof value.error === 'object' ? value.error : value;
    const code = typeof nested.code === 'string' ? nested.code : undefined;
    const message = typeof nested.message === 'string' ? nested.message : undefined;
    if (code && message) return `${code}: ${message}`;
    if (message) return message;
    try {
      return JSON.stringify(nested);
    } catch {
      return Object.prototype.toString.call(error);
    }
  }
  return String(error);
}

function extractTaskId(value) {
  let current = value;
  for (let depth = 0; depth < 4; depth++) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    const direct = current.id ?? current.taskId;
    if (typeof direct === 'string' && direct.length > 0) return direct;
    current = current.result;
  }
  return undefined;
}
