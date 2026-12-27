import { useLayoutEffect, useRef } from 'react';

const followDistance = 3;
export const assistantReadEvent = 'workbench:assistant-read';
export const assistantScrollSyncEvent = 'workbench:assistant-scroll-sync';
export const assistantFollowLatestEvent = 'workbench:assistant-follow-latest';

interface ReadingPosition {
  following: boolean;
  messageId?: string;
  offset?: number;
}

function activeMessages(pane: Element) {
  return pane.querySelector('.content-fade-layer:not([inert]) > .assistant-chat')?.children;
}

function findAnchor(pane: Element, top: number) {
  const messages = activeMessages(pane);
  if (!messages?.length) return;
  let first = 0;
  let end = messages.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    const message = messages[middle] as HTMLElement;
    if (message.offsetTop + message.offsetHeight <= top) first = middle + 1;
    else end = middle;
  }
  const message = messages[first] as HTMLElement | undefined;
  if (message) return { messageId: message.dataset.messageId, offset: message.offsetTop - top };
}

export function useAssistantScroll(
  active: boolean,
  threadId: string | undefined,
  streaming = false,
) {
  const live = useRef(streaming);
  live.current = streaming;
  const reading = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, ReadingPosition>());
  useLayoutEffect(() => {
    const area = reading.current;
    const pane = area?.querySelector<HTMLElement>('.assistant-pane');
    if (!active || !area || !pane) return;

    let position = (threadId && positions.current.get(threadId)) || { following: true };
    let lastTop = 0,
      animation = 0,
      lastFrame = 0,
      manualUntil = 0;
    function stop() {
      cancelAnimationFrame(animation);
      animation = 0;
      lastFrame = 0;
    }
    const manual = () => {
      stop();
      manualUntil = performance.now() + 420;
      queueResume();
    };
    let touching = false,
      resume = 0;
    const startTouch = () => {
      touching = true;
      stop();
    };
    const endTouch = (e: TouchEvent) => {
      if (e.touches.length) return;
      touching = false;
      onScroll();
      queueResume();
    };
    function queueResume() {
      clearTimeout(resume);
      resume = window.setTimeout(
        () => {
          if (!touching && position.following) restore(true);
        },
        Math.max(0, manualUntil - performance.now()) + 24,
      );
    }
    const key = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key))
        manual();
    };
    const advance = (now: number) => {
      animation = 0;
      if (!position.following || !area.isConnected) return;
      const gap = area.scrollHeight - area.clientHeight - area.scrollTop;
      const dt = lastFrame ? Math.min(64, now - lastFrame) : 16;
      lastFrame = now;
      area.scrollTop += gap < 3 ? gap : Math.max(1, gap * (1 - Math.exp(-dt / 68)));
      lastTop = area.scrollTop;
      if (gap >= 3) animation = requestAnimationFrame(advance);
      else lastFrame = 0;
    };
    const onScroll = () => {
      if (
        !touching &&
        performance.now() > manualUntil &&
        area.closest('[data-assistant-keyboard-motion]')
      )
        return;
      const top = area.scrollTop;
      const maxTop = Math.max(0, area.scrollHeight - area.clientHeight);
      if (Math.abs(top - Math.min(lastTop, maxTop)) < 1) return;
      if (!threadId || maxTop === 0) return;
      if (!touching && performance.now() > manualUntil) {
        if (position.following && maxTop - top > 1 && !animation) restore();
        return;
      }
      manualUntil = performance.now() + 220;
      queueResume();
      if (threadId) {
        const following = maxTop - top < followDistance;
        position = { following, ...(following ? {} : findAnchor(pane, top)) };
        positions.current.set(threadId, position);
        area.toggleAttribute('data-follow-latest', following);
      }
      lastTop = top;
    };

    const restore = (animate = false) => {
      const viewportHeight = area.clientHeight;
      const contentHeight = area.scrollHeight;
      area.toggleAttribute('data-can-scroll', contentHeight - viewportHeight > 1);
      if (touching) return;
      const currentTop = area.scrollTop;
      let nextTop = currentTop;
      if (!threadId) {
        nextTop = 0;
      } else if (position.following) {
        nextTop = contentHeight - viewportHeight;
      } else if (position.messageId && position.offset !== undefined) {
        const anchor = pane.querySelector<HTMLElement>(
          `.content-fade-layer:not([inert]) [data-message-id="${CSS.escape(position.messageId)}"]`,
        );
        if (anchor) nextTop = anchor.offsetTop - position.offset;
      }

      const target = Math.max(0, Math.min(nextTop, contentHeight - viewportHeight));
      if (
        animate &&
        live.current &&
        position.following &&
        target > currentTop + 1 &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        if (!animation) animation = requestAnimationFrame(advance);
        return;
      }
      stop();
      if (Math.abs(target - currentTop) >= 1) area.scrollTop = target;
      lastTop = area.scrollTop;
    };

    area.toggleAttribute('data-follow-latest', Boolean(threadId) && position.following);
    restore();
    const follow = () => {
      manualUntil = 0;
      position = { following: true };
      if (threadId) positions.current.set(threadId, position);
      area.toggleAttribute('data-follow-latest', Boolean(threadId));
      restore();
    };
    const sync = () => restore();
    const observer = new ResizeObserver((entries) =>
      restore(!entries.some((e) => e.target === area)),
    );
    const gestures = ['wheel', 'touchmove', assistantReadEvent];
    for (const name of gestures) area.addEventListener(name, manual, { passive: true });
    area.addEventListener('touchstart', startTouch, { passive: true });
    area.addEventListener('touchend', endTouch);
    area.addEventListener('touchcancel', endTouch);
    area.addEventListener('keydown', key);

    observer.observe(area);
    observer.observe(pane);
    area.addEventListener('scroll', onScroll, { passive: true });
    area.addEventListener(assistantScrollSyncEvent, sync);
    area.addEventListener(assistantFollowLatestEvent, follow);
    return () => {
      stop();
      for (const name of gestures) area.removeEventListener(name, manual);
      clearTimeout(resume);
      area.removeEventListener('touchstart', startTouch);
      area.removeEventListener('touchend', endTouch);
      area.removeEventListener('touchcancel', endTouch);
      area.removeEventListener('keydown', key);
      area.removeEventListener('scroll', onScroll);
      area.removeEventListener(assistantScrollSyncEvent, sync);
      area.removeEventListener(assistantFollowLatestEvent, follow);
      observer.disconnect();
    };
  }, [active, threadId]);

  return reading;
}
