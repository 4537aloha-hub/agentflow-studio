import { defineComponent, h } from 'vue';
import { parseSafeMarkdown } from './safe-markdown.js';

export default defineComponent({
  name: 'SafeMarkdown',
  props: { source: { type: String, required: true } },
  setup(props) {
    return () =>
      h(
        'div',
        { class: 'agent-message__body markdown-body' },
        parseSafeMarkdown(props.source).map((block, blockIndex) =>
          block.type === 'code'
            ? h('pre', { key: blockIndex }, [
                h('code', block.language ? { 'data-language': block.language } : {}, block.text),
              ])
            : h(
                'p',
                { key: blockIndex },
                block.children.map((part, partIndex) => {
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
                }),
              ),
        ),
      );
  },
});
