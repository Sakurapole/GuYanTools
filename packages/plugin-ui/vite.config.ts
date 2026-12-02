import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    {
      name: 'preserve-react-client-directive',
      transform(code, id) {
        if (!id.replaceAll('\\', '/').endsWith('/src/generated/react/components.ts')) {
          return null;
        }

        const directiveEnd = code.indexOf('\n');
        if (directiveEnd === -1 || !code.slice(0, directiveEnd).includes('use client')) {
          return null;
        }

        return code.slice(directiveEnd + 1);
      },
      renderChunk(code, chunk) {
        if (chunk.name !== 'react') return null;
        return `"use client";\n${code}`;
      },
    },
  ],
  build: {
    lib: {
      entry: {
        index: path.resolve('src/index.ts'),
        vue: path.resolve('src/vue.ts'),
        react: path.resolve('src/react.ts'),
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      external: [
        'react',
        'vue',
        '@guyantools/ui-core',
        '@stencil/react-output-target/runtime',
        /^@guyantools\/ui-core\//,
      ],
    },
    outDir: 'dist',
    emptyOutDir: true,
  },
});
