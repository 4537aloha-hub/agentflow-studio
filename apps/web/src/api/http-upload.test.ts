import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiUpload, setAccessToken } from './http';

class TestXhr {
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  onload: (() => void) | null = null;
  status = 201;
  responseText = '';
  headers = new Map<string, string>();
  body: FormData | null = null;
  static instance: TestXhr;
  static nextStatus = 201;
  static nextResponse = '{"id":"saved-document"}';

  constructor() {
    TestXhr.instance = this;
    this.status = TestXhr.nextStatus;
    this.responseText = TestXhr.nextResponse;
  }

  open() {}
  setRequestHeader(name: string, value: string) {
    this.headers.set(name, value);
  }
  send(body: FormData) {
    this.body = body;
    this.upload.onprogress?.({ lengthComputable: true, loaded: 25, total: 100 } as ProgressEvent);
    this.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 } as ProgressEvent);
    this.onload?.();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
  TestXhr.nextStatus = 201;
  TestXhr.nextResponse = '{"id":"saved-document"}';
});

describe('multipart upload transport', () => {
  it('reports actual XHR transfer progress and sends authenticated multipart with idempotency', async () => {
    vi.stubGlobal('XMLHttpRequest', TestXhr);
    setAccessToken('test-access-token');
    const form = new FormData();
    form.append('file', new Blob(['file bytes']), 'notes.txt');
    const updates: number[] = [];
    const result = await apiUpload<{ id: string }>(
      '/workspaces/workspace/datasets/dataset/documents',
      form,
      'stable-upload-id',
      (state) => updates.push(state.percent),
    );

    expect(result).toEqual({ id: 'saved-document' });
    expect(updates).toEqual([25, 100]);
    expect(TestXhr.instance.headers.get('Authorization')).toBe('Bearer test-access-token');
    expect(TestXhr.instance.headers.get('Idempotency-Key')).toBe('stable-upload-id');
    expect(TestXhr.instance.headers.has('Content-Type')).toBe(false);
    expect(TestXhr.instance.body).toBe(form);
  });

  it('returns the backend error instead of inventing upload success', async () => {
    vi.stubGlobal('XMLHttpRequest', TestXhr);
    TestXhr.nextStatus = 413;
    TestXhr.nextResponse = '{"code":"DOCUMENT_TOO_LARGE","message":"文件过大"}';
    const form = new FormData();
    const result = apiUpload('/upload', form, 'stable-upload-id', () => undefined);
    await expect(result).rejects.toMatchObject({ status: 413, code: 'DOCUMENT_TOO_LARGE' });
  });
});
