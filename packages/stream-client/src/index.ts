export interface SseMessage {
  readonly id: string;
  readonly event: string;
  readonly data: string;
}

export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let line = '';
  let afterCr = false;
  let id = '';
  let event = '';
  let data: string[] = [];
  let size = 0;
  let finished = false;

  function consumeLine(text: string): SseMessage | undefined {
    if (!text) {
      const message = data.length
        ? { id, event: event || 'message', data: data.join('\n') }
        : undefined;
      data = [];
      event = '';
      size = 0;
      return message;
    }
    if (text.startsWith(':')) return undefined;
    const colon = text.indexOf(':');
    const field = colon < 0 ? text : text.slice(0, colon);
    const value = colon < 0 ? '' : text.slice(colon + 1).replace(/^ /, '');
    if (field === 'id' && !value.includes('\0')) id = value;
    if (field === 'event') event = value;
    if (field === 'data') {
      size += value.length + 1;
      if (size > 65_536) throw new Error('SSE message exceeds its size limit.');
      data.push(value);
    }
    return undefined;
  }
  try {
    while (true) {
      const chunk = await reader.read();
      const decoded = decoder.decode(chunk.value, { stream: !chunk.done });
      let index = 0;
      while (index < decoded.length) {
        if (afterCr) {
          afterCr = false;
          if (decoded.charCodeAt(index) === 10) {
            index += 1;
            continue;
          }
        }
        const cr = decoded.indexOf('\r', index);
        const lf = decoded.indexOf('\n', index);
        const breakAt = cr === -1 ? lf : lf === -1 ? cr : cr < lf ? cr : lf;
        if (breakAt === -1) {
          line += decoded.slice(index);
          if (line.length > 65_536) throw new Error('SSE line exceeds its size limit.');
          break;
        }
        line += decoded.slice(index, breakAt);
        if (line.length > 65_536) throw new Error('SSE line exceeds its size limit.');
        afterCr = decoded.charCodeAt(breakAt) === 13;
        const message = consumeLine(line);
        line = '';
        if (message) yield message;
        index = breakAt + 1;
      }
      if (chunk.done) {
        finished = true;
        return;
      }
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
