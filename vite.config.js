import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// `base: './'` keeps the build portable: it works from GitHub Pages, a sub-folder,
// a file:// unzip, or any static host without re-configuring paths.
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    outDir: 'dist',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        embed: resolve(__dirname, 'embed.html')
      }
    }
  },
  server: { port: 5173, open: true }
});
