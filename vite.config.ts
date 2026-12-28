import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
const processingBanner='/*! Local Document Preprocessor: generated, bundled and minified application code; not unmodified upstream sources. Third-party notices: /licenses/index.html */';

const webPageApi = {
  name: 'web-page-api',
  configureServer({ middlewares }: import('vite').ViteDevServer) {
    middlewares.use('/api/web-page', async (req, res) => {
      const { default: webPage } = await import('./server/web-page.mjs');
      await webPage(req, res);
    });
  },
};

export default defineConfig(({ mode }) => ({
  plugins: [react(),webPageApi],
  // Prebundle parser dependencies before first input to avoid a dev reload.
  optimizeDeps: {entries:['index.html'],include:['jsonc-parser','unified','remark-parse','remark-gfm','@embedpdf/pdfium','@firecrawl/anydoc-wasm','fflate','pdf-lib','@mermaid-js/mermaid-base','@mermaid-js/diagram-flowchart']},
  server: {watch:{ignored:['**/tmp/**','**/experiments/**']}},
  resolve: {
    // The package exposes a DOM decoder under the generic browser condition
    // and a DOM-free decoder for workers. Vite resolves the browser condition
    // while bundling workers, so pin the worker-safe implementation explicitly.
    alias: {
      'decode-named-character-reference': fileURLToPath(
        new URL('./node_modules/decode-named-character-reference/index.js', import.meta.url),
      ),
    },
  },
  worker: {
    // JSON uses the v13 modules in a classic IIFE worker. Vite also inlines
    // converter imports into its worker bundle; mixed-WASM regression covers it.
    format: 'iife' as const,
    rolldownOptions: {output:{postBanner:processingBanner}},
  },
  build: {
    target: 'es2022',
    ...(mode === 'local-mcp' ? {outDir:'tools/local-mcp/dist', copyPublicDir:false} : {}),
    rolldownOptions: {
      ...(mode === 'local-mcp' ? {input:'tools/local-mcp/engine.html'} : {}),
      output:{postBanner:processingBanner},
    },
  },
  test: {
    // Avoid desktop fork fanout; physical/browser scripts also run serially.
    maxWorkers: 1,
    fileParallelism: false,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: true,
    include: ['src/**/*.test.{ts,tsx}'],
  },
}));
