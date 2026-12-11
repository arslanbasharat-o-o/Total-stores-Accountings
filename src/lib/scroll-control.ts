export type ScrollTarget = "top" | "bottom";

export interface ScrollControlState {
  visible: boolean;
  target: ScrollTarget;
}

/** Decide which edge the floating scroll control should offer. */
export function getScrollControl(
  scrollY: number,
  viewportHeight: number,
  documentHeight: number,
  previousScrollY: number,
): ScrollControlState {
  const maxScroll = Math.max(0, documentHeight - viewportHeight);
  if (maxScroll <= 64) return { visible: false, target: "top" };

  if (scrollY <= 24) {
    return { visible: previousScrollY > scrollY, target: "bottom" };
  }
  if (scrollY >= maxScroll - 24) {
    return { visible: previousScrollY < scrollY, target: "top" };
  }

  return {
    visible: true,
    target: previousScrollY === scrollY || scrollY > previousScrollY ? "top" : "bottom",
  };
}
