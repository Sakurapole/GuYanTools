import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatDownloadError,
  getDownloadCandidateReason,
  isReproducibleDownload,
  selectTakeoverAction,
  takeoverDownload,
} from '../download-adapter.js';

test('formats structured host errors without collapsing them to object text', () => {
  assert.equal(
    formatDownloadError({ code: 'TOOL_UNAVAILABLE', message: 'NATIVE_CORE_ARTIFACT_UNAVAILABLE' }),
    'TOOL_UNAVAILABLE: NATIVE_CORE_ARTIFACT_UNAVAILABLE'
  );
  assert.equal(
    formatDownloadError({ error: { code: 'PLUGIN_FAILED', message: 'worker stopped' } }),
    'PLUGIN_FAILED: worker stopped'
  );
});

test('accepts public HTTP GET downloads only', () => {
  assert.equal(
    isReproducibleDownload({ state: 'in_progress', url: 'https://example.com/a.zip' }),
    true
  );
  assert.equal(
    isReproducibleDownload({
      state: 'in_progress',
      url: 'https://example.com/a.zip',
      danger: 'safe',
    }),
    true
  );
  assert.equal(
    isReproducibleDownload({
      state: 'in_progress',
      url: 'https://example.com/a.zip',
      method: 'GET',
    }),
    true
  );
  assert.equal(
    isReproducibleDownload({
      state: 'in_progress',
      url: 'blob:https://example.com/x',
      method: 'GET',
    }),
    false
  );
  assert.equal(
    isReproducibleDownload({ state: 'in_progress', url: 'https://example.com/a', method: 'POST' }),
    false
  );
  assert.equal(
    isReproducibleDownload({ state: 'in_progress', url: 'https://127.0.0.1/a', method: 'GET' }),
    false
  );
  assert.equal(
    isReproducibleDownload({
      state: 'in_progress',
      url: 'https://example.com/a',
      danger: 'dangerous',
      method: 'GET',
    }),
    false
  );
  assert.equal(
    getDownloadCandidateReason({
      state: 'in_progress',
      url: 'https://example.com/a',
      danger: 'safe',
    }),
    undefined
  );
});
test('selects authorized takeover contribution', () => {
  const action = {
    bindingId: 'takeover',
    trigger: 'downloads.created',
    mode: 'takeover',
    fields: ['downloadUrl'],
  };
  assert.equal(
    selectTakeoverAction(
      { actions: [action] },
      { state: 'in_progress', url: 'https://example.com/a', method: 'GET' }
    ),
    action
  );
});
test('cancels original after prepared and confirms terminal browser state', async () => {
  const calls = [];
  const downloads = {
    cancel: async (id) => calls.push(['cancel', id]),
    resume: async (id) => calls.push(['resume', id]),
    erase: async (query) => calls.push(['erase', query]),
    search: async () => [{ state: 'interrupted' }],
  };
  const result = await takeoverDownload(
    { id: 4, state: 'in_progress', url: 'https://example.com/a' },
    { bindingId: 'takeover' },
    async () => ({ result: { id: 'task-4' } }),
    downloads
  );
  assert.deepEqual(result, { status: 'confirmed', taskId: 'task-4', requestId: '4', erased: true });
  assert.deepEqual(calls, [
    ['cancel', 4],
    ['erase', { id: 4 }],
  ]);
});
test('unwraps the host and plugin result envelopes before handoff', async () => {
  const downloads = {
    cancel: async () => {},
    resume: async () => {},
    search: async () => [{ state: 'interrupted' }],
  };
  const result = await takeoverDownload(
    { id: 8, state: 'in_progress', url: 'https://example.com/a' },
    { bindingId: 'takeover' },
    async () => ({
      ok: true,
      result: {
        accepted: true,
        result: { status: 'prepared', result: { id: 'task-8' } },
      },
    }),
    downloads
  );
  assert.deepEqual(result, { status: 'confirmed', taskId: 'task-8', requestId: '8' });
});
test('does not confirm or start duplicate task when original completed', async () => {
  const downloads = {
    cancel: async () => {},
    resume: async () => {},
    search: async () => [{ state: 'complete' }],
  };
  const result = await takeoverDownload(
    { id: 6, state: 'in_progress', url: 'https://example.com/a' },
    { bindingId: 'takeover' },
    async () => ({ result: { id: 'task-6' } }),
    downloads
  );
  assert.equal(result.status, 'original-complete');
});
test('reports recovery-required when cancel outcome is ambiguous', async () => {
  const downloads = {
    cancel: async () => {
      throw new Error('unknown');
    },
    resume: async () => {},
    search: async () => [],
  };
  const result = await takeoverDownload(
    { id: 7, state: 'in_progress', url: 'https://example.com/a' },
    { bindingId: 'takeover' },
    async () => ({ result: { id: 'task-7' } }),
    downloads
  );
  assert.equal(result.status, 'recovery-required');
});
test('resumes original when plugin preparation fails', async () => {
  const calls = [];
  const downloads = {
    cancel: async () => calls.push('cancel'),
    resume: async () => calls.push('resume'),
    search: async () => [],
  };
  const result = await takeoverDownload(
    { id: 5, state: 'in_progress', url: 'https://example.com/a' },
    { bindingId: 'takeover' },
    async () => {
      throw new Error('offline');
    },
    downloads
  );
  assert.equal(result.status, 'browser-fallback');
  assert.deepEqual(calls, []);
  assert.equal(result.shouldResume, true);
});
test('does not create a handoff when the plugin returns no task id', async () => {
  const result = await takeoverDownload(
    { id: 9, state: 'in_progress', url: 'https://example.com/a' },
    { bindingId: 'takeover' },
    async () => ({ ok: true, result: { status: 'prepared' } }),
    { cancel: async () => {}, search: async () => [] }
  );
  assert.deepEqual(result, {
    status: 'browser-fallback',
    reason: 'prepared-task-id-missing',
    shouldResume: true,
  });
  assert.equal(result.requestId, undefined);
});
