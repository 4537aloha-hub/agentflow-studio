import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import SafeMarkdown from './SafeMarkdown';

describe('SafeMarkdown component', () => {
  it('renders source markup only as text nodes', () => {
    const wrapper = mount(SafeMarkdown, {
      props: { source: '<img src=x onerror=alert(1)> <script>alert(1)</script>' },
    });

    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.find('script').exists()).toBe(false);
    expect(wrapper.text()).toContain('<img src=x onerror=alert(1)>');
  });

  it('renders safe links and code while rejecting unsafe link protocols', () => {
    const wrapper = mount(SafeMarkdown, {
      props: {
        source: '[docs](https://example.test/a) [bad](javascript:alert(1))\n\n```ts\n<x>\n```',
      },
    });

    expect(wrapper.find('a[href="https://example.test/a"]').attributes('rel')).toBe(
      'noopener noreferrer',
    );
    expect(wrapper.find('a[href^="javascript:"]').exists()).toBe(false);
    expect(wrapper.find('pre code').text()).toBe('<x>');
  });
});
