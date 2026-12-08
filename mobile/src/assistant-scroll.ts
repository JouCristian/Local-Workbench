import { useLayoutEffect, useRef } from 'react';

const followDistance = 64;
export const assistantScrollSyncEvent = 'workbench:assistant-scroll-sync';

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

export function useAssistantScroll(active: boolean, threadId: string | undefined) {
  const reading = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, ReadingPosition>());
  const departed = useRef({
    top: 0,
    areaTop: 0,
    viewportHeight: 0,
    contentHeight: 0,
    contentLeft: 0,
    contentWidth: 0,
    welcomeHeight: 0,
  });

  useLayoutEffect(() => {
    const area = reading.current;
    const pane = area?.querySelector<HTMLElement>('.assistant-pane');
    if (!active || !area || !pane) return;

    let position = (threadId && positions.current.get(threadId)) || { following: true };
    let lastTop = 0;
    let viewportHeight = 0;
    let contentHeight = 0;
    let areaTop = 0;
    let contentLeft = 0;
    let contentWidth = 0;
    let welcomeHeight = 0;
    const outgoing = departed.current;

    const syncOutgoing = () => {
      const layer = pane.querySelector<HTMLElement>('.assistant-departing');
      if (!layer) return;
      layer.style.setProperty(
        '--assistant-outgoing-top',
        `${area.scrollTop + outgoing.areaTop - areaTop}px`,
      );
      layer.style.setProperty('--assistant-outgoing-scroll', `${-outgoing.top}px`);
      layer.style.setProperty('--assistant-outgoing-height', `${outgoing.viewportHeight}px`);
      layer.style.setProperty('--assistant-outgoing-content', `${outgoing.contentHeight}px`);
      layer.style.setProperty('--assistant-outgoing-left', `${outgoing.contentLeft}px`);
      layer.style.setProperty('--assistant-outgoing-width', `${outgoing.contentWidth}px`);
      layer.style.setProperty('--assistant-outgoing-welcome', `${outgoing.welcomeHeight}px`);
    };

    const onScroll = () => {
      if (area.closest('[data-assistant-keyboard-motion]')) return;
      const top = area.scrollTop;
      const maxTop = Math.max(0, area.scrollHeight - area.clientHeight);
      if (Math.abs(top - Math.min(lastTop, maxTop)) < 1) return;
      if (threadId) {
        const following = maxTop - top < followDistance;
        position = { following, ...(following ? {} : findAnchor(pane, top)) };
        positions.current.set(threadId, position);
        area.toggleAttribute('data-follow-latest', following);
      }
      lastTop = top;
      syncOutgoing();
    };

    const restore = () => {
      viewportHeight = area.clientHeight;
      contentHeight = area.scrollHeight;
      areaTop = area.offsetTop;
      const content = pane.querySelector<HTMLElement>('.content-fade-layer:not([inert])');
      contentLeft = content?.offsetLeft ?? 0;
      contentWidth = content?.offsetWidth ?? area.clientWidth;
      welcomeHeight =
        pane.querySelector<HTMLElement>('.content-fade-layer:not([inert]) .assistant-welcome')
          ?.offsetHeight ?? 0;
      area.toggleAttribute('data-can-scroll', contentHeight - viewportHeight > 1);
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
      if (Math.abs(target - currentTop) >= 1) area.scrollTop = target;
      lastTop = area.scrollTop;
      syncOutgoing();
    };

    area.toggleAttribute('data-follow-latest', Boolean(threadId) && position.following);
    restore();
    const observer = new ResizeObserver(restore);
    observer.observe(area);
    observer.observe(pane);
    area.addEventListener('scroll', onScroll, { passive: true });
    area.addEventListener(assistantScrollSyncEvent, restore);
    return () => {
      departed.current = {
        top: lastTop,
        areaTop,
        viewportHeight,
        contentHeight,
        contentLeft,
        contentWidth,
        welcomeHeight,
      };
      area.removeEventListener('scroll', onScroll);
      area.removeEventListener(assistantScrollSyncEvent, restore);
      observer.disconnect();
    };
  }, [active, threadId]);

  return reading;
}
