import { useEffect, useLayoutEffect, useState } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';
export type AccentId =
  | 'blue'
  | 'mint'
  | 'purple'
  | 'orange'
  | 'graphite'
  | 'rose'
  | 'teal'
  | 'sky'
  | 'indigo'
  | 'gold'
  | 'coral'
  | `#${string}`;
export type TransitionStyle = 'smooth' | 'snappy' | 'off';

export interface MobilePreferences {
  weight:'light'|'medium'|'bold';
  themeMode: ThemeMode;
  accent: AccentId;
  pageTransition: TransitionStyle;
  springFeedback: boolean;
  reducedMotion: boolean;
}

export const legacyThemeKey = 'workbench:mobile-theme';
export const preferencesKey = 'workbench:mobile-preferences:v1';

export const accentOptions: ReadonlyArray<{
  id: AccentId;
  label: string;
  dark: string;
  darkSoft: string;
  light: string;
  lightSoft: string;
  swatch: string;
}> = [
  {
    id: 'blue',
    label: '系统蓝',
    dark: '#0a84ff',
    darkSoft: 'rgb(10 132 255 / 0.16)',
    light: '#007aff',
    lightSoft: 'rgb(0 122 255 / 0.12)',
    swatch: '#0a84ff',
  },
  {
    id: 'mint',
    label: '薄荷绿',
    dark: '#4ae08c',
    darkSoft: 'rgb(74 224 140 / 0.16)',
    light: '#248a3d',
    lightSoft: 'rgb(36 138 61 / 0.12)',
    swatch: '#5be299',
  },
  {
    id: 'purple',
    label: '星云紫',
    dark: '#b37cff',
    darkSoft: 'rgb(179 124 255 / 0.16)',
    light: '#8944ab',
    lightSoft: 'rgb(137 68 171 / 0.12)',
    swatch: '#b27bf8',
  },
  {
    id: 'orange',
    label: '琥珀橙',
    dark: '#ff9f1a',
    darkSoft: 'rgb(255 159 26 / 0.16)',
    light: '#c96a00',
    lightSoft: 'rgb(201 106 0 / 0.12)',
    swatch: '#f59e0b',
  },
  {
    id: 'graphite',
    label: '石墨灰',
    dark: '#8e8e93',
    darkSoft: 'rgb(142 142 147 / 0.2)',
    light: '#636366',
    lightSoft: 'rgb(99 99 102 / 0.14)',
    swatch: '#8e8e93',
  },
  ...(
    [
      ['rose', '玫瑰粉', '#ff528d', '#c52765'],
      ['teal', '湖水绿', '#30c9af', '#008470'],
      ['sky', '晴空蓝', '#55b9ff', '#0977ac'],
      ['indigo', '靛青', '#8882ff', '#5345c7'],
      ['gold', '金盏黄', '#ffd04a', '#996600'],
      ['coral', '珊瑚红', '#ff695e', '#cb362b'],
    ] as const
  ).map(([id, label, dark, light]) => ({
    id,
    label,
    dark,
    light,
    darkSoft: dark + '29',
    lightSoft: light + '20',
    swatch: dark,
  })),
];

export const themeLabels: Record<ThemeMode, string> = {
  system: '跟随系统',
  light: '浅色',
  dark: 'OLED 纯黑',
};

export const transitionLabels: Record<TransitionStyle, string> = {
  smooth: '柔和',
  snappy: '轻快',
  off: '无过渡',
};

const defaultPreferences: MobilePreferences = {
  weight:'medium',
  themeMode: 'dark',
  accent: 'blue',
  pageTransition: 'smooth',
  springFeedback: true,
  reducedMotion: false,
};

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isAccentId(value: unknown): value is AccentId {
  return (
    (typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)) ||
    accentOptions.some((item) => item.id === value)
  );
}

function isTransitionStyle(value: unknown): value is TransitionStyle {
  return value === 'smooth' || value === 'snappy' || value === 'off';
}

export function readPreferences(): MobilePreferences {
  let themeMode: ThemeMode = defaultPreferences.themeMode;
  try {
    const legacy = localStorage.getItem(legacyThemeKey);
    if (isThemeMode(legacy)) themeMode = legacy;
    const raw = localStorage.getItem(preferencesKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<keyof MobilePreferences, unknown>>;
      return {
        weight:parsed.weight==="light"||parsed.weight==="bold"?parsed.weight:"medium",
        themeMode: isThemeMode(parsed.themeMode) ? parsed.themeMode : themeMode,
        accent: isAccentId(parsed.accent) ? parsed.accent : defaultPreferences.accent,
        pageTransition: isTransitionStyle(parsed.pageTransition)
          ? parsed.pageTransition
          : defaultPreferences.pageTransition,
        springFeedback:
          typeof parsed.springFeedback === 'boolean'
            ? parsed.springFeedback
            : defaultPreferences.springFeedback,
        reducedMotion:
          typeof parsed.reducedMotion === 'boolean'
            ? parsed.reducedMotion
            : defaultPreferences.reducedMotion,
      };
    }
  } catch {
    // Continue with defaults when storage is unavailable.
  }
  return { ...defaultPreferences, themeMode };
}

export function resolveTheme(mode: ThemeMode, systemLight: boolean): ResolvedTheme {
  if (mode === 'system') return systemLight ? 'light' : 'dark';
  return mode;
}

function applyPreferences(
  prefs: MobilePreferences,
  resolved: ResolvedTheme,
  showingAuth: boolean,
  showingWelcome: boolean,
) {
  const root = document.documentElement;
  root.toggleAttribute('data-mobile-auth', showingAuth);
  root.dataset.theme = resolved;
  root.dataset.themeMode = prefs.themeMode;
  root.dataset.weight=prefs.weight;
  root.dataset.accent = prefs.accent;
  root.dataset.pageTransition = prefs.pageTransition;
  root.toggleAttribute('data-spring-off', !prefs.springFeedback);
  root.toggleAttribute('data-reduced-motion', prefs.reducedMotion);

  const option = prefs.accent.startsWith('#')
    ? {
        dark: prefs.accent,
        light: prefs.accent,
        darkSoft: prefs.accent + '29',
        lightSoft: prefs.accent + '20',
      }
    : (accentOptions.find((item) => item.id === prefs.accent) ?? accentOptions[0]);
  root.style.setProperty('--accent', resolved === 'light' ? option.light : option.dark);
  root.style.setProperty(
    '--accent-soft',
    resolved === 'light' ? option.lightSoft : option.darkSoft,
  );

  if (prefs.accent.startsWith('#')) {
    const channels = [1, 3, 5].map((i) => parseInt(prefs.accent.slice(i, i + 2), 16) / 255);
    const [r, g, b] = channels.map((x) =>
      x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4,
    );
    root.style.setProperty(
      '--on-accent',
      0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff',
    );
  } else root.style.removeProperty('--on-accent');
  const colorScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (colorScheme) colorScheme.content = showingWelcome ? 'dark' : resolved;
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColor) {
    themeColor.content = showingWelcome
      ? '#000000'
      : getComputedStyle(root).getPropertyValue('--mobile-background').trim();
  }
}

export function savePreferences(prefs: MobilePreferences) {
  try {
    localStorage.setItem(preferencesKey, JSON.stringify(prefs));
    localStorage.setItem(legacyThemeKey, prefs.themeMode);
  } catch {
    // Active preferences remain applied in memory if storage is blocked.
  }
}

export function useMobilePreferences(showingAuth: boolean, showingWelcome: boolean) {
  const [preferences, setPreferences] = useState<MobilePreferences>(readPreferences);
  const [systemLight, setSystemLight] = useState(
    () => matchMedia('(prefers-color-scheme: light)').matches,
  );

  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: light)');
    const onChange = () => setSystemLight(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme = showingAuth ? 'dark' : resolveTheme(preferences.themeMode, systemLight);

  useLayoutEffect(() => {
    applyPreferences(preferences, resolvedTheme, showingAuth, showingWelcome);
    savePreferences(preferences);
  }, [preferences, resolvedTheme, showingAuth, showingWelcome]);

  function updatePreferences(patch: Partial<MobilePreferences>) {
    setPreferences((current) => ({ ...current, ...patch }));
  }

  return { preferences, resolvedTheme, systemLight, updatePreferences };
}

export function prefersReducedMotion(): boolean {
  return (
    document.documentElement.hasAttribute('data-reduced-motion') ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
