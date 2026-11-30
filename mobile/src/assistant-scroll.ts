import { useLayoutEffect, useRef } from 'react';

const followDistance = 64;
export const assistantScrollSyncEvent = 'workbench:assistant-scroll-sync';

interface ReadingAnchor {
  message: Element;
  offset: number;
}

function findAnchor(area: HTMLElement): ReadingAnchor | undefined {
  const messages = area.querySelector(
    '.content-fade-layer:not([inert]) > .assistant-chat',
  )?.children;
  if (!messages?.length) return;

  const viewportTop = area.getBoundingClientRect().top;
  let first = 0;
  let end = messages.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (messages[middle].getBoundingClientRect().bottom <= viewportTop) first = middle + 1;
    else end = middle;
  }
  const message = messages[first];
  if (message) return { message, offset: message.getBoundingClientRect().top - viewportTop };
}

export function useAssistantScroll(active: boolean, threadId: string | undefined) {
  const reading = useRef<HTMLDivElement>(null);

  // Every conversation opens at its latest message. Within it, only an actual scroll changes
  // follow mode. Geometry changes can clamp scrollTop and must not change the reader's intent.
  useLayoutEffect(() => {
    const area = reading.current;
    const pane = area?.firstElementChild;
    if (!active || !area || !pane) return;

    let following = true;
    let anchor: ReadingAnchor | undefined;
    let lastTop = 0;
    let viewportHeight = 0;
    let contentHeight = 0;

    const onScroll = () => {
      if (area.closest('[data-assistant-keyboard-motion]')) return;
      const top = area.scrollTop;
      if (
        Math.abs(top - lastTop) < 1 ||
        viewportHeight !== area.clientHeight ||
        contentHeight !== area.scrollHeight
      )
        return;
      following = contentHeight - viewportHeight - top < followDistance;
      area.toggleAttribute('data-follow-latest', following);
      anchor = following ? undefined : findAnchor(area);
      lastTop = top;
    };

    const restore = () => {
      viewportHeight = area.clientHeight;
      contentHeight = area.scrollHeight;
      area.toggleAttribute('data-can-scroll', contentHeight - viewportHeight > 1);
      const currentTop = area.scrollTop;
      let nextTop = currentTop;
      if (following) {
        nextTop = contentHeight - viewportHeight;
      } else if (anchor && area.contains(anchor.message)) {
        const offset =
          anchor.message.getBoundingClientRect().top - area.getBoundingClientRect().top;
        nextTop += offset - anchor.offset;
      } else {
        anchor = findAnchor(area);
      }

      const target = Math.max(0, Math.min(nextTop, contentHeight - viewportHeight));
      if (Math.abs(target - currentTop) >= 1) area.scrollTop = target;
      lastTop = area.scrollTop;
    };

    area.setAttribute('data-follow-latest', '');
    restore();
    const observer = new ResizeObserver(restore);
    observer.observe(area);
    observer.observe(pane);
    area.addEventListener('scroll', onScroll, { passive: true });
    area.addEventListener(assistantScrollSyncEvent, restore);
    return () => {
      area.removeEventListener('scroll', onScroll);
      area.removeEventListener(assistantScrollSyncEvent, restore);
      observer.disconnect();
    };
  }, [active, threadId]);

  return reading;
}
