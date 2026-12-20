/**
 * 视觉规范（docs/development-plan.md 第 4 章 B5、系统设计说明书 5.10.1）。
 * 浅米白背景、深绿主色、圆角卡片；正文对比度≥4.5:1；状态同时使用文字和图形符号。
 */
export const colors = {
  background: '#FAF7EF',
  surface: '#FFFFFF',
  primary: '#174D38',
  // 正文 #1F2A24 在 #FAF7EF 上实测对比度约 13:1；secondary 约 5.6:1。
  text: '#1F2A24',
  secondaryText: '#46564E',
  border: '#C8D3CC',
  accent: '#2F7D5B',
  danger: '#9A2B20',
  warning: '#7A5200',
  info: '#1F4E79',
  disabled: '#8A978F',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

export const radius = 12;

/** 触控目标不小于 48×48（Android 主要验收平台）。 */
export const touchTarget = 48;
