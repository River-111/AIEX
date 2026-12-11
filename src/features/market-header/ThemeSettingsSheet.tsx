import { useEffect, useState } from 'react';
import { Check, Palette, RotateCcw, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '@/shared/lib/cn';
import { springSnappy } from '@/shared/motion/presets';
import {
  DARK_THEME_PRESETS,
  type LchThemeTokens,
  useThemeStore,
} from '@/shared/theme/themeStore';

const HUE_GRADIENT =
  'linear-gradient(to right, lch(66% 52 0), lch(66% 52 60), lch(66% 52 120), lch(66% 52 180), lch(66% 52 240), lch(66% 52 300), lch(66% 52 360))';

function LchSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  trackBackground,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  trackBackground?: string;
  onChange: (val: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-tabular font-medium text-foreground">
          {value}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={trackBackground ? { background: trackBackground } : undefined}
        className="h-2 w-full cursor-pointer appearance-none rounded-full bg-secondary accent-foreground"
      />
    </div>
  );
}

function presetPreviewColors(t: LchThemeTokens) {
  const step = t.contrast / 10;
  return {
    bg: `lch(${t.baseL}% ${t.baseC} ${t.baseH})`,
    card: `lch(${t.baseL + step * 1.3}% ${t.baseC * 1.1} ${t.baseH})`,
    border: `lch(${t.baseL + step * 3.4}% ${t.baseC * 1.25} ${t.baseH})`,
    accent: `lch(${t.accentL}% ${t.accentC} ${t.accentH})`,
  };
}

export function ThemeSettingsSheet() {
  const [open, setOpen] = useState(false);
  const activePresetId = useThemeStore((s) => s.activePresetId);
  const tokens = useThemeStore((s) => s.tokens);
  const selectPreset = useThemeStore((s) => s.selectPreset);
  const updateTokens = useThemeStore((s) => s.updateTokens);
  const resetActivePreset = useThemeStore((s) => s.resetActivePreset);

  const baseLchStr = `lch(${tokens.baseL}% ${tokens.baseC} ${tokens.baseH})`;
  const accentLchStr = `lch(${tokens.accentL}% ${tokens.accentC} ${tokens.accentH})`;

  // 快捷键 S 打开/关闭主题设置弹窗，Esc 关闭（输入框聚焦或带组合键时不拦截）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) {
        setOpen(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="外观与 LCH 主题色设置 (快捷键 S)"
        aria-label="外观与 LCH 主题色设置"
        className="flex items-center justify-center rounded-lg bg-muted/80 p-2 text-foreground/90 ring-1 ring-border hover:bg-secondary transition-colors cursor-pointer"
      >
        <Palette className="h-3.5 w-3.5 text-ai" />
      </button>

      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            {/* 无模糊无遮挡的透明点击关闭层，完整透出背后交易台实时变色 */}
            <div
              onClick={() => setOpen(false)}
              className="fixed inset-0"
            />

            {/* 居中模态弹窗 */}
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="主题色与外观 (LCH)"
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={springSnappy}
              className="relative z-10 flex max-h-[85vh] w-full max-w-[460px] flex-col overflow-hidden rounded-2xl border border-border bg-popover shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-foreground">主题色与外观 (LCH)</h2>
                    <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      S
                    </kbd>
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    参照 Linear LCH 色彩空间，切换预设实时平滑过渡
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="关闭弹窗"
                  className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <div className="space-y-4">
                  {/* 1. 两套高定深色预设（弹窗宽度充裕，两列并排对比更直观） */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-medium text-foreground">
                      <span>深色预设</span>
                      {activePresetId === 'custom' && (
                        <span className="rounded bg-ai/15 px-1.5 py-0.5 text-[10px] text-ai">
                          自定义 LCH
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      {DARK_THEME_PRESETS.map((preset) => {
                        const isSelected = activePresetId === preset.id;
                        const preview = presetPreviewColors(preset.tokens);

                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => selectPreset(preset.id)}
                            className={cn(
                              'group flex flex-col gap-2 rounded-xl border p-2.5 text-left transition-all cursor-pointer',
                              isSelected
                                ? 'border-ai/60 bg-secondary/70 ring-1 ring-ai/30'
                                : 'border-border bg-card/70 hover:border-input hover:bg-secondary/40'
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div
                                className="flex h-8 w-12 shrink-0 flex-col justify-between rounded-md p-1"
                                style={{
                                  backgroundColor: preview.bg,
                                  border: `1px solid ${preview.border}`,
                                }}
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: preview.accent }}
                                />
                                <div
                                  className="h-3 w-full rounded-sm"
                                  style={{
                                    backgroundColor: preview.card,
                                    border: `1px solid ${preview.border}`,
                                  }}
                                />
                              </div>
                              {isSelected && (
                                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-ai text-ai-foreground">
                                  <Check className="h-2.5 w-2.5" />
                                </span>
                              )}
                            </div>

                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-foreground">
                                {preset.name}
                              </div>
                              <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                                {preset.subtitle}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Linear LCH 实时色表微调 */}
                  <div className="space-y-3.5 rounded-xl border border-border bg-card/70 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground">LCH 实时微调</span>
                      <button
                        type="button"
                        onClick={resetActivePreset}
                        className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        重置
                      </button>
                    </div>

                    <div className="space-y-2.5">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground/80">
                        背景基底 (Base)
                      </div>
                      <LchSlider
                        label="底色色相 (Hue)"
                        value={tokens.baseH}
                        min={0}
                        max={360}
                        unit="°"
                        trackBackground={HUE_GRADIENT}
                        onChange={(baseH) => updateTokens({ baseH })}
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <LchSlider
                          label="底色饱和度 (C)"
                          value={tokens.baseC}
                          min={0}
                          max={22}
                          step={0.5}
                          onChange={(baseC) => updateTokens({ baseC })}
                        />
                        <LchSlider
                          label="底色亮度 (L)"
                          value={tokens.baseL}
                          min={2}
                          max={12}
                          step={0.5}
                          unit="%"
                          onChange={(baseL) => updateTokens({ baseL })}
                        />
                      </div>
                      <LchSlider
                        label="层级对比度 (Contrast)"
                        value={tokens.contrast}
                        min={20}
                        max={48}
                        step={1}
                        onChange={(contrast) => updateTokens({ contrast })}
                      />
                    </div>

                    <div className="space-y-2.5 border-t border-border pt-3">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground/80">
                        AI 强调色 (Accent)
                      </div>
                      <LchSlider
                        label="强调色相 (Hue)"
                        value={tokens.accentH}
                        min={0}
                        max={360}
                        unit="°"
                        trackBackground={HUE_GRADIENT}
                        onChange={(accentH) => updateTokens({ accentH })}
                      />
                      <LchSlider
                        label="强调饱和度 (Chroma)"
                        value={tokens.accentC}
                        min={20}
                        max={68}
                        step={1}
                        onChange={(accentC) => updateTokens({ accentC })}
                      />
                    </div>
                  </div>

                  {/* 3. 当前 LCH 色值速览 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/60 px-3 py-2 font-tabular text-[11px]">
                    <span className="flex items-center gap-1.5 text-foreground">
                      <span
                        className="h-3 w-3 rounded-sm border border-border"
                        style={{ backgroundColor: baseLchStr }}
                      />
                      <span className="text-muted-foreground">Base</span>
                      <code>{baseLchStr}</code>
                    </span>
                    <span className="flex items-center gap-1.5 text-foreground">
                      <span
                        className="h-3 w-3 rounded-sm border border-border"
                        style={{ backgroundColor: accentLchStr }}
                      />
                      <span className="text-muted-foreground">Accent</span>
                      <code>{accentLchStr}</code>
                    </span>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
