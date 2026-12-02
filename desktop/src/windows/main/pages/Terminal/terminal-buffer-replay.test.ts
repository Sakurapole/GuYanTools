import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import {
  setTerminalReplayInputSuppressed,
  shouldSuppressTerminalResponses,
} from './terminal-buffer-replay';

describe('shouldSuppressTerminalResponses', () => {
  it('suppresses responses while replaying an initial or replaced buffer', () => {
    expect(shouldSuppressTerminalResponses('', 'vim output', false)).toBe(true);
    expect(shouldSuppressTerminalResponses('old output', 'new output', true)).toBe(true);
  });

  it('allows responses for a live buffer append', () => {
    expect(shouldSuppressTerminalResponses('', 'first live output', true)).toBe(false);
    expect(shouldSuppressTerminalResponses('old output', 'old output\r\nnext output', true)).toBe(
      false
    );
  });

  it('blocks all xterm-generated responses while replaying a buffer', async () => {
    const terminal = new Terminal();
    const responses: string[] = [];
    terminal.onData((data) => responses.push(data));
    const restoreInput = setTerminalReplayInputSuppressed(terminal, true);

    await new Promise<void>((resolve) => {
      terminal.write(
        '\u001b[>c\u001b[?1;2$p\u001b[?6n\u001b]10;?\u001b\\',
        resolve
      );
    });

    restoreInput();
    terminal.dispose();
    expect(responses).toEqual([]);
  });

  it('restores the previous xterm stdin state after replay', () => {
    const target = { options: { disableStdin: false } };
    const restoreInput = setTerminalReplayInputSuppressed(target, true);

    expect(target.options.disableStdin).toBe(true);
    restoreInput();
    expect(target.options.disableStdin).toBe(false);

    const alreadyDisabled = { options: { disableStdin: true } };
    const restoreUnchanged = setTerminalReplayInputSuppressed(alreadyDisabled, false);
    expect(alreadyDisabled.options.disableStdin).toBe(true);
    restoreUnchanged();
    expect(alreadyDisabled.options.disableStdin).toBe(true);
  });
});
