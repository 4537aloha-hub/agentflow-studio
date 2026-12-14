import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadDocument } from './datasets';
import { setAccessToken } from './http';

describe('knowledge document downloads', () => {
  afterEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
  });

  it('decodes RFC 5987 UTF-8 filenames and keeps the downloaded bytes', async () => {
    const content = new TextEncoder().encode('原始文件内容');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(content, {
        headers: {
          'Content-Disposition':
            'attachment; filename="____.txt"; filename*=UTF-8\'\'%E4%B8%AD%E6%96%87.txt',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const downloaded = await downloadDocument('workspace-1', 'dataset-1', 'document-1');

    expect(downloaded.filename).toBe('中文.txt');
    expect([...new Uint8Array(await downloaded.blob.arrayBuffer())]).toEqual([...content]);
  });

  it('falls back to the safe ASCII filename if the extended value is malformed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('bytes', {
          headers: {
            'Content-Disposition':
              'attachment; filename="safe-name.txt"; filename*=UTF-8\'\'%E0%A4%A',
          },
        }),
      ),
    );

    const downloaded = await downloadDocument('workspace-1', 'dataset-1', 'document-1');
    expect(downloaded.filename).toBe('safe-name.txt');
  });
});
