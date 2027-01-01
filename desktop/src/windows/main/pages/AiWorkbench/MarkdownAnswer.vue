<script lang="ts" setup>
import { computed } from 'vue';
import { Copy } from '@lucide/vue';
import { Marked, type Token } from 'marked';
import purifier from 'dompurify';
import { useWorkbench } from './workbench';

const w = useWorkbench();
const props = defineProps<{ text: string }>();
// Filter at the Markdown layer before parsing any HTML to prevent implicit subresource loads.
const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: () => '',
    image: () => '[远程图片已省略]',
    link: ({ text }) => text.replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
  },
});
type Part = { code: string; lang: string } | { html: string };
const parts = computed(() => {
  const result: Part[] = [];
  try {
    let pending: Token[] = [];
    const flush = () => {
      if (!pending.length) return;
      const html = purifier.sanitize(markdown.parser(pending), {
        ALLOWED_TAGS: [
          'p',
          'h1',
          'h2',
          'h3',
          'h4',
          'h5',
          'h6',
          'strong',
          'em',
          'del',
          'ul',
          'li',
          'ol',
          'table',
          'tr',
          'thead',
          'tbody',
          'th',
          'td',
          'hr',
          'blockquote',
          'pre',
          'code',
          'br',
        ],
        ALLOWED_ATTR: [],
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false,
      });
      result.push({ html });
      pending = [];
    };
    for (const token of markdown.lexer(props.text)) {
      if (token.type === 'code') {
        flush();
        result.push({ lang: token.lang || '代码', code: token.text });
      } else pending.push(token);
    }
    flush();
    return result;
  } catch {
    return [];
  }
});
</script>
<template>
  <div class="rich">
    <template v-for="(part, i) in parts" :key="i">
      <div v-if="'code' in part" class="code-block">
        <div class="bet">
          <span>{{ part.lang }}</span><gt-button
            variant="ghost"
            class="action link"
            @click="w.copy(part.code)"
            ><Copy class="ico" />复制代码</gt-button
          >
        </div>
        <pre><code>{{part.code}}</code></pre>
      </div>
      <div v-else v-html="part.html" />
    </template>
    <p v-if="!parts.length">{{ text }}</p>
  </div>
</template>
