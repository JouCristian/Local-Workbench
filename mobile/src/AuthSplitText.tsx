import type { CSSProperties } from 'react';

export function AuthSplitText({ text }: { text: string }) {
  return (
    <span className="auth-split-text">
      <span className="auth-split-label">{text}</span>
      {Array.from(text, (character, index) => (
        <span
          key={index}
          className="auth-split-glyph"
          aria-hidden="true"
          style={{ '--split-index': index } as CSSProperties}
        >
          {character === ' ' ? '\u00a0' : character}
        </span>
      ))}
    </span>
  );
}
