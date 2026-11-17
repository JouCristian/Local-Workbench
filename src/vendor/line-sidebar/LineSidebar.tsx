// Adapted from React Bits Line Sidebar, David Haz, MIT + Commons Clause.
// Controlled chat position, keyboard buttons and SWUST motion replace demo state.
import { memo, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, animate, motion } from 'motion/react';
import { appleEase, useMotionPreference } from '../../components/motion';
import './LineSidebar.css';

type Item = { id: string; label: string };
export default memo(function LineSidebar({
  items,
  activeId,
  onItemClick,
}: {
  items: Item[];
  activeId: string | null;
  onItemClick: (id: string) => void;
}) {
  const reduced = useMotionPreference();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const effects = useRef(new Map<string, number>());
  const animations = useRef(new Map<string, ReturnType<typeof animate>>());
  const [hovered, setHovered] = useState<{ id: string; x: number; y: number } | null>(null);
  const current = useRef({ items, activeId, reduced });
  current.current = { items, activeId, reduced };

  function proximity(pointerY?: number) {
    for (const item of current.current.items) {
      const node = buttons.current.get(item.id);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      const p =
        pointerY === undefined
          ? 0
          : Math.max(0, 1 - Math.abs(pointerY - rect.top - rect.height / 2) / 64);
      // React Bits' smooth proximity falloff; all properties share one effect.
      const target = Math.max(p * p * (3 - 2 * p), item.id === current.current.activeId ? 1 : 0);
      animations.current.get(item.id)?.stop();
      const animation = animate(effects.current.get(item.id) ?? 0, target, {
        duration: current.current.reduced ? 0 : 0.32,
        ease: appleEase,
        onUpdate: (value) => {
          effects.current.set(item.id, value);
          node.style.setProperty('--effect', value.toFixed(4));
        },
      });
      animations.current.set(item.id, animation);
    }
  }
  const itemKey = items.map((item) => item.id).join(':');
  useEffect(() => {
    const ids = new Set(current.current.items.map((item) => item.id));
    for (const [id, animation] of animations.current) {
      if (!ids.has(id)) {
        animation.stop();
        animations.current.delete(id);
        effects.current.delete(id);
      }
    }
    setHovered(null);
    proximity();
  }, [activeId, itemKey, reduced]);
  useEffect(() => () => animations.current.forEach((animation) => animation.stop()), []);
  if (!items.length) return null;
  const hoverItem = items.find((item) => item.id === hovered?.id);
  function preview(id: string, node: HTMLButtonElement) {
    const rect = node.getBoundingClientRect();
    setHovered({
      id,
      x: rect.right + 10,
      y: Math.max(12, Math.min(rect.top - 20, window.innerHeight - 120)),
    });
  }
  return (
    <nav
      className="assistant-line-navigation line-sidebar"
      aria-label="当前对话导航"
      onPointerMove={(event) => proximity(event.clientY)}
      onPointerLeave={() => {
        setHovered(null);
        proximity();
      }}
    >
      <ul className="line-sidebar__list stable-scroll" onScroll={() => setHovered(null)}>
        {items.map((item, index) => (
          <li key={item.id} className="line-sidebar__item">
            <button
              type="button"
              ref={(node) => {
                if (node) buttons.current.set(item.id, node);
                else buttons.current.delete(item.id);
              }}
              aria-label={`定位第 ${index + 1} 条提问：${item.label.slice(0, 100)}`}
              aria-current={activeId === item.id ? 'location' : undefined}
              onClick={() => onItemClick(item.id)}
              onPointerEnter={(event) => preview(item.id, event.currentTarget)}
              onFocus={(event) => {
                preview(item.id, event.currentTarget);
                proximity();
              }}
              onBlur={() => setHovered(null)}
              onKeyDown={(event) => {
                const next =
                  event.key === 'ArrowDown'
                    ? Math.min(items.length - 1, index + 1)
                    : event.key === 'ArrowUp'
                      ? Math.max(0, index - 1)
                      : event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? items.length - 1
                          : -1;
                if (next < 0) return;
                event.preventDefault();
                buttons.current.get(items[next].id)?.focus();
              }}
            >
              <span className="line-sidebar__marker" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {createPortal(
        <AnimatePresence>
          {hovered && hoverItem && (
            <motion.div
              key={hovered.id}
              className="line-sidebar__preview"
              role="tooltip"
              style={{
                left: hovered.x,
                top: hovered.y,
                maxWidth: Math.max(120, Math.min(300, window.innerWidth - hovered.x - 16)),
              }}
              initial={{ opacity: 0, x: -8, scale: 0.985 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -6, scale: 0.99 }}
              transition={{ duration: reduced ? 0 : 0.32, ease: appleEase }}
            >
              <span>提问 {items.findIndex((item) => item.id === hovered.id) + 1}</span>
              <p>{hoverItem.label.slice(0, 240)}</p>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </nav>
  );
});
