import { describe, expect, it } from 'vitest';
import { parseSafeMarkdown, safeTraceSummary } from './safe-markdown';

describe('agent workbench safe rendering', () => {
  it('escapes HTML and does not emit script or event-handler markup', () => {
    const blocks = parseSafeMarkdown('<img src=x onerror=alert(1)> <script>alert(1)</script>');
    expect(blocks).toEqual([
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: '<img src=x onerror=alert(1)> <script>alert(1)</script>' },
        ],
      },
    ]);
  });

  it('allows safe links and renders unsafe protocols as text', () => {
    const blocks = parseSafeMarkdown(
      '[docs](https://example.test/a) [bad](javascript:alert(1)) [credential](https://user:secret@example.test)',
    );
    expect(blocks).toEqual([
      {
        type: 'paragraph',
        children: [
          { type: 'link', text: 'docs', href: 'https://example.test/a' },
          {
            type: 'text',
            text: ' [bad](javascript:alert(1)) [credential](https://user:secret@example.test)',
          },
        ],
      },
    ]);
  });

  it('renders code blocks without interpreting embedded HTML', () => {
    expect(parseSafeMarkdown('```ts\nconst value = "<script>";\n```')).toEqual([
      { type: 'code', language: 'ts', text: 'const value = "<script>";' },
    ]);
  });

  it('hides credential fields in tool trace summaries', () => {
    const summary = safeTraceSummary({
      url: 'https://fixture.test/?token=hidden',
      Authorization: 'Bearer hidden',
    });
    expect(summary).not.toContain('Bearer hidden');
    expect(summary).not.toContain('Authorization');
  });
});
