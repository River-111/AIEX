import { useEffect, useRef, useState } from 'react';
import { LayoutGrid, RotateCcw } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '@/shared/lib/cn';
import { springSnappy } from '@/shared/motion/presets';
import { WORKSPACE_MODULES, useLayoutStore } from '@/shared/layout/layoutStore';

export function ModuleManagerPopover() {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const modules = useLayoutStore((s) => s.modules);
  const toggleModule = useLayoutStore((s) => s.toggleModule);
  const resetModules = useLayoutStore((s) => s.resetModules);

  const visibleCount = Object.values(modules).filter(Boolean).length;
  const totalCount = WORKSPACE_MODULES.length;
  const hasHidden = visibleCount < totalCount;

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="展开或关闭交易台功能模块"
        className={cn(
          'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 transition-colors cursor-pointer',
          open || hasHidden
            ? 'bg-ai/15 text-ai ring-ai/35 hover:bg-ai/20'
            : 'bg-muted/80 text-foreground/90 ring-border hover:bg-secondary'
        )}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
        <span>模块管理</span>
        <span
          className={cn(
            'rounded px-1 py-0.2 text-[10px] font-tabular',
            hasHidden ? 'bg-ai/25 text-ai' : 'bg-secondary text-muted-foreground'
          )}
        >
          {visibleCount}/{totalCount}
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={springSnappy}
            className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-border bg-popover p-2.5 shadow-2xl"
          >
            <div className="mb-2 flex items-center justify-between border-b border-border pb-2">
              <div>
                <div className="text-xs font-semibold text-foreground">工作台模块管理</div>
                <div className="text-[10px] text-muted-foreground">
                  按需展开或关闭面板，配置自动保存
                </div>
              </div>
              {hasHidden && (
                <button
                  type="button"
                  onClick={resetModules}
                  className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-1 text-[10px] font-medium text-foreground hover:bg-accent transition-colors cursor-pointer"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  全部显示
                </button>
              )}
            </div>

            <div className="space-y-1">
              {WORKSPACE_MODULES.map((item) => {
                const enabled = modules[item.key];
                const isLastVisible = enabled && visibleCount <= 1;

                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={isLastVisible}
                    onClick={() => toggleModule(item.key)}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                      isLastVisible
                        ? 'cursor-not-allowed opacity-70'
                        : 'cursor-pointer hover:bg-muted/70'
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-foreground">{item.label}</span>
                        <span className="rounded bg-secondary px-1 py-0.2 text-[9px] text-muted-foreground">
                          {item.zone}
                        </span>
                      </div>
                      <p className="truncate text-[10px] text-muted-foreground">
                        {item.description}
                      </p>
                    </div>

                    {/* Switch 开关 */}
                    <span
                      aria-checked={enabled}
                      role="switch"
                      className={cn(
                        'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors',
                        enabled ? 'bg-buy' : 'bg-secondary ring-1 ring-border'
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-3 w-3 rounded-full bg-foreground shadow-xs transition-transform',
                          enabled ? 'translate-x-3.5' : 'translate-x-0.5'
                        )}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
