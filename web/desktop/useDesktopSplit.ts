import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

const MIN_INPUT_WIDTH = 320;
const MIN_RESULTS_WIDTH = 500;
const DIVIDER_WIDTH = 16;
const COMBINED_INPUT_WIDTH = 672;
const KEYBOARD_STEP = 24;

export function useDesktopSplit(moveFocusToInputTab: () => void) {
  const [workspaceWidth, setWorkspaceWidth] = useState(1408);
  const [defaultWidth, setDefaultWidth] = useState(360);
  const [preferredWidth, setPreferredWidth] = useState<number>();
  const dividerRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef({ clientX: 0, inputWidth: 0 });
  const workspaceRef = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width);
      const document = element.ownerDocument;
      if (width < MIN_INPUT_WIDTH + DIVIDER_WIDTH + MIN_RESULTS_WIDTH && dividerRef.current === document.activeElement) {
        moveFocusToInputTab();
      }
      setWorkspaceWidth(width);
      setDefaultWidth(document.documentElement.clientWidth <= 1200 ? 330 : 360);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [moveFocusToInputTab]);

  const maxWidth = workspaceWidth - DIVIDER_WIDTH - MIN_RESULTS_WIDTH;
  const stacked = maxWidth < MIN_INPUT_WIDTH;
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
    dragStart.current = { clientX: event.clientX, inputWidth };
    divider.focus({ preventScroll: true });
    divider.setPointerCapture(event.pointerId);
  }

  function resizeWithPointer(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const start = dragStart.current;
    setPreferredWidth(clampWidth(Math.round(start.inputWidth + event.clientX - start.clientX)));
  }

  return {
    workspaceRef,
    stacked,
    combined: !stacked && inputWidth >= COMBINED_INPUT_WIDTH,
    columns: `${inputWidth}px ${DIVIDER_WIDTH}px minmax(0, 1fr)`,
    dividerProps: {
      ref: dividerRef,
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
