import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react';
import { displayTime } from './focus-time';

// Interaction reference: Motion Brew Amount Slider (Md Eftakher).
// The native range handles keyboard and assistive technology. The rail captures dragging.
export function AmountDuration({
  seconds,
  max,
  onChange,
}: {
  seconds: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; left: number; width: number; offset: number } | null>(null);
  const fraction = max === 1 ? 1 : (seconds - 1) / (max - 1);
  const time = (s: number) => (max >= 3600 && s < 3600 ? '00:' : '') + displayTime(s * 1000);

  // Prevent iOS Safari scroll containers from hijacking horizontal slider drags.
  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    const stopTouchScroll = (ev: TouchEvent) => {
      if (ev.cancelable) ev.preventDefault();
      ev.stopPropagation();
    };
    el.addEventListener('touchmove', stopTouchScroll, { passive: false });
    return () => el.removeEventListener('touchmove', stopTouchScroll);
  }, []);

  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    e.stopPropagation();
    const x = e.clientX - d.left - d.offset;
    const clamped = Math.min(d.width, Math.max(0, x));
    const excess = x - clamped;
    const pull = Math.sign(excess) * 10 * (1 - Math.exp(-Math.abs(excess) / 42));
    const el = e.currentTarget;
    el.dataset.moving = '';
    el.style.setProperty('--pull', pull / 2 + 'px');
    el.style.setProperty('--stretch', String(1 + Math.abs(pull) / 48));
    onChange(1 + Math.round((clamped / d.width) * (max - 1)));
  }
  function release(e: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    const el = e.currentTarget;
    delete el.dataset.held;
    delete el.dataset.moving;
    el.style.removeProperty('--pull');
    el.style.removeProperty('--stretch');
  }
  return (
    <div
      className="amount-duration"
      style={{ '--progress': fraction * 100 + '%' } as CSSProperties}
    >
      <small>拖动滑块选择要补回的时长</small>
      <div className="amount-reading" aria-hidden="true">
        {Array.from(time(seconds), (digit, i) =>
          digit === ':' ? (
            <span key={i}>:</span>
          ) : (
            <span key={i} className="amount-wheel">
              <span style={{ transform: 'translateY(-' + Number(digit) * 10 + '%)' }}>
                {Array.from('0123456789', (n) => (
                  <span key={n}>{n}</span>
                ))}
              </span>
            </span>
          ),
        )}
      </div>
      <div
        ref={railRef}
        className="amount-rail"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0 || drag.current || max <= 1) return;
          const el = e.currentTarget;
          const input = el.querySelector('input')!;
          if (input.matches(':disabled')) return;
          const { left, width } = input.getBoundingClientRect();
          if (width <= 0) return;
          e.preventDefault();
          e.stopPropagation();
          if (document.activeElement === input) input.blur();
          el.setPointerCapture(e.pointerId);
          const mid = el.querySelector('.amount-handle')!.getBoundingClientRect().left + 24;
          const hold = Math.abs(e.clientX - mid) <= 24;
          const offset = hold ? e.clientX - mid : 0;
          drag.current = { id: e.pointerId, left, width, offset };
          el.dataset.held = '';
          onChange(
            1 +
              Math.round(Math.max(0, Math.min(1, (e.clientX - left - offset) / width)) * (max - 1)),
          );
        }}
        onPointerMove={move}
        onPointerUp={release}
        onLostPointerCapture={release}
        onPointerCancel={release}
      >
        <div className="amount-path" aria-hidden="true">
          <div className="amount-fill" />
        </div>
        <div className="amount-run" aria-hidden="true">
          <div className="amount-carriage">
            <div className="amount-handle">
              <div>
                <i />
                <i />
                <i />
              </div>
            </div>
          </div>
        </div>
        <input
          type="range"
          min={1}
          max={max}
          value={seconds}
          aria-label="补回时长"
          aria-valuetext={time(seconds)}
          onChange={(e) => onChange(e.currentTarget.valueAsNumber)}
        />
      </div>
      <div className="amount-limits" aria-hidden="true">
        <span>{time(1)}</span>
        <span>{time(max)}</span>
      </div>
    </div>
  );
}
