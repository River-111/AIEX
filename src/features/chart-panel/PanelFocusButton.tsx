import { Maximize2, Minimize2 } from 'lucide-react';

export function PanelFocusButton({ full, label, onToggle }: {
  full: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className="flex shrink-0 cursor-pointer items-center rounded-md px-2 py-1.5 transition-colors hover:bg-secondary hover:text-foreground"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onToggle}
    >
      {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </button>
  );
}
