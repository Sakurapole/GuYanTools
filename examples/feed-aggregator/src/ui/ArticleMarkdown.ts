import { marked, type MarkedToken, type Token, type Tokens } from 'marked';
import { defineComponent, h, type PropType, type VNode } from 'vue';
import { decodeEntities, resolveHttpUrl } from '../parsers/text';

type Child = VNode | string | null;
const HEADINGS = ['h3', 'h4', 'h4', 'h4', 'h4', 'h4'];
const MAX_TOKENS = 180;
const MAX_DEPTH = 10;

export default defineComponent({
  props: {
    content: { type: String, required: true },
    baseUrl: { type: String, required: true },
    plainText: Boolean,
    onOpenLink: { type: Function as PropType<(url: string) => void>, required: true },
  },
  setup(props) {
    return () => {
      const content = props.content.slice(0, 4000);
      const plain = () =>
        h('div', { class: 'fa-reader__body' }, [h('p', { class: 'fa-markdown-plain' }, content)]);
      if (props.plainText) return plain();

      let remaining = MAX_TOKENS;
      let exceedsLimits = false;

      function withinLimits(depth: number) {
        if (--remaining >= 0 && depth <= MAX_DEPTH) return true;
        exceedsLimits = true;
        return false;
      }

      function renderTokens(tokens: Token[], depth: number): Child[] {
        return tokens.map((token) => renderToken(token as MarkedToken, depth));
      }

      function renderRow(cells: Tokens.TableCell[], depth: number) {
        if (!withinLimits(depth)) return null;
        return h(
          'tr',
          cells.map((cell) => {
            if (!withinLimits(depth + 1)) return null;
            return h(
              cell.header ? 'th' : 'td',
              { style: { textAlign: cell.align ?? 'left' } },
              renderTokens(cell.tokens, depth + 2)
            );
          })
        );
      }

      function renderToken(token: MarkedToken, depth: number): Child {
        if (!withinLimits(depth)) return null;
        const nested = (tokens: Token[]) => renderTokens(tokens, depth + 1);
        switch (token.type) {
          case 'paragraph':
            return h('p', nested(token.tokens));
          case 'heading':
            return h(HEADINGS[token.depth - 1] ?? 'h4', nested(token.tokens));
          case 'strong':
          case 'em':
            return h(token.type, nested(token.tokens));
          case 'del':
            return h('span', { class: 'fa-markdown-strike' }, nested(token.tokens));
          case 'blockquote':
            return h('div', { class: 'fa-markdown-quote' }, nested(token.tokens));
          case 'code':
            return h('div', { class: 'fa-markdown-code-block' }, token.text);
          case 'codespan':
            return h('span', { class: 'fa-markdown-code' }, token.text);
          case 'list':
            return h(token.ordered ? 'ol' : 'ul', nested(token.items));
          case 'list_item':
            return h('li', nested(token.tokens));
          case 'checkbox':
            return h('input', { type: 'checkbox', disabled: true, checked: token.checked });
          case 'table':
            return h('div', { class: 'fa-markdown-table' }, [
              h('table', [
                h('thead', [renderRow(token.header, depth + 1)]),
                h(
                  'tbody',
                  token.rows.map((row) => renderRow(row, depth + 1))
                ),
              ]),
            ]);
          case 'link': {
            const url = resolveHttpUrl(token.href, props.baseUrl);
            const label = nested(token.tokens);
            if (!url.startsWith('https://')) return h('span', label);
            return h(
              'button',
              {
                class: 'fa-markdown-link',
                type: 'button',
                onClick: () => props.onOpenLink(url),
              },
              label
            );
          }
          case 'image':
            return decodeEntities(token.text);
          case 'text':
            return token.tokens ? h('span', nested(token.tokens)) : decodeEntities(token.text);
          case 'escape':
            return token.text;
          case 'br':
          case 'hr':
            return h(token.type);
          case 'html':
            return token.text;
          default:
            return null;
        }
      }

      try {
        const children = renderTokens(marked.lexer(content, { gfm: true }), 0);
        return exceedsLimits ? plain() : h('div', { class: 'fa-reader__body' }, children);
      } catch {
        return plain();
      }
    };
  },
});
