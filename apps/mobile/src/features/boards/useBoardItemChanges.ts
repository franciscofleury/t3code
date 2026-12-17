import { useAtomValue } from "@effect/atom-react";
import { type PendingChanges } from "@t3tools/client-runtime/project-board-logic";
import { boardInput } from "@t3tools/client-runtime/state/project-boards";
import type {
  EnvironmentId,
  ProjectBoard,
  ProjectBoardField,
  ProjectBoardItem,
  ProjectBoardValue,
} from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import { projectBoardEnvironment } from "../../state/project-boards";
import { useAtomCommand } from "../../state/use-atom-command";
import { issueCommandError } from "../issues/issuePresentation";

export interface BoardChangeFailure {
  readonly title: string;
  readonly detail: string;
}

const FAILURE_SHOWN_MS = 5_000;

const fieldKey = (itemId: string, fieldId: string) => `${itemId}\u0000${fieldId}`;

/**
 * Field changes made from the board's cards, shown before the board reads them back. A change
 * stays shown until the first board read after it lands, and is dropped at once when it fails.
 */
export function useBoardItemChanges(props: {
  readonly environmentId: EnvironmentId;
  readonly owner: string;
  readonly board: ProjectBoard;
}) {
  const m = useMessages();
  const updateItem = useAtomCommand(projectBoardEnvironment.updateItem, { reportFailure: false });
  const canChange = useAtomValue(
    projectBoardEnvironment.updateItem.permissionAtom(props.environmentId),
  );
  const [pending, setPending] = useState<PendingChanges>(new Map());
  const [inFlight, setInFlight] = useState<ReadonlySet<string>>(new Set());
  // The newest request per item and field; an older one settling must not undo a newer change.
  const latestRequest = useRef(new Map<string, number>());
  const requestCount = useRef(0);
  const [failure, setFailure] = useState<BoardChangeFailure | null>(null);
  const [readBoard, setReadBoard] = useState(props.board);
  if (readBoard !== props.board) {
    setReadBoard(props.board);
    setPending((current) => dropChanges(current, (key) => !inFlight.has(key)));
  }

  const change = async (
    item: ProjectBoardItem,
    field: ProjectBoardField,
    value: ProjectBoardValue | null,
    failureTitle: string,
  ) => {
    const key = fieldKey(item.id, field.id);
    const request = ++requestCount.current;
    latestRequest.current.set(key, request);
    setPending((current) =>
      new Map(current).set(item.id, { ...current.get(item.id), [field.id]: value }),
    );
    setInFlight((current) => new Set(current).add(key));
    const result = await updateItem({
      environmentId: props.environmentId,
      input: {
        ...boardInput({ owner: props.owner, number: props.board.number }),
        target: { itemId: item.id },
        changes: [{ field: field.id, value: wireValue(value) }],
      },
    });
    if (latestRequest.current.get(key) !== request) return;
    latestRequest.current.delete(key);
    setInFlight((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
    const error = issueCommandError(result, m);
    if (error !== null) {
      setPending((current) => dropChanges(current, (candidate) => candidate === key));
      const shown = { title: failureTitle, detail: error };
      setFailure(shown);
      setTimeout(
        () => setFailure((current) => (current === shown ? null : current)),
        FAILURE_SHOWN_MS,
      );
    }
  };

  return {
    canChange,
    pending,
    change: (...args: Parameters<typeof change>) => void change(...args),
    failure,
    dismissFailure: () => setFailure(null),
  };
}

function wireValue(value: ProjectBoardValue | null): string | number | null {
  if (value === null) return null;
  switch (value._tag) {
    case "single-select":
      return value.optionId;
    case "iteration":
      return value.iterationId;
    case "text":
      return value.text;
    case "number":
      return value.number;
    case "date":
      return value.date;
  }
}

function dropChanges(pending: PendingChanges, drop: (key: string) => boolean): PendingChanges {
  const next = new Map<string, Record<string, ProjectBoardValue | null>>();
  for (const [itemId, changes] of pending) {
    const kept = Object.fromEntries(
      Object.entries(changes).filter(([fieldId]) => !drop(fieldKey(itemId, fieldId))),
    );
    if (Object.keys(kept).length > 0) next.set(itemId, kept);
  }
  return next;
}
