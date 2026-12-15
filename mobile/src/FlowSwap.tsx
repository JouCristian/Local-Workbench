import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { calendarMotionReduced } from './use-calendar-pager';

// Keep the outgoing render until its exit completes. A second change replaces
// the destination, without restarting the exit or mounting a duplicate card.
export function FlowSwap({ identity, children }: { identity: string; children: ReactNode }) {
  const [shown, select] = useState(identity);
  const latest = useRef(identity);
  const last = useRef(children);
  const frame = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const leaving = shown !== identity;
  const entered = useRef(false);
  const height = useRef<number | null>(null);
  useLayoutEffect(() => {
    latest.current = identity;
    if (!leaving) last.current = children;
  });
  useLayoutEffect(() => {
    if (!leaving) return;
    const change = () => {
      height.current = frame.current?.getBoundingClientRect().height ?? null;
      entered.current = true;
      select(latest.current);
    };
    if (calendarMotionReduced() || !last.current) {
      change();
      return;
    }
    const timer = setTimeout(change, 275);
    return () => clearTimeout(timer);
  }, [leaving]);
  useLayoutEffect(() => {
    const box = frame.current!,
      body = inner.current!;
    const from = height.current;
    height.current = null;
    if (from === null || calendarMotionReduced() || from === body.offsetHeight) return;
    const animation = box.animate([{ height: from + 'px' }, { height: body.offsetHeight + 'px' }], {
      duration: 480,
      easing: getComputedStyle(box).getPropertyValue('--ease-ios-decel').trim() || 'ease-out',
    });
    return () => animation.cancel();
  }, [shown]);
  return (
    <div ref={frame} className="wb-flow">
      <div
        key={shown}
        ref={inner}
        inert={leaving}
        className={leaving ? 'wb-flow-out' : entered.current ? 'wb-flow-in' : ''}
      >
        {leaving ? last.current : children}
      </div>
    </div>
  );
}

export function Meter({
  value,
  label,
  live = false,
}: {
  value: number;
  label: string;
  live?: boolean;
}) {
  const amount = Math.max(0, Math.min(100, value));
  return (
    <span
      className={live ? 'wb-meter' : 'wb-meter workbench-progress'}
      role="progressbar"
      aria-label={label}
      aria-valuenow={amount}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <i style={{ width: amount + '%' }} />
    </span>
  );
}
