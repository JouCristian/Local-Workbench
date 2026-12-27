import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Loader2, AlertCircle, X } from 'lucide-react';
import { itemTintSwatches } from '../domain/preferences';
import { appleEase, useMotionPreference } from './motion';

export type ActionState = 'idle' | 'working' | 'done' | 'error';

export function FeedbackButton({
  state = 'idle',
  idleLabel,
  workingLabel = '保存中…',
  doneLabel = '已保存',
  errorLabel = '操作失败',
  className = 'primary',
  disabled = false,
  type = 'button',
  onClick,
  icon,
}: {
  state?: ActionState;
  idleLabel: string;
  workingLabel?: string;
  doneLabel?: string;
  errorLabel?: string;
  className?: string;
  disabled?: boolean;
  type?: 'button' | 'submit';
  onClick?: () => void;
  icon?: ReactNode;
}) {
  const reduced = useMotionPreference();
  const label =
    state === 'working'
      ? workingLabel
      : state === 'done'
        ? doneLabel
        : state === 'error'
          ? errorLabel
          : idleLabel;
  return (
    <button
      type={type}
      className={`feedback-btn state-${state} ${className}`.trim()}
      disabled={disabled || state === 'working'}
      onClick={onClick}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={state}
          className="feedback-btn-inner"
          initial={reduced ? { opacity: 1 } : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 1 } : { opacity: 0, y: -4 }}
          transition={{ duration: reduced ? 0 : 0.14, ease: appleEase }}
        >
          {state === 'working' ? (
            <Loader2 size={15} className="v2-spin" />
          ) : state === 'done' ? (
            <Check size={15} />
          ) : state === 'error' ? (
            <AlertCircle size={15} />
          ) : (
            icon
          )}
          <span>{label}</span>
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

export function TintPicker({
  value,
  onChange,
  label = '标记颜色',
}: {
  value: string;
  onChange: (hex: string) => void;
  label?: string;
}) {
  return (
    <div className="field">
      <span>{label}</span>
      <div className="tint-picker" role="group" aria-label={label}>
        <button
          type="button"
          className={`tint-swatch tint-clear ${!value ? 'selected' : ''}`}
          aria-label="默认颜色"
          aria-pressed={!value}
          title="默认颜色"
          onClick={() => onChange('')}
        >
          {!value ? <Check size={12} /> : <X size={12} />}
        </button>
        {itemTintSwatches.map((s) => (
          <button
            key={s.hex}
            type="button"
            className={`tint-swatch ${value.toLowerCase() === s.hex.toLowerCase() ? 'selected' : ''}`}
            style={{ background: s.hex }}
            aria-label={s.label}
            aria-pressed={value.toLowerCase() === s.hex.toLowerCase()}
            title={s.label}
            onClick={() => onChange(s.hex)}
          >
            {value.toLowerCase() === s.hex.toLowerCase() && <Check size={12} />}
          </button>
        ))}
        <label className="tint-custom" title="自定义颜色">
          <input
            type="color"
            aria-label="自定义标记颜色"
            value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#2f5d8a'}
            onChange={(e) => onChange(e.target.value)}
          />
          <span>自选</span>
        </label>
      </div>
    </div>
  );
}

export type ContextMenuItem = {
  id: string;
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  onSelect: () => void;
};

export function ContextMenu({
  position,
  items,
  close,
}: {
  position: { x: number; y: number } | null;
  items: ContextMenuItem[];
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState(position);
  const reduced = useMotionPreference();

  useLayoutEffect(() => {
    if (!position) {
      setCoords(null);
      return;
    }
    const el = ref.current;
    const w = el?.offsetWidth ?? 200;
    const h = el?.offsetHeight ?? items.length * 36 + 12;
    const x = Math.min(position.x, window.innerWidth - w - 8);
    const y = Math.min(position.y, window.innerHeight - h - 8);
    setCoords({ x: Math.max(8, x), y: Math.max(8, y) });
  }, [position, items.length]);

  useEffect(() => {
    if (!position) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', close, true);
    };
  }, [position, close]);

  return (
    <AnimatePresence>
      {position && coords && (
        <motion.div
          ref={ref}
          role="menu"
          className="v2-context-menu"
          style={{ left: coords.x, top: coords.y }}
          initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -2 }}
          transition={{ duration: reduced ? 0 : 0.14, ease: appleEase }}
        >
          {items.map((item) => (
            <div key={item.id}>
              {item.divider && <hr className="v2-context-divider" />}
              <button
                type="button"
                role="menuitem"
                className={`v2-context-item ${item.danger ? 'is-danger' : ''}`}
                disabled={item.disabled}
                onClick={() => {
                  close();
                  item.onSelect();
                }}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            </div>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const scrollCache = new Map<string, number>();

/** Preserve and restore scroll position across route transitions without jumping. */
export function useScrollMemory(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const saved = scrollCache.get(key);
    if (typeof saved === 'number' && saved > 0) {
      el.scrollTop = saved;
    }
    const onScroll = () => scrollCache.set(key, el.scrollTop);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scrollCache.set(key, el.scrollTop);
      el.removeEventListener('scroll', onScroll);
    };
  }, [key]);
  return ref;
}

export function SkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <div className="v2-skeleton-rows" role="status" aria-label="正在加载">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton v2-skeleton-row" />
      ))}
    </div>
  );
}
