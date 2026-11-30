import { useCallback, useState } from "react";

type ReviewTarget = { id: string; attemptId: string };

export function useReviewSelection(items: ReviewTarget[]) {
  const [selection, setSelection] = useState<ReadonlyMap<string, string>>(() => new Map());
  const isSelected = ({ id, attemptId }: ReviewTarget) => selection.get(id) === attemptId;
  const selectedIds = items.filter(isSelected).map(({ id }) => id);

  const toggle = useCallback(({ id, attemptId }: ReviewTarget) => {
    setSelection((previous) => {
      const next = new Map(previous);
      if (next.get(id) === attemptId) next.delete(id);
      else next.set(id, attemptId);
      return next;
    });
  }, []);

  return { isSelected, selectedIds, toggle };
}
