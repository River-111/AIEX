import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface LchThemeTokens {
  /** 背景底色亮度 (2 - 14%) */
  baseL: number;
  /** 背景底色饱和度 (0 - 24) */
  baseC: number;
  /** 背景底色色相 (0 - 360) */
  baseH: number;
  /** 强调/AI 主色亮度 (52 - 82%) */
  accentL: number;
  /** 强调/AI 主色饱和度 (18 - 72) */
  accentC: number;
  /** 强调/AI 主色色相 (0 - 360) */
  accentH: number;
  /** 面板层级对比度 (20 - 50) */
  contrast: number;
}

export interface ThemePreset {
  id: string;
  name: string;
  subtitle: string;
  tokens: LchThemeTokens;
}

export const DARK_THEME_PRESETS: ThemePreset[] = [
  {
    id: 'linear-obsidian',
    name: 'Linear 曜石黑',
    subtitle: '中性微冷碳黑 · 经典靛紫高光',
    tokens: {
      baseL: 4.5,
      baseC: 2.5,
      baseH: 264,
      accentL: 66,
      accentC: 46,
      accentH: 274,
      contrast: 32,
    },
  },
  {
    id: 'midnight-cobalt',
    name: '深海午夜蓝',
    subtitle: '深邃钴蓝底色 · 冰川青蓝强调',
    tokens: {
      baseL: 7.5,
      baseC: 12.5,
      baseH: 252,
      accentL: 74,
      accentC: 42,
      accentH: 205,
      contrast: 36,
    },
  },
];

let transitionTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 将 LCH 种子参数派生为全站 12 个语义 CSS 变量并写入 :root
 * @param smooth 为 true 时开启 380ms Linear 同款平滑色彩过渡（切预设）；拖动滑块时为 false 保持零延迟跟手
 */
export function applyLchThemeToRoot(tokens: LchThemeTokens, smooth = false): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;

  if (smooth) {
    root.dataset.themeTransition = 'on';
  } else {
    delete root.dataset.themeTransition;
    if (transitionTimer) {
      clearTimeout(transitionTimer);
      transitionTimer = null;
    }
  }

  const { baseL, baseC, baseH, accentL, accentC, accentH, contrast } = tokens;
  const step = contrast / 10; // 约 2.0 ~ 5.0 亮度阶梯

  const lch = (l: number, c: number, h: number) =>
    `lch(${Math.min(98, Math.max(0, l)).toFixed(2)}% ${Math.max(0, c).toFixed(2)} ${Math.round(h)})`;

  root.style.setProperty('--background', lch(baseL, baseC, baseH));
  root.style.setProperty('--card', lch(baseL + step * 1.15, baseC * 1.05, baseH));
  root.style.setProperty('--popover', lch(baseL + step * 1.9, baseC * 1.1, baseH));
  root.style.setProperty('--muted', lch(baseL + step * 1.65, baseC * 1.05, baseH));
  root.style.setProperty('--secondary', lch(baseL + step * 2.5, baseC * 1.15, baseH));
  root.style.setProperty('--accent', lch(baseL + step * 3.4, baseC * 1.2, baseH));
  root.style.setProperty('--border', lch(baseL + step * 3.1, baseC * 1.25, baseH));
  root.style.setProperty('--input', lch(baseL + step * 4.1, baseC * 1.3, baseH));
  root.style.setProperty('--ring', lch(accentL * 0.82, accentC * 0.7, accentH));
  root.style.setProperty('--foreground', lch(93.5, Math.min(4, baseC * 0.3), baseH));
  root.style.setProperty('--muted-foreground', lch(61, Math.min(10, baseC * 0.65), baseH));
  root.style.setProperty('--ai', lch(accentL, accentC, accentH));

  if (smooth) {
    if (transitionTimer) clearTimeout(transitionTimer);
    transitionTimer = setTimeout(() => {
      delete root.dataset.themeTransition;
      transitionTimer = null;
    }, 550);
  }
}

interface ThemeState {
  activePresetId: string | 'custom';
  tokens: LchThemeTokens;

  selectPreset: (presetId: string) => void;
  updateTokens: (patch: Partial<LchThemeTokens>) => void;
  resetActivePreset: () => void;
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      activePresetId: DARK_THEME_PRESETS[0].id,
      tokens: DARK_THEME_PRESETS[0].tokens,

      selectPreset: (presetId) => {
        const preset = DARK_THEME_PRESETS.find((p) => p.id === presetId);
        if (!preset) return;
        set({ activePresetId: preset.id, tokens: { ...preset.tokens } });
        applyLchThemeToRoot(preset.tokens, true);
      },

      updateTokens: (patch) => {
        const next = { ...get().tokens, ...patch };
        set({ activePresetId: 'custom', tokens: next });
        applyLchThemeToRoot(next, false);
      },

      resetActivePreset: () => {
        const curId = get().activePresetId;
        const target =
          DARK_THEME_PRESETS.find((p) => p.id === curId) ?? DARK_THEME_PRESETS[0];
        set({ activePresetId: target.id, tokens: { ...target.tokens } });
        applyLchThemeToRoot(target.tokens, true);
      },
    }),
    {
      name: 'ai-futures-lch-theme-v1',
      onRehydrateStorage: () => (state) => {
        if (state?.tokens) {
          applyLchThemeToRoot(state.tokens, false);
        }
      },
    }
  )
);
