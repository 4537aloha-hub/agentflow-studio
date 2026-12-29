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
  | { type: 'heading'; level: 1 | 2 | 3 | 4; children: SafeMarkdownInline[] }
  | { type: 'list'; ordered: boolean; items: SafeMarkdownInline[][] }
  | { type: 'table'; headers: SafeMarkdownInline[][]; rows: SafeMarkdownInline[][][] }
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

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function paragraphBlocks(source: string): SafeMarkdownBlock[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: SafeMarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown heading (# ~ ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1]!.length as 1 | 2 | 3 | 4,
        children: parseInline(headingMatch[2]!.trim()),
      });
      i += 1;
      continue;
    }

    // GFM Markdown table
    const nextLine = lines[i + 1] ?? '';
    if (trimmed.includes('|') && isTableSeparator(nextLine)) {
      const headers = splitTableRow(trimmed).map((cell) => parseInline(cell));
      const rows: SafeMarkdownInline[][][] = [];
      i += 2;
      while (i < lines.length) {
        const rowLine = (lines[i] ?? '').trim();
        if (!rowLine || !rowLine.includes('|')) break;
        const cells = splitTableRow(rowLine);
        while (cells.length < headers.length) cells.push('');
        rows.push(cells.slice(0, headers.length).map((cell) => parseInline(cell)));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Unordered or ordered list
    const unorderedMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    const orderedMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (unorderedMatch || orderedMatch) {
      const ordered = Boolean(orderedMatch);
      const items: SafeMarkdownInline[][] = [];
      while (i < lines.length) {
        const itemLine = (lines[i] ?? '').trim();
        const match = ordered ? /^\d+\.\s+(.+)$/.exec(itemLine) : /^[-*+]\s+(.+)$/.exec(itemLine);
        if (!match) break;
        items.push(parseInline(match[1]!.trim()));
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Regular paragraph until blank line or next block syntax
    const paragraphLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = (lines[i] ?? '').trim();
      if (!next) break;
      if (
        /^#{1,4}\s+/.test(next) ||
        /^[-*+]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        (next.includes('|') && isTableSeparator(lines[i + 1] ?? ''))
      ) {
        break;
      }
      paragraphLines.push(next);
      i += 1;
    }
    blocks.push({ type: 'paragraph', children: parseInline(paragraphLines.join('\n')) });
  }

  return blocks;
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
