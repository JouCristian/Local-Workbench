import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { splashScreens } from './scripts/splash-screens.mjs';
import { performWebSearch } from './functions/api/web-search.js';

const fromConfig = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  worker: {format:'es'},
  optimizeDeps:{exclude:['@jsquash/webp']},
  plugins: [
    react(),
    {
      name: 'workbench-strands-license',
      async generateBundle() {
        for(const pkg of ['@jsquash/webp','wasm-feature-detect']){
          this.emitFile({type:'asset',fileName:'licenses/'+pkg.replace('/','-')+'-LICENSE.txt',source:await readFile(fromConfig('node_modules/'+pkg+'/LICENSE'))});
        }
        this.emitFile({
          type: 'asset',
          fileName: 'licenses/react-bits-LICENSE.md',
          source: await readFile(fromConfig('../licenses/react-bits-LICENSE.md')),
        });
      },
    },
    {
      name: 'workbench-web-search-dev',
      configureServer(server) {
        server.middlewares.use('/api/web-search', async (req, res) => {
          try {
            let query = '';
            let limit = 5;
            if (req.method === 'GET') {
              const url = new URL(req.url || '/', 'http://localhost');
              query = (url.searchParams.get('q') || '').trim();
              limit = Number(url.searchParams.get('limit') || 5);
            } else {
              const chunks = [];
              for await (const chunk of req) chunks.push(chunk);
              const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
              query = typeof body?.query === 'string' ? body.query.trim() : '';
              limit = Number(body?.limit || 5);
            }
            if (!query) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: false, error: '搜索关键词不能为空' }));
              return;
            }
            const data = await performWebSearch(query, limit);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: true, ...data }));
          } catch {
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: '联网搜索暂时不可用' }));
          }
        });
      },
    },
    {
      name: 'workbench-ios-startup-images',
      transformIndexHtml() {
        return splashScreens.map(({ width, height, ratio, path }) => ({
          tag: 'link',
          attrs: {
            rel: 'apple-touch-startup-image',
            href: path,
            media: `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait)`,
          },
        }));
      },
    },
  ],
  resolve: { dedupe: ['react', 'react-dom', 'zod'] },
  build: {
    rollupOptions: {
      output: {
        // Isolate from stale SPA fallback cached under the previous asset path.
        chunkFileNames: 'assets/mobile-[name]-[hash].js',
        assetFileNames: 'assets/wb-[name]-[hash][extname]',
        manualChunks: {
          react: ['react', 'react-dom/client'],
          schema: ['zod'],
          icons: ['lucide-react'],
          supabase: ['@supabase/supabase-js'],
          assistant: [fromConfig('./src/assistant-agent.ts'), fromConfig('./src/AssistantPage.tsx')],
        },
      },
    },
  },
  server: {
    fs: {
      allow: [
        fromConfig('./'),
        fromConfig('../src/data/auth-captcha.ts'),
        fromConfig('../src/domain/dates.ts'),
        fromConfig('../src/domain/model.ts'),
        fromConfig('../src/domain/records.ts'),
        fromConfig('../src/vendor/strands'),
        fromConfig('../src/assets/welcome-mark.svg'),
        fromConfig('../src/assets/welcome-mark-dark.svg'),
        fromConfig('../src-tauri/icons/source.svg'),
      ],
    },
  },
});
