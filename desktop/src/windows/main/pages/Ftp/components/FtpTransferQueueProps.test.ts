import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const componentPath = resolve(__dirname, 'FtpTransferQueue.vue');

describe('FtpTransferQueue props', () => {
  it('defaults the optional status filter for stale or independent mounts', () => {
    const source = readFileSync(componentPath, 'utf8');

    expect(source).toContain('withDefaults(defineProps');
    expect(source).toContain('statusFilter: null');
  });
});
