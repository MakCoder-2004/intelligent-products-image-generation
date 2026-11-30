type Key = { key: string; code: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean };

export function reviewShortcut(event: Key, typing: boolean) {
  if (typing || event.altKey || event.ctrlKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  const letter = /^[a-z]$/.test(key) ? key : event.code.slice(3).toLowerCase();
  if (event.key.startsWith("Arrow")) return event.key;
  switch (letter) {
    case "a": return "approve";
    case "r": return "reject";
    case "g": return "regenerate";
    case "e": return "edit";
    case "x": return "toggleSelection";
  }
}

export function moveReviewFocus(
  key: string,
  current: number,
  length: number,
  columns: number,
  rtl: boolean,
) {
  const column = current % columns;
  const next = rtl ? "ArrowLeft" : "ArrowRight";
  const previous = rtl ? "ArrowRight" : "ArrowLeft";
  if (key === next && column < columns - 1 && current + 1 < length) return current + 1;
  if (key === previous && column > 0) return current - 1;
  if (key === "ArrowDown" && current + columns < length) return current + columns;
  if (key === "ArrowUp" && current >= columns) return current - columns;
  return current;
}

export function nextPending<T extends { id: string; state: string }>(items: T[], index: number) {
  return [...items.slice(index + 1), ...items.slice(0, index)]
    .find(({ state }) => state === "pending")?.id;
}

export function pickerShortcut(key: string, optionCount: number, typing: boolean) {
  if (typing || !/^[1-9]$/.test(key)) return;
  const index = Number(key) - 1;
  if (index < optionCount) return index;
}
