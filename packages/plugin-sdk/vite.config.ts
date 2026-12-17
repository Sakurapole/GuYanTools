import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: {
      entry: { index: 'src/index.ts', vue: 'src/remote_vue.ts' },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rollupOptions: { external: ['vue'] },
    outDir: 'dist',
    emptyOutDir: false,
  },
});
