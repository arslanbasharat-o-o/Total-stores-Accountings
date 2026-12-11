import { describe, expect, it } from "vitest";
import { getScrollControl } from "@/lib/scroll-control";

describe("scroll control", () => {
  it("offers the top when the user is moving down", () => {
    expect(getScrollControl(700, 800, 3_000, 600)).toEqual({ visible: true, target: "top" });
  });

  it("offers the bottom when the user is moving up", () => {
    expect(getScrollControl(700, 800, 3_000, 900)).toEqual({ visible: true, target: "bottom" });
  });

  it("keeps the control useful at the document edges", () => {
    expect(getScrollControl(0, 800, 3_000, 100)).toEqual({ visible: true, target: "bottom" });
    expect(getScrollControl(2_200, 800, 3_000, 2_100)).toEqual({ visible: true, target: "top" });
  });

  it("hides when there is no meaningful page to travel", () => {
    expect(getScrollControl(0, 800, 850, 0)).toEqual({ visible: false, target: "top" });
  });
});
