import { describe, expect, it, vi } from 'vitest';
import { readSse } from '../src/index.js';

function byteStream(text: string) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
}

describe('SSE framing', () => {
  it('decodes individually split UTF-8 bytes, CRLF, comments and multi-line data', async () => {
    const input =
      ': heartbeat\r\n\r\nid: 3\r\nevent: node.completed\rdata: 中文\ndata: 第二行\r\n\r\n';
    expect(await Array.fromAsync(readSse(byteStream(input)))).toEqual([
      { id: '3', event: 'node.completed', data: '中文\n第二行' },
    ]);
  });

  it('discards an incomplete event at EOF', async () => {
    expect(await Array.fromAsync(readSse(byteStream('id: 1\ndata: incomplete\n')))).toEqual([]);
  });

  it('bounds an oversized event', async () => {
    const body = new Response(`data: ${'x'.repeat(65_537)}\n\n`).body!;
    await expect(Array.fromAsync(readSse(body))).rejects.toThrow('size limit');
  });

  it('cancels and unlocks the body on early termination', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: hello\n\n'));
      },
      cancel,
    });
    const generator = readSse(body);
    expect((await generator.next()).value).toEqual({ id: '', event: 'message', data: 'hello' });
    await generator.return(undefined);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });
});
