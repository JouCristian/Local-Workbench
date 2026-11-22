import { useEffect, useLayoutEffect, useRef } from 'react';
import { cubicBezier } from 'motion';
import type { ColorScheme } from '../domain/preferences';
import { accountEntranceMs, appleEase } from './motion';

const revealEase = cubicBezier(...appleEase);

const palettes = {
  light: {
    base: '148, 163, 184',
    highlight: '255, 255, 255',
    baseAlpha: 0.21,
    highlightAlpha: 0.79,
  },
  dark: {
    base: '129, 151, 184',
    highlight: '172, 198, 235',
    baseAlpha: 0.26,
    highlightAlpha: 0.29,
  },
};
const particles = Array.from({ length: 36 * 23 }, (_, index) => {
  const column = index % 36;
  const row = Math.floor(index / 36);
  const seed = ((index * 127 + 43) % 991) / 991;
  const revealDelay = (column / 35) * 105 + seed * 40;
  return { u: (column + (row % 2) * 0.52) / 35, v: (row - 11) / 11, seed, revealDelay };
});

function dot(color: string, soft: boolean) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 40;
  const context = sprite.getContext('2d')!;
  const gradient = context.createRadialGradient(20, 20, 0, 20, 20, 20);
  gradient.addColorStop(0, `rgba(${color}, 1)`);
  gradient.addColorStop(soft ? 0.26 : 0.82, `rgba(${color}, ${soft ? 0.77 : 0.93})`);
  gradient.addColorStop(1, `rgba(${color}, 0)`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 40, 40);
  return sprite;
}

function createSprites({ base, highlight }: (typeof palettes)[ColorScheme]) {
  return [dot(base, false), dot(base, true), dot(highlight, false), dot(highlight, true)];
}

export function WelcomeFibers({
  animated,
  reveal,
  colorScheme,
}: {
  animated: boolean;
  reveal: boolean;
  colorScheme: ColorScheme;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);
  const revealStart = useRef<number | null>(null);
  const scheme = useRef(colorScheme);
  const redraw = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    scheme.current = colorScheme;
    redraw.current?.();
  }, [colorScheme]);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    if (reveal) revealStart.current ??= performance.now();
    const sprites = {
      light: createSprites(palettes.light),
      dark: createSprites(palettes.dark),
    };
    let previous: number | undefined;
    let frame = 0;
    let nextDraw = 0;
    const draw = () => {
      const { width, height } = element;
      if (!width || !height) return;
      context.clearRect(0, 0, width, height);
      const colors = palettes[scheme.current];
      const dots = sprites[scheme.current];
      const time = elapsed.current;
      const revealAge =
        animated && revealStart.current !== null
          ? performance.now() - revealStart.current
          : accountEntranceMs;
      const scale = Math.min(width / 1400, height / 780);
      const narrow = width < height * 1.15;
      for (const { u, v, seed, revealDelay } of particles) {
        if (revealAge < revealDelay) continue;
        const growth =
          revealAge < accountEntranceMs
            ? revealEase((revealAge - revealDelay) / (accountEntranceMs - revealDelay))
            : 1;
        const phase = u * 8.4 + v * 1.4 - time * 0.26;
        const waist = Math.exp(-Math.pow((u - 0.58) / 0.19, 2));
        const x =
          (u * 1.13 - 0.078 + v * 0.049 * Math.cos(u * 3.4) + 0.013 * Math.sin(phase)) * width;
        const center = 0.58 + 0.085 * Math.sin(u * 7.8 - 0.32) - 0.1 * u;
        const y =
          (center +
            v * (0.43 - 0.23 * waist) +
            0.029 * Math.sin(phase) +
            0.014 * Math.sin(v * 6 + u * 3)) *
          height;
        const depth = Math.sin(u * 9.3 - v * 3.8) * 0.5 + 0.5;
        const radius =
          (5.1 + depth * 9.7) * scale * (0.66 + seed * 0.61) * (1 - 0.26 * waist) * growth;
        const formShade = 1 - 0.82 * Math.exp(-Math.pow((u - 0.5) / 0.16, 2));
        const fade = 1 - Math.abs(v) * 0.68;
        const pale = u > 0.53 && (seed > 0.53 || v < -0.22);
        context.globalAlpha =
          (pale ? colors.highlightAlpha : colors.baseAlpha) *
          formShade *
          fade *
          (0.43 + depth * 0.57) *
          (narrow ? 0.72 : 1) *
          growth;
        const sprite = dots[(pale ? 2 : 0) + (depth < 0.36 || seed < 0.16 ? 1 : 0)];
        context.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
      }
      context.globalAlpha = 1;
    };
    const resize = () => {
      const { clientWidth, clientHeight } = element;
      if (!clientWidth || !clientHeight) return;
      const ratio = Math.min(
        1.25,
        devicePixelRatio || 1,
        Math.sqrt(1_420_000 / (clientWidth * clientHeight)),
      );
      const width = Math.round(clientWidth * ratio);
      const height = Math.round(clientHeight * ratio);
      if (width !== element.width) element.width = width;
      if (height !== element.height) element.height = height;
      draw();
    };
    const tick = (now: number) => {
      if (document.hidden) return;
      if (previous !== undefined) elapsed.current += Math.min(0.043, (now - previous) / 1000);
      previous = now;
      if (now >= nextDraw - 1) {
        nextDraw = Math.max(now, nextDraw + 1000 / 60);
        draw();
      }
      frame = requestAnimationFrame(tick);
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      previous = undefined;
      nextDraw = 0;
      if (animated && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    redraw.current = draw;
    resize();
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      redraw.current = null;
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [animated, reveal]);

  return (
    <div className="welcome-fibers" aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  );
}
