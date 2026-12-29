import { defineComponent, h } from 'vue';
import { parseSafeMarkdown } from './safe-markdown.js';
import type { SafeMarkdownInline } from './safe-markdown.js';

function renderInlines(parts: SafeMarkdownInline[]) {
  return parts.map((part, partIndex) => {
    if (part.type === 'link')
      return h(
        'a',
        {
          key: partIndex,
          href: part.href,
          rel: 'noopener noreferrer',
          target: '_blank',
        },
        part.text,
      );
    if (part.type === 'strong') return h('strong', { key: partIndex }, part.text);
    if (part.type === 'em') return h('em', { key: partIndex }, part.text);
    if (part.type === 'code') return h('code', { key: partIndex }, part.text);
    return part.text;
  });
}

export default defineComponent({
  name: 'SafeMarkdown',
  props: { source: { type: String, required: true } },
  setup(props) {
    return () =>
      h(
        'div',
        { class: 'agent-message__body markdown-body' },
        parseSafeMarkdown(props.source).map((block, blockIndex) => {
          if (block.type === 'code') {
            return h('pre', { key: blockIndex }, [
              h('code', block.language ? { 'data-language': block.language } : {}, block.text),
            ]);
          }
          if (block.type === 'heading') {
            const tag = `h${Math.min(4, Math.max(2, block.level + 1))}`;
            return h(tag, { key: blockIndex }, renderInlines(block.children));
          }
          if (block.type === 'list') {
            return h(
              block.ordered ? 'ol' : 'ul',
              { key: blockIndex },
              block.items.map((item, idx) => h('li', { key: idx }, renderInlines(item))),
            );
          }
          if (block.type === 'table') {
            return h('div', { key: blockIndex, class: 'markdown-table-wrap' }, [
              h('table', [
                h('thead', [
                  h(
                    'tr',
                    block.headers.map((cell, idx) => h('th', { key: idx }, renderInlines(cell))),
                  ),
                ]),
                h(
                  'tbody',
                  block.rows.map((row, rIdx) =>
                    h(
                      'tr',
                      { key: rIdx },
                      row.map((cell, cIdx) => h('td', { key: cIdx }, renderInlines(cell))),
                    ),
                  ),
                ),
              ]),
            ]);
          }
          return h('p', { key: blockIndex }, renderInlines(block.children));
        }),
      );
  },
});
