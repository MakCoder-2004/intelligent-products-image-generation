import { describe, expect, it } from "vitest";
import { moveReviewFocus, nextPending, pickerShortcut, reviewShortcut } from "./keyboard";

describe("review keyboard controls", () => {
  const key = (key: string, code = "", ctrlKey = false) => ({
    key, code, ctrlKey, metaKey: false, altKey: false,
  });

  it("maps review actions and leaves text and browser shortcuts alone", () => {
    expect(reviewShortcut(key("A"), false)).toBe("approve");
    expect(reviewShortcut(key("ق", "KeyR"), false)).toBe("reject");
    expect(reviewShortcut(key("g"), false)).toBe("regenerate");
    expect(reviewShortcut(key("e"), false)).toBe("edit");
    expect(reviewShortcut(key("ء", "KeyX"), false)).toBe("toggleSelection");
    expect(reviewShortcut(key("ArrowUp"), false)).toBe("ArrowUp");
    expect(reviewShortcut(key("a", "KeyA", true), false)).toBeUndefined();
    expect(reviewShortcut(key("r"), true)).toBeUndefined();
    expect(reviewShortcut(key("ArrowDown"), true)).toBeUndefined();
  });

  it("mirrors horizontal movement and moves by a visual row vertically", () => {
    expect(moveReviewFocus("ArrowRight", 0, 8, 3, false)).toBe(1);
    expect(moveReviewFocus("ArrowLeft", 0, 8, 3, true)).toBe(1);
    expect(moveReviewFocus("ArrowRight", 1, 8, 3, true)).toBe(0);
    expect(moveReviewFocus("ArrowLeft", 2, 8, 3, true)).toBe(2);
    expect(moveReviewFocus("ArrowDown", 1, 8, 3, true)).toBe(4);
    expect(moveReviewFocus("ArrowUp", 4, 8, 3, false)).toBe(1);
    expect(moveReviewFocus("ArrowDown", 5, 8, 3, false)).toBe(5);
  });

  it("skips decided cards, wraps to pending cards, and excludes the current card", () => {
    const items = [
      { id: "a", state: "pending" }, { id: "b", state: "approved" },
      { id: "c", state: "rejected" }, { id: "d", state: "pending" },
    ];
    expect(nextPending(items, 0)).toBe("d");
    expect(nextPending(items, 3)).toBe("a");
    expect(nextPending(items.slice(0, 3), 0)).toBeUndefined();
  });

  it("limits picker numbers to the available list and respects text entry", () => {
    expect(pickerShortcut("6", 6, false)).toBe(5);
    expect(pickerShortcut("3", 3, false)).toBe(2);
    expect(pickerShortcut("4", 3, false)).toBeUndefined();
    expect(pickerShortcut("2", 6, true)).toBeUndefined();
  });
});
