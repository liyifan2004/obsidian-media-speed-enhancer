/**
 * 工具栏窄布局决策（纯逻辑，可单测）。
 *
 * 单行布局需要「控件组宽度 + 右间隙 + 原生播放器最小宽度」；
 * 容器更窄时切到上下换行布局（控件在上、媒体整行在下），绝不溢出视口。
 */

/** 单行布局下给原生播放器保留的最小宽度（CSS px） */
export const MIN_SINGLE_ROW_MEDIA_WIDTH = 160;

export function shouldUseNarrowLayout(
  containerWidth: number,
  singleRowWrapWidth: number,
  rightGap: number,
  minMediaWidth: number = MIN_SINGLE_ROW_MEDIA_WIDTH
): boolean {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return false;
  return containerWidth < singleRowWrapWidth + rightGap + minMediaWidth;
}
