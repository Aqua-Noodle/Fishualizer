import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  define: {
    __BUILD_NUMBER__: JSON.stringify(Number(process.env.BUILD_NUMBER || 0)),
  },
  build: { outDir: 'dist', assetsInlineLimit: 0 },
});
