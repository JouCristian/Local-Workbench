import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { calendarMotionReduced } from './use-calendar-pager';

// Keep outgoing rows mounted until their entire layout box reaches zero.
// Spacing belongs inside the wrapper, never on the list or the animated element.
export function MotionRows<T>({
  items,
  identify,
  children,
  initial = false,
}: {
  items: T[];
  identify: (item: T) => string;
  children: (item: T, index: number) => ReactNode;
  initial?: boolean;
}) {
  const [shown, set] = useState(items);
  const original = useRef(new Set(initial ? [] : items.map(identify)));
  const current = new Set(items.map(identify));
  const exiting = shown.filter((item) => !current.has(identify(item)));
  const rows = items.slice();
  if (exiting.length) {
    shown.forEach((item, i) => {
      if (!current.has(identify(item))) rows.splice(i, 0, item);
    });
  }
  const key = JSON.stringify(items.map(identify));
  useLayoutEffect(() => {
    for (const item of exiting) original.current.delete(identify(item));
    if (!exiting.length || calendarMotionReduced()) {
      set(items);
      return;
    }
    const timer = setTimeout(() => {
      set(items);
    }, 520);
    return () => clearTimeout(timer);
  }, [key]);
  return (
    <>
      {rows.map((item, index) => {
        const id = identify(item),
          leave = !current.has(id);
        return (
          <div
            key={id} data-row-id={id}
            className="motion-row"
            inert={leave}
            data-exit={leave || undefined}
            data-enter={(!leave && !original.current.has(id)) || undefined}
          >
            <div className="row-clip">
              <div className="motion-body">{children(item, index)}</div>
            </div>
          </div>
        );
      })}
    </>
  );
}
