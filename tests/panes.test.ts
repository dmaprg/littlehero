import { describe, expect, it } from 'vitest'
import {
  defaultPaneLayout,
  dividerRange,
  DIVIDER_WIDTH,
  fitPaneWidths,
  MIN_PANES,
  MIN_WINDOW_WIDTH,
  moveDivider,
  parsePaneLayout
} from '../app/renderer/panes'

describe('Studio pane widths', () => {
  it('gives the preview all remaining space at a typical opening width', () => {
    expect(fitPaneWidths(1280, defaultPaneLayout)).toEqual({ left: 248, center: 674, right: 342 })
  })

  it('fits a 900 px window in both modes and never shrinks below pane minima', () => {
    for (const mode of ['two', 'three'] as const) {
      const layout = { mode, threeLeft: 800, threeRight: 800, twoLeft: 800 }
      const fitted = fitPaneWidths(MIN_WINDOW_WIDTH + 0.9, layout)
      const gutters = mode === 'two' ? DIVIDER_WIDTH : 2 * DIVIDER_WIDTH
      expect(fitted.left + fitted.center + fitted.right + gutters).toBe(MIN_WINDOW_WIDTH)
      for (const pane of ['left', 'center', 'right'] as const) {
        expect(fitted[pane]).toBeGreaterThanOrEqual(MIN_PANES[mode][pane])
        expect(fitPaneWidths(400, layout)[pane]).toBe(MIN_PANES[mode][pane])
      }
    }
  })

  it('rebalances side panes without losing their preferred widths when the window grows again', () => {
    const layout = { ...defaultPaneLayout, threeLeft: 380, threeRight: 438 }
    expect(fitPaneWidths(900, layout)).toEqual({ left: 253, center: 320, right: 311 })
    expect(fitPaneWidths(1280, layout)).toEqual({ left: 380, center: 446, right: 438 })
  })

  it('keeps the third pane fixed and clamps both 3-pane divider ranges to adjacent minimums', () => {
    const layout = { ...defaultPaneLayout }
    const widths = fitPaneWidths(1100, layout)
    const leftRange = dividerRange(widths, 'three', 'left')
    const rightRange = dividerRange(widths, 'three', 'right')
    expect(fitPaneWidths(1100, moveDivider(layout, widths, 'left', 9999)))
      .toEqual({ left: leftRange.max, center: MIN_PANES.three.center, right: widths.right })
    expect(fitPaneWidths(1100, moveDivider(layout, widths, 'right', 9999)))
      .toEqual({ left: widths.left, center: rightRange.max, right: MIN_PANES.three.right })
    expect(fitPaneWidths(1100, moveDivider(layout, widths, 'left', -100)).left).toBe(leftRange.min)
    expect(fitPaneWidths(1100, moveDivider(layout, widths, 'right', -100)).center).toBe(rightRange.min)
  })

  it('moves a two-pane divider without overwriting the three-pane preferences', () => {
    const layout = { ...defaultPaneLayout, mode: 'two' as const }
    const widths = fitPaneWidths(900, layout)
    const next = moveDivider(layout, widths, 'left', 700)
    expect(next).toEqual({ ...layout, twoLeft: 562 })
    expect(fitPaneWidths(900, next)).toEqual({ left: 562, center: 0, right: 330 })
    expect(moveDivider(layout, widths, 'left', widths.left)).toBe(layout)
  })

  it('round-trips both modes and falls back per field for missing or corrupt saved state', () => {
    const layout = { mode: 'two', threeLeft: 285, threeRight: 370, twoLeft: 460 }
    expect(parsePaneLayout(JSON.stringify(layout))).toEqual(layout)
    expect(parsePaneLayout('null')).toEqual(defaultPaneLayout)
    expect(parsePaneLayout('not json')).toEqual(defaultPaneLayout)
    expect(parsePaneLayout('{"mode":"bad","threeLeft":-3,"threeRight":400,"twoLeft":1e999}'))
      .toEqual({ ...defaultPaneLayout, threeRight: 400 })
  })
})
