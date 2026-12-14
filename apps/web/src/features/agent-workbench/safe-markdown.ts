export function safeMarkdownLink(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (!['https:', 'http:', 'mailto:'].includes(url.protocol)) return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export type SafeMarkdownInline =
  | { type: 'text' | 'strong' | 'em' | 'code'; text: string }
  | { type: 'link'; text: string; href: string };

export type SafeMarkdownBlock =
  | { type: 'paragraph'; children: SafeMarkdownInline[] }
  | { type: 'code'; text: string; language: string };

function parseInline(source: string): SafeMarkdownInline[] {
  const token =
    /\[([^\]]{1,500})\]\(([^\s)<>]{1,2048})\)|`([^`\n]{1,1000})`|\*\*([^*\n]{1,1000})\*\*|(^|\s)\*([^*\n]{1,1000})\*(?=\s|$)/g;
  const parts: SafeMarkdownInline[] = [];
  const addText = (text: string) => {
    const previous = parts.at(-1);
    if (previous?.type === 'text') previous.text += text;
    else if (text) parts.push({ type: 'text', text });
  };
  let cursor = 0;
  for (const match of source.matchAll(token)) {
    const index = match.index ?? 0;
    if (index > cursor) addText(source.slice(cursor, index));
    if (match[1] !== undefined && match[2] !== undefined) {
      const href = safeMarkdownLink(match[2]);
      if (href) parts.push({ type: 'link', text: match[1], href });
      else addText(match[0]);
    } else if (match[3] !== undefined) {
      parts.push({ type: 'code', text: match[3] });
    } else if (match[4] !== undefined) {
      parts.push({ type: 'strong', text: match[4] });
    } else if (match[5] !== undefined) {
      addText(match[5]);
      parts.push({ type: 'em', text: match[6] ?? '' });
    }
    cursor = index + match[0].length;
  }
  if (cursor < source.length) addText(source.slice(cursor));
  return parts;
}

function paragraphBlocks(source: string): SafeMarkdownBlock[] {
  return source
    .split(/\n\s*\n/)
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => ({ type: 'paragraph', children: parseInline(text) }));
}

/** Returns text-only nodes and a small safe Markdown subset; Vue renders text as escaped nodes. */
export function parseSafeMarkdown(source: string): SafeMarkdownBlock[] {
  const blocks: SafeMarkdownBlock[] = [];
  const fences = /```([^\n`]*)\n([\s\S]*?)```/g;
  let cursor = 0;
  for (const match of source.matchAll(fences)) {
    const index = match.index ?? 0;
    blocks.push(...paragraphBlocks(source.slice(cursor, index)));
    blocks.push({
      type: 'code',
      language: (match[1] ?? '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 30),
      text: (match[2] ?? '').replace(/\n$/, ''),
    });
    cursor = index + match[0].length;
  }
  blocks.push(...paragraphBlocks(source.slice(cursor)));
  if (!blocks.length && source.trim()) blocks.push(...paragraphBlocks(source));
  return blocks;
}

export function safeTraceSummary(value: unknown): string {
  const seen = new WeakSet<object>();
  const clean = (input: unknown, depth = 0): unknown => {
    if (depth > 8) return '[内容已折叠]';
    if (typeof input === 'string') {
      const noBearer = input.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1[已隐藏]');
      try {
        const url = new URL(noBearer);
        if (!['http:', 'https:'].includes(url.protocol)) return noBearer;
        url.username = '';
        url.password = '';
        for (const key of [...url.searchParams.keys()]) {
          if (/(authorization|cookie|api.?key|token|secret|password)/i.test(key))
            url.searchParams.set(key, '[已隐藏]');
        }
        return url.toString();
      } catch {
        return noBearer;
      }
    }
    if (Array.isArray(input)) return input.slice(0, 30).map((item) => clean(item, depth + 1));
    if (typeof input !== 'object' || input === null) return input;
    if (seen.has(input)) return '[循环引用]';
    seen.add(input);
    return Object.fromEntries(
      Object.entries(input)
        .filter(([key]) => !/(authorization|cookie|api.?key|token|secret|password)/i.test(key))
        .slice(0, 40)
        .map(([key, item]) => [key, clean(item, depth + 1)]),
    );
  };
  const serialized = JSON.stringify(clean(value), null, 2) ?? 'null';
  return serialized.length > 4_000 ? `${serialized.slice(0, 4_000)}\n…（已截断）` : serialized;
}
