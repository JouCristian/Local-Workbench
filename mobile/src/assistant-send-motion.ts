import { prefersReducedMotion } from './preferences';

export type SendOrigin = {
  bounds: DOMRect;
  files: DOMRect[];
  composerHeight: number;
  color: string;
  background: string;
  font: string;
  lineHeight: string;
  letterSpacing: string;
  scrollTop: number;
  anchor?: { id: string; top: number };
};

export function captureSendOrigin(input: HTMLTextAreaElement | null): SendOrigin | null {
  const form = input?.form;
  if (
    !input ||
    !form ||
    prefersReducedMotion() ||
    document.documentElement.dataset.pageTransition === 'off'
  )
    return null;
  const bounds = input.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return null;
  const style = getComputedStyle(input);
  const reading = form.closest('.assistant-page')?.querySelector('.assistant-reading');
  const viewport = reading?.getBoundingClientRect();
  const previous =
    viewport &&
    Array.from(reading!.querySelectorAll<HTMLElement>('[data-message-id]'))
      .reverse()
      .find((message) => {
        const rect = message.getBoundingClientRect();
        return rect.bottom > viewport.top && rect.top < viewport.bottom;
      });
  return {
    bounds,
    files: Array.from(
      form.closest('.assistant-page')?.querySelectorAll('.assistant-attachment-drafts li') ?? [],
      (el) => el.getBoundingClientRect(),
    ),
    composerHeight: form.getBoundingClientRect().height,
    color: style.color,
    background: getComputedStyle(form).backgroundColor,
    font: style.font,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    scrollTop: input.scrollTop,
    anchor: previous?.dataset.messageId
      ? { id: previous.dataset.messageId, top: previous.getBoundingClientRect().top }
      : undefined,
  };
}

export function morphSentMessage(
  origin: SendOrigin,
  bubble: HTMLElement,
  form: HTMLFormElement,
  settle: () => void,
) {
  const fileOnly = bubble.matches('.assistant-attachment-names');
  const target = bubble.getBoundingClientRect();
  if (
    !target.width ||
    !target.height ||
    prefersReducedMotion() ||
    document.documentElement.dataset.pageTransition === 'off'
  ) {
    settle();
    return;
  }
  const { bounds } = origin;
  const style = getComputedStyle(bubble);
  const copy = document.createElement('div');
  copy.className = 'assistant-sent-morph';
  copy.setAttribute('aria-hidden', 'true');
  Object.assign(copy.style, {
    left: `${bounds.left}px`,
    top: `${bounds.top}px`,
    color: origin.color,
  });
  const initialText = document.createElement('span');
  const finalText = document.createElement('span');
  for (const layer of [initialText, finalText]) layer.textContent = bubble.textContent;
  Object.assign(initialText.style, {
    width: `${bounds.width}px`,
    top: `${-origin.scrollTop}px`,
    left: '0',
    font: origin.font,
    lineHeight: origin.lineHeight,
    letterSpacing: origin.letterSpacing,
  });
  Object.assign(finalText.style, {
    width: `${target.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)}px`,
    font: style.font,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    top: '0',
    left: '0',
  });
  copy.append(initialText, finalText);
  if (fileOnly) copy.style.visibility = 'hidden';
  document.body.append(copy);
  const timing = { duration: 760, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'both' } as const;
  const textShift = `translate(${style.paddingLeft}, ${style.paddingTop})`;
  const animations = [
    copy.animate(
      [
        {
          transform: 'translate3d(0,0,0)',
          width: `${bounds.width}px`,
          height: `${bounds.height}px`,
          borderRadius: '5px',
          backgroundColor: origin.background,
          padding: '0px',
        },
        {
          transform: `translate3d(${target.left - bounds.left}px, ${target.top - bounds.top}px, 0)`,
          width: `${target.width}px`,
          height: `${target.height}px`,
          borderRadius: style.borderRadius,
          backgroundColor: style.backgroundColor,
          padding: style.padding,
        },
      ],
      { ...timing, id: 'assistant-send-shared-bubble' },
    ),
    initialText.animate(
      [{ opacity: 1 }, { opacity: 1, offset: 0.28 }, { opacity: 0, offset: 0.54 }, { opacity: 0 }],
      timing,
    ),
    finalText.animate(
      [
        { opacity: 0, transform: 'translate(0, 0)' },
        { opacity: 0, offset: 0.34 },
        { opacity: 1, offset: 0.68 },
        { opacity: 1, transform: textShift },
      ],
      timing,
    ),
  ];
  const trays: HTMLElement[] = [];
  const page = form.closest('.assistant-page');
  const items = bubble
    .closest('.assistant-user')
    ?.querySelectorAll<HTMLElement>('.assistant-attachment-names li');
  items?.forEach((item, i) => {
    const from = origin.files[i],
      to = item.getBoundingClientRect();
    if (!page || !from || !to.width || !from.width) return;
    const tray = document.createElement('ul');
    tray.className = 'assistant-attachment-names assistant-file-flight';
    tray.setAttribute('aria-hidden', 'true');
    tray.inert = true;
    const clone = item.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('dialog').forEach((node) => node.remove());
    tray.append(clone);
    page.append(tray);
    trays.push(tray);
    const parent = tray.getBoundingClientRect();
    Object.assign(tray.style, {
      left: from.left - parent.left + 'px',
      top: from.top - parent.top + 'px',
    });
    animations.push(
      tray.animate(
        [
          { width: from.width + 'px', height: from.height + 'px', transform: 'none' },
          {
            width: to.width + 'px',
            height: to.height + 'px',
            transform:
              'translate3d(' + (to.left - from.left) + 'px,' + (to.top - from.top) + 'px,0)',
          },
        ],
        { ...timing, id: 'assistant-file-flight' },
      ),
    );
  });
  const finalHeight = form.getBoundingClientRect().height;
  const reading = bubble.closest<HTMLElement>('.assistant-reading');
  const previous =
    origin.anchor &&
    reading?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(origin.anchor.id)}"]`);
  if (reading && previous && origin.anchor) {
    const shift =
      origin.anchor.top -
      previous.getBoundingClientRect().top +
      Math.max(0, origin.composerHeight - finalHeight);
    if (Math.abs(shift) > 1 && Math.abs(shift) < reading.clientHeight) {
      const viewport = reading.getBoundingClientRect();
      for (const article of previous.parentElement!.querySelectorAll<HTMLElement>(
        '[data-message-id]:not([data-shared-message])',
      )) {
        if (article === bubble.parentElement?.nextElementSibling) continue;
        const rect = article.getBoundingClientRect();
        if (rect.bottom + Math.max(0, shift) < viewport.top || rect.top > viewport.bottom) continue;
        animations.push(
          article.animate([{ translate: `0 ${shift}px` }, { translate: '0 0' }], {
            ...timing,
            fill: 'none',
          }),
        );
      }
    }
  }
  if (Math.abs(origin.composerHeight - finalHeight) > 1) {
    animations.push(
      form.animate([{ height: `${origin.composerHeight}px` }, { height: `${finalHeight}px` }], {
        ...timing,
        fill: 'none',
        id: 'assistant-send-composer',
      }),
    );
  }
  const viewport = window.visualViewport;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    viewport?.removeEventListener('resize', finish);
    viewport?.removeEventListener('scroll', finish);
    reduced.removeEventListener('change', finish);
    animations.forEach((animation) => animation.cancel());
    trays.forEach((t) => t.remove());
    copy.remove();
  };
  const finish = () => {
    // Reveal the real bubble in the same paint that removes its overlay.
    close();
    bubble.closest('.assistant-user')?.removeAttribute('data-shared-message');
    settle();
  };
  viewport?.addEventListener('resize', finish);
  viewport?.addEventListener('scroll', finish);
  reduced.addEventListener('change', finish);
  void animations[0].finished.then(finish, () => {});
  return () => {
    close();
  };
}
