export type ContactItem = {
  id: 'xiaohongshu' | 'github' | 'qqmail' | 'gmail';
  label: string;
  href: string;
  external: boolean;
  icon: string;
};

export const contactItems: ContactItem[] = [
  {
    id: 'xiaohongshu',
    label: '小红书',
    href: 'https://xhslink.com/o/AmtMf90vPSy',
    external: true,
    icon: '/contact/xiaohongshu.svg',
  },
  {
    id: 'github',
    label: 'GitHub',
    href: 'https://github.com/JouCristian',
    external: true,
    icon: '/contact/github.svg',
  },
  {
    id: 'qqmail',
    label: 'QQ 邮箱',
    href: 'mailto:484182908@qq.com',
    external: false,
    icon: '/contact/qqmail.svg',
  },
  {
    id: 'gmail',
    label: 'Gmail',
    href: 'mailto:zoujunyi869@gmail.com',
    external: false,
    icon: '/contact/gmail.svg',
  },
];

const cacheName = 'wb-contact-v2';
const iconUrls = new Map<string, string>();
const iconInflight = new Map<string, Promise<string | undefined>>();
const decodedIcons = new Set<HTMLImageElement>();
const iconBus = new EventTarget();

async function cachedContactAsset(url: string) {
  if (!('caches' in window)) return fetch(url);
  void caches.delete('wb-contact-v1').catch(() => {});
  const cache = await caches.open(cacheName);
  const hit = await cache.match(url);
  if (hit) return hit;
  const res = await fetch(url);
  if (!res.ok) throw Error();
  await cache.put(url, res.clone());
  return res;
}

async function warmIcon(url: string): Promise<string | undefined> {
  const ready = iconUrls.get(url);
  if (ready) return ready;
  const pending = iconInflight.get(url);
  if (pending) return pending;
  const task = (async () => {
    try {
      const blob = await (await cachedContactAsset(url)).blob();
      const objectUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.decoding = 'async';
      img.src = objectUrl;
      await img.decode().catch(() => {});
      iconUrls.set(url, objectUrl);
      decodedIcons.add(img);
      iconBus.dispatchEvent(new Event('ready'));
      return objectUrl;
    } catch {
      return undefined;
    } finally {
      iconInflight.delete(url);
    }
  })();
  iconInflight.set(url, task);
  return task;
}

export function getContactIconUrl(url: string) {
  const ready = iconUrls.get(url);
  if (ready) return ready;
  void warmIcon(url);
  return url;
}

export function subscribeContactIcons(listener: () => void) {
  iconBus.addEventListener('ready', listener);
  return () => iconBus.removeEventListener('ready', listener);
}

export function prefetchContactIcons() {
  let stopped = false;
  const frame = requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (stopped) return;
      void Promise.all(contactItems.map((item) => warmIcon(item.icon)));
    }),
  );
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
  };
}
