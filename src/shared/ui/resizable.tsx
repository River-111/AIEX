import type { ComponentProps } from 'react';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { cn } from '@/shared/lib/cn';

/**
 * shadcn/ui 风格的可拖拽分栏组件（基于 react-resizable-panels v4）
 * - ResizablePanelGroup：分栏容器，orientation="horizontal" 左右分栏 / "vertical" 上下分栏
 * - ResizablePanel：单个可调整尺寸的区域
 * - ResizableHandle：拖拽手柄（悬停/拖拽时高亮，双击恢复默认尺寸）
 */
function ResizablePanelGroup({ className, ...props }: ComponentProps<typeof Group>) {
  return <Group className={cn('h-full w-full', className)} {...props} />;
}

function ResizablePanel({ className, ...props }: ComponentProps<typeof Panel>) {
  return <Panel className={cn('h-full min-h-0 min-w-0', className)} {...props} />;
}

function ResizableHandle({ className, ...props }: ComponentProps<typeof Separator>) {
  return (
    <Separator
      className={cn(
        'group relative flex shrink-0 items-center justify-center outline-none',
        'aria-[orientation=vertical]:w-3 aria-[orientation=horizontal]:h-3',
        className
      )}
      {...props}
    >
      <div
        className={cn(
          'rounded-full bg-transparent transition-colors duration-150',
          'group-aria-[orientation=vertical]:h-12 group-aria-[orientation=vertical]:w-[3px]',
          'group-aria-[orientation=horizontal]:h-[3px] group-aria-[orientation=horizontal]:w-12',
          'group-hover:bg-border group-data-[separator=hover]:bg-ring',
          'group-data-[separator=active]:bg-foreground/70 group-focus-visible:bg-ring'
        )}
      />
    </Separator>
  );
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup };
