import { useEffect, useRef, type RefObject } from 'react';
import type { useVoiceInput } from './useVoiceInput';

/** Capture Enter before the composer can submit; registration alone never records. */
export function useVoiceShortcuts({
  enabled,
  voice,
  input,
  composer,
  mobile = false,
}: {
  enabled: boolean;
  voice: ReturnType<typeof useVoiceInput>;
  input: string;
  composer: RefObject<HTMLTextAreaElement | null>;
  mobile?: boolean;
}) {
  const current = useRef({ enabled, voice, input });
  current.current = { enabled, voice, input };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const state = current.current;
      if (
        !state.enabled ||
        !(mobile
          ? composer.current?.closest('.screen-layer[data-current]')
          : composer.current?.closest<HTMLElement>('[data-page]')?.dataset.present === 'true') ||
        event.isComposing ||
        event.keyCode === 229 ||
        document.querySelector('dialog[open]')
      )
        return;
      const start =
        event.code === 'Space' &&
        event.ctrlKey &&
        event.shiftKey &&
        !event.altKey &&
        !event.metaKey;
      const finish =
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        state.voice.busy;
      if (!start && !finish) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (finish) {
        if (state.voice.phase === 'recording') void state.voice.stop();
      } else if (!state.voice.busy) {
        void state.voice.start({
          text: state.input,
          start: composer.current?.selectionStart ?? state.input.length,
          end: composer.current?.selectionEnd ?? state.input.length,
        });
      }
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [composer, mobile]);
}
