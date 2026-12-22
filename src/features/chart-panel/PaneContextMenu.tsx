import { createContext, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, X } from 'lucide-react';
import { labels, type Pane } from './deskLayout';

export interface PaneMenuTarget {
  id: Pane;
  x: number;
  y: number;
  restore?: () => void;
}

export const OpenPaneMenu = createContext<((target: PaneMenuTarget) => void) | null>(null);

export function PaneContextMenu({ target, close, dismiss }: {
  target: PaneMenuTarget;
  close?: () => void;
  dismiss: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const menu = root.current;
    if (!menu) return;
    menu.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true });
    function outside(event: Event) {
      if (!menu?.contains(event.target as Node)) dismiss();
    }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }
    }
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('focusin', outside, true);
    window.addEventListener('scroll', outside, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('focusin', outside, true);
      window.removeEventListener('scroll', outside, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [target, dismiss]);

  return createPortal(
    <div ref={root} role="menu" aria-label={labels[target.id] + '模块操作'}
      onContextMenu={e => e.preventDefault()}
      style={{ left: Math.max(6, Math.min(target.x, innerWidth - 198)), top: Math.max(6, Math.min(target.y, innerHeight - (target.restore ? 120 : 84))) }}
      className="fixed z-[110] w-48 rounded-xl border border-border bg-popover p-1 text-xs text-foreground shadow-xl">
      <div className="truncate px-2 py-1.5 text-muted-foreground">{labels[target.id]}</div>
      {target.restore && (
        <button type="button" role="menuitem" className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-2 hover:bg-accent focus:bg-accent"
          onClick={() => { dismiss(); target.restore?.(); }}>
          <RotateCcw size={14} />恢复默认缩放
        </button>
      )}
      <button type="button" role="menuitem" disabled={!close}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-2 hover:bg-accent focus:bg-accent disabled:cursor-not-allowed disabled:text-muted-foreground"
        onClick={() => { dismiss(); close?.(); }}>
        <X size={14} />{close ? '关闭当前模块' : '至少保留一个模块'}
      </button>
    </div>, document.body,
  );
}
