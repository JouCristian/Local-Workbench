import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** One live assistant workspace, not a cache of every conversation or route. */
export function createAssistantViewCache() {
  const node = document.createElement('div');
  node.className = 'assistant-cached-view';
  const parking = document.createElement('div');
  parking.hidden = true;
  parking.inert = true;
  parking.dataset.assistantCache = 'parked';
  parking.appendChild(node);
  return { node, parking };
}
type Cache = ReturnType<typeof createAssistantViewCache>;

export function AssistantViewHost({ cache }: { cache: Cache }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = host.current!;
    el.appendChild(cache.node);
    return () => {
      if (cache.node.parentElement === el) cache.parking.appendChild(cache.node);
    };
  }, [cache]);
  return <div className="assistant-view-host" ref={host} />;
}

export function AssistantViewCache({
  cache,
  active,
  children,
}: {
  cache: Cache;
  active: boolean;
  children: ReactNode;
}) {
  const visited = useRef(false);
  if (active) visited.current = true;
  useLayoutEffect(() => {
    document.body.appendChild(cache.parking);
    return () => cache.parking.remove();
  }, [cache]);
  return visited.current ? createPortal(children, cache.node) : null;
}
