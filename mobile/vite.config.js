import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { splashScreens } from './scripts/splash-screens.mjs';

const fromConfig = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    tailwind(),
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
  resolve: {
    dedupe: ['react', 'react-dom', 'motion', 'lucide-react', 'react-markdown', 'remark-gfm', 'zod'],
    alias: {
      '@tauri-apps/api/core': fromConfig('./src/browser/core.ts'),
      '@tauri-apps/api/window': fromConfig('./src/browser/window.ts'),
      '@tauri-apps/api/webviewWindow': fromConfig('./src/browser/window.ts'),
      '@tauri-apps/api/app': fromConfig('./src/browser/app.ts'),
      '@tauri-apps/plugin-dialog': fromConfig('./src/browser/files.ts'),
    },
  },
  build: {
    // Rollup lowers module syntax and modern mobile browsers support the remaining syntax.
    target: 'esnext',
    minify: 'terser',
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom/client'],
          motion: ['motion/react'],
          markdown: ['react-markdown', 'remark-gfm'],
          validation: ['zod'],
        },
      },
    },
  },
  server: {
    fs: {
      allow: [
        fromConfig('./'),
        fromConfig('../src/'),
        fromConfig('../examples/'),
        fromConfig('../src-tauri/icons/source.svg'),
      ],
    },
  },
});
