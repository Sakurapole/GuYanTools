export type TerminalBrokerMessage =
  | { type: 'hello'; token: string }
  | { type: 'create'; command: string; cwd?: string; args?: string[]; env?: Record<string, string>; rows: number; cols: number; pixelWidth: number; pixelHeight: number }
  | { type: 'data'; data: string }
  | { type: 'write'; data: string }
  | { type: 'resize'; rows: number; cols: number; pixelWidth: number; pixelHeight: number }
  | { type: 'state'; status: string; processId?: number }
  | { type: 'exit'; exitCode?: number; signal?: string }
  | { type: 'error'; message: string }
  | { type: 'close' };

export function encodeBrokerFrame(message: TerminalBrokerMessage): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const frame = Buffer.allocUnsafe(4 + body.length);
  frame.writeUInt32LE(body.length, 0);
  body.copy(frame, 4);
  return frame;
}

export function decodeBrokerFrames(buffer: Buffer): { messages: TerminalBrokerMessage[]; rest: Buffer } {
  const messages: TerminalBrokerMessage[] = [];
  let offset = 0;
  while (buffer.length - offset >= 4) {
    const length = buffer.readUInt32LE(offset);
    if (length > 16 * 1024 * 1024) throw new Error('terminal broker frame too large');
    if (buffer.length - offset - 4 < length) break;
    const body = buffer.subarray(offset + 4, offset + 4 + length).toString('utf8');
    const parsed = JSON.parse(body) as TerminalBrokerMessage;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
      throw new Error('invalid terminal broker message');
    }
    messages.push(parsed);
    offset += 4 + length;
  }
  return { messages, rest: buffer.subarray(offset) };
}