import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useScreenMotion } from './screen-motion';

export function Crossfade({
  view,
  children,
  className,
  inline = false,
}: {
  view: string;
  children: ReactNode;
  className?: string;
  inline?: boolean;
}) {
  const committed = useRef({ view, children });
  const [state, setState] = useState({
    view,
    previous: null as { view: string; children: ReactNode } | null,
  });
  if (state.view !== view) setState({ view, previous: committed.current });

  const settle = useCallback(() => setState((value) => ({ ...value, previous: null })), []);
  const { incoming, outgoing } = useScreenMotion<HTMLElement>(state.previous, 'fade', settle);
  useLayoutEffect(() => {
    committed.current = { view, children };
  });

  const Tag = inline ? 'span' : 'div';
  return (
    <Tag className={className ? `content-fade ${className}` : 'content-fade'}>
      {state.previous && (
        <Tag
          key={state.previous.view}
          className="content-fade-layer"
          ref={(element) => {
            outgoing.current = element;
          }}
          aria-hidden="true"
          inert
        >
          {state.previous.children}
        </Tag>
      )}
      <Tag
        key={view}
        className="content-fade-layer"
        ref={(element) => {
          incoming.current = element;
        }}
      >
        {children}
      </Tag>
    </Tag>
  );
}
