import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { splashScreens } from './scripts/splash-screens.mjs';

const fromConfig = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [
    react(),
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
  server: {
    fs: {
      allow: [
        fromConfig('./'),
        fromConfig('../src/domain/dates.ts'),
        fromConfig('../src/assets/welcome-mark.svg'),
        fromConfig('../src/assets/welcome-mark-dark.svg'),
        fromConfig('../src-tauri/icons/source.svg'),
      ],
    },
  },
});
