import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'webview-ui',
  plugins: [react()],
  build: {
    outDir: '../webview-dist',
    emptyOutDir: true,
    modulePreload: false,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/index.js',
        // Mermaid's chunks, one for each kind of diagram and what they share
        // (`webview-ui/src/diagram.ts`), and beside the panel the two helpers
        // that it shares with them.
        chunkFileNames: ({ name }) =>
          name === 'preload' || name === 'rolldown-runtime' ? 'assets/[name].js' : 'assets/diagrams/[name].js',
        // Left alone, Vite's import helper lands in the panel, and a diagram
        // that imports the panel starts a second one: `test/bundleLoads.test.ts`.
        codeSplitting: { groups: [{ name: 'preload', test: 'vite/preload-helper' }] },
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
