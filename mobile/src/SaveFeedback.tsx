import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { OneStrokeCheck, prefersReducedMotionNow } from './AuthFlow';

type Phase = 'saving' | 'drawing' | 'returning' | null;

export function useSaveFeedback(compact = false) {
  const [phase, setPhase] = useState<Phase>(null);
  const locked = useRef(false);
  const drawn = useCallback(() => setPhase('returning'), []);
  const reset = useCallback(() => {
    locked.current = false;
    setPhase(null);
  }, []);

  async function run(save: () => void | Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setPhase('saving');
    const time = performance.now();
    try {
      await save();
      const remaining = (prefersReducedMotionNow() ? 180 : compact ? 380 : 500) - (performance.now() - time);
      if (remaining > 0) await new Promise((resolve) => window.setTimeout(resolve, remaining));
      setPhase('drawing');
    } catch (error) {
      reset();
      throw error;
    }
  }

  return { phase, drawn, reset, run };
}

export function SaveFeedbackContent({
  feedback,
  children,
  progressLabel = '正在保存…',
  onFinished,
  fog = false,
}: {
  feedback: ReturnType<typeof useSaveFeedback>;
  children: ReactNode;
  progressLabel?: string;
  onFinished?: () => void;
  fog?: boolean;
}) {
  const { phase, drawn, reset } = feedback;
  const mark = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const finished = useRef(onFinished);
  const idleLabel = useRef(children);
  useLayoutEffect(() => {
    finished.current = onFinished;
    if (!phase) idleLabel.current = children;
  }, [onFinished, phase, children]);
  useLayoutEffect(() => {
    const icon = mark.current;
    const text = label.current;
    const button = text?.closest('button');
    if (phase !== 'returning' || !icon || !text || !button) return;
    const reduced = prefersReducedMotionNow();
    const hold = reduced ? 180 : fog ? 240 : 380;
    const fade = reduced ? 100 : fog ? 450 : 650;
    const enterDuration = reduced ? 100 : fog ? 330 : 460;
    const lead = reduced ? 0 : fog ? 90 : 120;
    const easing = 'cubic-bezier(.65,0,.35,1)';
    const ink = getComputedStyle(button);
    const previousInk = ink.getPropertyValue('--save-return-label-from').trim();
    const exit = icon.animate(
      reduced
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1, filter: 'blur(0px)', transform: fog ? 'scale(1)' : undefined },
            { opacity: 0.7, filter: 'blur(2.5px)', offset: 0.55 },
            { opacity: 0, filter: 'blur(7px)', transform: fog ? 'scale(.94)' : undefined },
          ],
      { duration: fade, delay: hold, easing, fill: 'both' },
    );
    const enter = text.animate(
      [
        { opacity: 0, filter: reduced ? 'none' : 'blur(3px)', transform: fog && !reduced ? 'scale(.95)' : undefined, color: previousInk || undefined },
        { opacity: 1, filter: 'none', transform: fog && !reduced ? 'scale(1)' : undefined, color: previousInk ? ink.color : undefined },
      ],
      { id: 'save-feedback-label', duration: enterDuration, delay: hold + fade, easing, fill: 'both' },
    );
    const surface = button.animate(
      [
        { backgroundColor: 'var(--save-confirm-surface)' },
        { backgroundColor: 'var(--save-idle-surface)' },
      ],
      { duration: enterDuration + lead, delay: hold + fade - lead, easing, fill: 'both' },
    );
    void Promise.all([enter.finished, surface.finished]).then(
      () => {
        reset();
        finished.current?.();
      },
      () => {},
    );
    return () => {
      exit.cancel();
      enter.cancel();
      surface.cancel();
    };
  }, [phase, reset, fog]);

  return (
    <>
      <span ref={label} className="me-avatar-action-label">
        {phase === 'saving' || phase === 'drawing' ? idleLabel.current : children}
      </span>
      <span className="me-avatar-action-progress" aria-hidden="true">
        <span className="me-avatar-action-spinner" />
        {progressLabel}
      </span>
      {(phase === 'drawing' || phase === 'returning') && (
        <span ref={mark} className="me-avatar-action-check" aria-hidden="true">
          <OneStrokeCheck large durationScale={fog ? .85 : 1} onDrawn={drawn} />
        </span>
      )}
    </>
  );
}
