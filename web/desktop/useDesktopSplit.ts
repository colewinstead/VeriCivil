import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

const MIN_INPUT_WIDTH = 320;
const MIN_RESULTS_WIDTH = 500;
const DIVIDER_WIDTH = 16;
const COMBINED_INPUT_WIDTH = 672;
const KEYBOARD_STEP = 24;

export function useDesktopSplit() {
  const [workspaceWidth, setWorkspaceWidth] = useState<number>();
  const [preferredWidth, setPreferredWidth] = useState<number>();
  const dragOffset = useRef(0);
  const workspaceRef = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWorkspaceWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const maxWidth = (workspaceWidth ?? 1408) - DIVIDER_WIDTH - MIN_RESULTS_WIDTH;
  const stacked = maxWidth < MIN_INPUT_WIDTH;
  const defaultWidth = workspaceWidth !== undefined && workspaceWidth <= 1168 ? 330 : 360;
  const clampWidth = (width: number) => Math.max(MIN_INPUT_WIDTH, Math.min(maxWidth, width));
  const inputWidth = clampWidth(preferredWidth ?? defaultWidth);

  function resizeWithKey(event: KeyboardEvent<HTMLDivElement>) {
    const widths: Record<string, number> = {
      ArrowLeft: inputWidth - KEYBOARD_STEP,
      ArrowRight: inputWidth + KEYBOARD_STEP,
      Home: MIN_INPUT_WIDTH,
      End: maxWidth
    };
    const width = widths[event.key];
    if (typeof width !== "number") return;
    event.preventDefault();
    setPreferredWidth(clampWidth(width));
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    const divider = event.currentTarget;
    dragOffset.current = event.clientX - divider.getBoundingClientRect().left;
    divider.focus({ preventScroll: true });
    divider.setPointerCapture(event.pointerId);
  }

  function resizeWithPointer(event: PointerEvent<HTMLDivElement>) {
    const divider = event.currentTarget;
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const workspaceLeft = divider.parentElement!.getBoundingClientRect().left;
    setPreferredWidth(clampWidth(Math.round(event.clientX - workspaceLeft - dragOffset.current)));
  }

  return {
    workspaceRef,
    stacked,
    combined: !stacked && inputWidth >= COMBINED_INPUT_WIDTH,
    columns: `${inputWidth}px ${DIVIDER_WIDTH}px minmax(0, 1fr)`,
    dividerProps: {
      "aria-valuemin": MIN_INPUT_WIDTH,
      "aria-valuemax": maxWidth,
      "aria-valuenow": inputWidth,
      onKeyDown: resizeWithKey,
      onPointerDown: startDrag,
      onPointerMove: resizeWithPointer,
      onPointerUp: resizeWithPointer
    }
  };
}
