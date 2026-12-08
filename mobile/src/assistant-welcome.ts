export function dismissAssistantSuggestions(frame: HTMLElement) {
  const reading = frame.querySelector<HTMLElement>('.assistant-reading[data-welcome]');
  const page = reading?.closest<HTMLElement>('.assistant-page');
  if (!reading || !page || page.hasAttribute('data-assistant-typed')) return;

  const suggestions = reading.querySelector<HTMLElement>(
    '.content-fade-layer:not([inert]) .assistant-suggestions',
  );
  if (suggestions) {
    suggestions.style.setProperty(
      '--assistant-suggestions-top',
      `${suggestions.offsetTop - reading.scrollTop}px`,
    );
    suggestions.inert = true;
    suggestions.setAttribute('data-disappearing', '');
    suggestions.getAnimations({ subtree: true }).forEach((animation) => {
      if (animation.id.startsWith('assistant-suggestion-refresh-')) animation.cancel();
    });
  }
  reading.setAttribute('data-welcome-locked', '');
  page.setAttribute('data-assistant-typed', '');
}
