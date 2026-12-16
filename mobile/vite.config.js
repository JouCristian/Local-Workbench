import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { splashScreens } from './scripts/splash-screens.mjs';

const fromConfig = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'workbench-strands-license',
      async generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'licenses/react-bits-LICENSE.md',
          source: await readFile(fromConfig('../licenses/react-bits-LICENSE.md')),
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
        manualChunks: {
          react: ['react', 'react-dom/client'],
          schema: ['zod'],
          icons: ['lucide-react'],
          supabase: ['@supabase/supabase-js'],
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
