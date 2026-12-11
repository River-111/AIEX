import type { Transition, Variants } from 'motion/react';

/**
 * 全局统一的 Motion 动画预设
 * 所有业务模块应优先复用此处的曲线与 Variants，保证整个交易台动效质感一致。
 */
export const springSnappy: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 32,
  mass: 0.8,
};

export const springGentle: Transition = {
  type: 'spring',
  stiffness: 260,
  damping: 26,
};

export const panelFadeVariants: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
  },
};

export const listItemVariants: Variants = {
  initial: { opacity: 0, y: -6, scale: 0.98 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: springSnappy,
  },
  exit: {
    opacity: 0,
    scale: 0.96,
    transition: { duration: 0.15 },
  },
};
