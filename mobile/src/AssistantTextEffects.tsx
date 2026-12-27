import { useEffect, useState, type ReactNode } from 'react';
import { prefersReducedMotion } from './preferences';

export function GradientText({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={`rb-gradient-text ${className}`.trim()}>
      <span className="rb-gradient-text-content">{children}</span>
    </span>
  );
}

export function TextType({
  texts,
  active = true,
  typingSpeed = 65,
  deletingSpeed = 32,
  pauseDuration = 2600,
  initialDelay = 60,
  showCursor = true,
  className = '',
}: {
  texts: readonly string[];
  active?: boolean;
  typingSpeed?: number;
  deletingSpeed?: number;
  pauseDuration?: number;
  initialDelay?: number;
  showCursor?: boolean;
  className?: string;
}) {
  const [reduced, setReduced] = useState(
    () => prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off',
  );
  const [textIndex, setTextIndex] = useState(0);
  const [displayed, setDisplayed] = useState(() => (reduced ? (texts[0] ?? '') : ''));
  const [deleting, setDeleting] = useState(false);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () =>
      setReduced(media.matches || document.documentElement.dataset.pageTransition === 'off');
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!active || !texts.length) return;
    if (reduced) {
      setDisplayed(texts[textIndex % texts.length]);
      const timer = window.setInterval(() => {
        if (!document.hidden) setTextIndex((i) => (i + 1) % texts.length);
      }, pauseDuration + 1800);
      return () => window.clearInterval(timer);
    }

    const current = texts[textIndex % texts.length];
    let timer = 0;

    if (!started) {
      timer = window.setTimeout(() => setStarted(true), initialDelay);
      return () => window.clearTimeout(timer);
    }

    if (!deleting) {
      if (displayed.length < current.length) {
        timer = window.setTimeout(() => {
          setDisplayed(current.slice(0, displayed.length + 1));
        }, typingSpeed);
      } else {
        timer = window.setTimeout(() => {
          if (!document.hidden) setDeleting(true);
        }, pauseDuration);
      }
    } else {
      if (displayed.length > 0) {
        timer = window.setTimeout(() => {
          setDisplayed(current.slice(0, displayed.length - 1));
        }, deletingSpeed);
      } else {
        timer = window.setTimeout(() => {
          setDeleting(false);
          setTextIndex((i) => (i + 1) % texts.length);
        }, 260);
      }
    }

    return () => window.clearTimeout(timer);
  }, [
    active,
    deleting,
    deletingSpeed,
    displayed,
    initialDelay,
    pauseDuration,
    reduced,
    started,
    textIndex,
    texts,
    typingSpeed,
  ]);

  return (
    <span className={`rb-text-type ${className}`.trim()}>
      <span className="rb-text-type-content">{displayed}</span>
      {showCursor && !reduced && <span className="rb-text-type-cursor" aria-hidden="true">|</span>}
    </span>
  );
}
