import type { ScreenTransition } from './navigation';

const resting = { opacity: 1, transform: 'none' };
const covered = { opacity: 0.92, transform: 'translateX(-16%)' };
const right = { opacity: 1, transform: 'translateX(100%)' };
const faded = { opacity: 0, transform: 'none' };

function renderedFrame(screen: HTMLElement) {
  const { opacity, transform } = getComputedStyle(screen);
  return { opacity, transform };
}

export function animateScreens(
  incoming: HTMLElement,
  outgoing: HTMLElement,
  kind: ScreenTransition,
  running: Animation[],
) {
  const from = kind === 'push' ? right : kind === 'pop' ? covered : faded;
  const wasAnimating = incoming.getAnimations().some(({ id }) => id.startsWith('screen-'));
  const incomingStart = wasAnimating ? renderedFrame(incoming) : from;
  const outgoingStart = renderedFrame(outgoing);
  const to = kind === 'push' ? covered : kind === 'pop' ? right : { ...outgoingStart, opacity: 0 };
  running.forEach((animation) => animation.cancel());

  const timing: KeyframeAnimationOptions = {
    duration: kind === 'push' ? 380 : kind === 'pop' ? 340 : 300,
    easing: 'cubic-bezier(0.32, 0.14, 0.28, 1)',
    fill: 'both',
  };
  return [
    incoming.animate([incomingStart, resting], { ...timing, id: 'screen-enter' }),
    outgoing.animate([outgoingStart, to], { ...timing, id: 'screen-leave' }),
  ];
}
