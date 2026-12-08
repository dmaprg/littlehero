export type PaneMode = 'three' | 'two'
export type Divider = 'left' | 'right'

export interface PaneLayout {
  mode: PaneMode
  threeLeft: number
  threeRight: number
  twoLeft: number
}

export interface PaneWidths {
  left: number
  center: number
  right: number
}

export const DIVIDER_WIDTH = 8
export const MIN_WINDOW_WIDTH = 900
export const MIN_PANES = {
  three: { left: 220, center: 320, right: 278 },
  two: { left: 330, center: 0, right: 330 }
} satisfies Record<PaneMode, PaneWidths>

export const defaultPaneLayout: PaneLayout = {
  mode: 'three',
  threeLeft: 248,
  threeRight: 342,
  twoLeft: 420
}

const isStoredWidth = (width: unknown): width is number =>
  typeof width === 'number' && Number.isFinite(width) && width > 0 && width <= 20000

export function parsePaneLayout(raw: string | null): PaneLayout {
  if (!raw) return { ...defaultPaneLayout }
  try {
    const saved: Partial<PaneLayout> | null = JSON.parse(raw)
    if (!saved) return { ...defaultPaneLayout }
    return {
      mode: saved.mode === 'two' ? 'two' : 'three',
      threeLeft: isStoredWidth(saved.threeLeft) ? saved.threeLeft : defaultPaneLayout.threeLeft,
      threeRight: isStoredWidth(saved.threeRight) ? saved.threeRight : defaultPaneLayout.threeRight,
      twoLeft: isStoredWidth(saved.twoLeft) ? saved.twoLeft : defaultPaneLayout.twoLeft
    }
  } catch {
    return { ...defaultPaneLayout }
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function fitPaneWidths(windowWidth: number, layout: PaneLayout): PaneWidths {
  const { mode } = layout
  const minimum = MIN_PANES[mode]
  const minContent = minimum.left + minimum.center + minimum.right
  const space = Number.isFinite(windowWidth) ? Math.floor(windowWidth) : MIN_WINDOW_WIDTH
  const content = Math.max(minContent, space - DIVIDER_WIDTH * (mode === 'three' ? 2 : 1))

  if (mode === 'two') {
    const left = clamp(Math.round(layout.twoLeft), minimum.left, content - minimum.right)
    return { left, center: 0, right: content - left }
  }

  const extraSpace = content - minContent
  const leftExtra = Math.max(0, Math.round(layout.threeLeft) - minimum.left)
  const rightExtra = Math.max(0, Math.round(layout.threeRight) - minimum.right)
  const requestedExtra = leftExtra + rightExtra

  // When the window shrinks, both side panes give up a proportional share of their
  // spare width. The saved preferences aren't mutated by a temporary window resize.
  const left = minimum.left + (requestedExtra > extraSpace
    ? Math.round(leftExtra * extraSpace / requestedExtra)
    : leftExtra)
  const right = minimum.right + (requestedExtra > extraSpace
    ? extraSpace - (left - minimum.left)
    : rightExtra)
  return { left, center: content - left - right, right }
}

export function dividerRange(widths: PaneWidths, mode: PaneMode, divider: Divider) {
  const minimum = MIN_PANES[mode]
  if (mode === 'two') {
    return { value: widths.left, min: minimum.left, max: widths.left + widths.right - minimum.right }
  }
  if (divider === 'right') {
    return { value: widths.center, min: minimum.center, max: widths.center + widths.right - minimum.right }
  }
  return { value: widths.left, min: minimum.left, max: widths.left + widths.center - minimum.center }
}

export function moveDivider(
  layout: PaneLayout,
  widths: PaneWidths,
  divider: Divider,
  target: number
): PaneLayout {
  const { mode } = layout
  const { value, min, max } = dividerRange(widths, mode, divider)
  const next = clamp(Math.round(target), min, max)
  if (!Number.isFinite(next) || value === next) return layout
  if (mode === 'two') return { ...layout, twoLeft: next }
  if (divider === 'right') {
    return { ...layout, threeLeft: widths.left, threeRight: widths.center + widths.right - next }
  }
  return { ...layout, threeLeft: next, threeRight: widths.right }
}
