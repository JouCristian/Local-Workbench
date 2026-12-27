export type WallpaperMode = 'light' | 'dark';

export type FocusWallpaper = {
  id: string;
  name: string;
  mode: WallpaperMode;
  ink: WallpaperMode; // 'light' = light text on dark image; 'dark' = dark text on light image
  url: string | null;
  preview: string | null;
  gradient: string;
};

const artwork: [string, string, WallpaperMode, WallpaperMode][] = [
  ['1-8f5fa31f.webp', '松间白屋', 'light', 'light'],
  ['2-14a59633.webp', '星松', 'dark', 'light'],
  ['3-b002cc2b.webp', '湖畔', 'light', 'light'],
  ['4-6f878ff7.webp', '海角', 'light', 'dark'],
  ['5-cb4ec86c.webp', '金秋', 'light', 'dark'],
  ['6-700ac17b.webp', '深海', 'dark', 'light'],
  ['7-318c35c3.webp', '营火', 'dark', 'light'],
  ['8-82bbf34c.webp', '月湾', 'dark', 'light'],
  ['9-1f154a0b.webp', '赤霞', 'dark', 'light'],
  ['10-09e9383b.webp', '浅湾', 'light', 'dark'],
  ['11-10d81d0e.webp', '天光', 'light', 'dark'],
  ['12-d7a2ac66.webp', '云岛', 'light', 'dark'],
  ['13-be293c2d.webp', '暮光', 'dark', 'light'],
  ['14-5adcaf07.webp', '雪峰', 'light', 'dark'],
  ['15-141ba105.webp', '牧场', 'light', 'light'],
  ['16-3afe93b4.webp', '潮声', 'light', 'light'],
  ['17-fa9ee813.webp', '静滩', 'dark', 'light'],
  ['18-e1d45e19.webp', '蓝洞', 'dark', 'light'],
  ['19-a8b197f9.webp', '寒夜', 'dark', 'light'],
  ['20-8b93ae19.webp', '晨雾', 'light', 'dark'],
  ['21-0ae8848f.webp', '浮光', 'dark', 'light'],
  ['22-4d538bcb.webp', '碧海', 'light', 'light'],
  ['23-eac99956.webp', '海窗', 'dark', 'light'],
  ['24-31d5268a.webp', '极夜', 'dark', 'light'],
  ['25-17153f92.webp', '古城', 'dark', 'light'],
  ['26-b578c4d3.webp', '暮港', 'dark', 'light'],
  ['27-a0601169.webp', '晚风', 'light', 'dark'],
];

const dynamicGradients: FocusWallpaper[] = [
  {
    id: 'dynamic-light',
    name: '动态浅色',
    mode: 'light',
    ink: 'dark',
    url: null,
    preview: null,
    gradient:
      'radial-gradient(ellipse at 20% 10%, color-mix(in srgb, var(--primary) 32%, transparent), transparent 65%), linear-gradient(155deg, #eef3f8, #dce6f2 55%, #c5d4e6)',
  },
  {
    id: 'dynamic-dark',
    name: '动态深色',
    mode: 'dark',
    ink: 'light',
    url: null,
    preview: null,
    gradient:
      'radial-gradient(ellipse at 22% 16%, color-mix(in srgb, var(--primary) 42%, transparent), transparent 62%), linear-gradient(155deg, #121a24, #182330 55%, #0c1016)',
  },
];

export const focusWallpapers: FocusWallpaper[] = [
  ...dynamicGradients,
  ...artwork.map(([file, name, mode, ink]) => ({
    id: `wall-${file.split('-')[0]}`,
    name,
    mode,
    ink,
    url: `/wallpapers/${mode}/${file}`,
    preview: `/wallpapers/${mode}/sm-${file}`,
    gradient: mode === 'dark' ? dynamicGradients[1].gradient : dynamicGradients[0].gradient,
  })),
];

export function pickRandomWallpaper(mode: WallpaperMode, previousId?: string): FocusWallpaper {
  const pool = focusWallpapers.filter((w) => w.mode === mode && w.url);
  const filtered = pool.length > 1 ? pool.filter((w) => w.id !== previousId) : pool;
  return filtered[Math.floor(Math.random() * filtered.length)] ?? dynamicGradients[mode === 'dark' ? 1 : 0];
}

/** Load a custom local image file and sample center luminance for automatic ink contrast. */
export async function loadCustomWallpaperFile(file: File): Promise<{ dataUrl: string; ink: WallpaperMode }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = objectUrl;
    await img.decode();
    const canvas = document.createElement('canvas');
    const maxDim = 1920;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法处理图片');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const sample = ctx.getImageData(
      Math.floor(canvas.width * 0.3),
      Math.floor(canvas.height * 0.35),
      Math.max(1, Math.floor(canvas.width * 0.4)),
      Math.max(1, Math.floor(canvas.height * 0.3)),
    ).data;
    let lum = 0;
    for (let i = 0; i < sample.length; i += 4) {
      lum += sample[i] * 0.2126 + sample[i + 1] * 0.7152 + sample[i + 2] * 0.0722;
    }
    const avg = lum / (sample.length / 4);
    const dataUrl = canvas.toDataURL('image/webp', 0.84);
    return { dataUrl, ink: avg > 148 ? 'dark' : 'light' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
