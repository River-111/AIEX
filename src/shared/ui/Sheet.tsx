import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { springSnappy } from '@/shared/motion/presets';

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
}

/**
 * 通用右侧滑出抽屉弹窗（shadcn/ui Sheet 风格 + Motion 弹簧过渡）
 */
export function Sheet({ open, onOpenChange, title, description, children }: SheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          {/* 半透明磨砂遮罩 */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => onOpenChange(false)}
            className="fixed inset-0 bg-background/55 backdrop-blur-[2px]"
          />

          {/* 右侧滑出内容抽屉 */}
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={springSnappy}
            className="relative z-10 flex h-full w-full max-w-[360px] flex-col border-l border-border bg-popover shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-foreground">{title}</h2>
                {description && (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                aria-label="关闭抽屉"
                className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
