import { useLayoutEffect, useRef, type RefObject } from 'react';
import { onWindowRestored } from '../../data/windowLifecycle';

export type ConversationReading = { top: number; followBottom: boolean };
const longWindowAbsence = 5 * 60 * 1000;

/** Reading positions live in the persistent controller, not in route DOM nodes. */
export function useConversationReading({
  scroll,
  positions,
  conversation,
  active,
  sending,
  updateActive,
}: {
  scroll: RefObject<HTMLDivElement | null>;
  positions: Map<string, ConversationReading>;
  conversation: string;
  active: boolean;
  sending: boolean;
  updateActive: () => void;
}) {
  const navigationUntil = useRef(0);
  const restoringLatest = useRef(false);
  const unfocusedAt = useRef<number | null>(null);
  const wasSending = useRef(sending);
  const canRead = (el: HTMLDivElement) =>
    active && !document.hidden && el.clientHeight > 0 && !el.closest('[data-present="false"]');

  useLayoutEffect(() => {
    if (sending && !wasSending.current) {
      positions.set(conversation, {
        top: positions.get(conversation)?.top ?? 0,
        followBottom: true,
      });
    }
    wasSending.current = sending;
  }, [sending, conversation, positions]);

  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !active) return;
    navigationUntil.current = 0;
    const restore = () => {
      if (!canRead(el)) return;
      const saved = positions.get(conversation) ?? { top: 0, followBottom: true };
      el.scrollTop = saved.followBottom ? el.scrollHeight : saved.top;
      if (!positions.has(conversation))
        positions.set(conversation, { ...saved, top: el.scrollTop });
      updateActive();
    };
    const navigating = () => {
      if (!canRead(el)) return;
      restoringLatest.current = false;
      positions.set(conversation, { top: el.scrollTop, followBottom: false });
      navigationUntil.current = performance.now() + 600;
    };
    let resumeFrame = 0;
    const resumeLatest = () => {
      navigationUntil.current = 0;
      positions.set(conversation, { top: el.scrollTop, followBottom: true });
      restoringLatest.current = true;
      restore();
      cancelAnimationFrame(resumeFrame);
      resumeFrame = requestAnimationFrame(() => {
        if (restoringLatest.current) restore();
        restoringLatest.current = false;
      });
    };
    if (positions.get(conversation)?.followBottom !== false) resumeLatest();
    else restore();
    const stopRestored = onWindowRestored(resumeLatest);
    const blur = () => {
      unfocusedAt.current = Date.now();
    };
    const focus = () => {
      if (unfocusedAt.current !== null && Date.now() - unfocusedAt.current >= longWindowAbsence)
        resumeLatest();
      unfocusedAt.current = null;
    };
    window.addEventListener('blur', blur);
    window.addEventListener('focus', focus);
    el.addEventListener('assistant-navigate', navigating);
    // Rapid reversals move existing panes in the DOM. Browsers can reset their
    // scroll offsets during that move, so restore before the next paint too.
    const mutations = new MutationObserver(restore);
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (parent.hasAttribute('data-present'))
        mutations.observe(parent, { attributes: true, attributeFilter: ['data-present'] });
      if (parent.classList.contains('view-switch')) mutations.observe(parent, { childList: true });
    }
    const resize = new ResizeObserver(restore);
    resize.observe(el);
    if (el.firstElementChild) resize.observe(el.firstElementChild);
    return () => {
      mutations.disconnect();
      resize.disconnect();
      stopRestored();
      cancelAnimationFrame(resumeFrame);
      restoringLatest.current = false;
      window.removeEventListener('blur', blur);
      window.removeEventListener('focus', focus);
      el.removeEventListener('assistant-navigate', navigating);
      // Do not read during teardown: a departing/reordered pane may already be
      // detached or have a zero offset. The last active scroll is authoritative.
    };
  }, [active, conversation, positions, sending, scroll, updateActive]);

  return () => {
    const el = scroll.current;
    if (!el || !canRead(el) || restoringLatest.current) return;
    positions.set(conversation, {
      top: el.scrollTop,
      followBottom:
        performance.now() >= navigationUntil.current &&
        el.scrollHeight - el.scrollTop - el.clientHeight < 80,
    });
    updateActive();
  };
}
