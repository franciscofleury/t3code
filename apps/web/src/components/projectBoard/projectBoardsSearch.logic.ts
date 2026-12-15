import type { ProjectBoardField, ProjectBoardItem } from "@t3tools/contracts";

/** The board column for items with no status, and the iteration choice that shows every item. */
export const NO_STATUS = "no-status";
export const ALL_ITERATIONS = "all";

export interface ProjectBoardsSearch {
  readonly owner?: string | undefined;
  readonly number?: number | undefined;
  /** An iteration id, `all`, or absent for the current iteration. */
  readonly iteration?: string | undefined;
}

const text = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

export function projectBoardsSearchFromUrl(search: Record<string, unknown>): ProjectBoardsSearch {
  const number = Number(search["number"]);
  return {
    owner: text(search["owner"]),
    number: Number.isSafeInteger(number) && number > 0 ? number : undefined,
    iteration: text(search["iteration"]),
  };
}

export interface BoardColumn {
  readonly id: string;
  /** Null for the no-status column. */
  readonly title: string | null;
  readonly items: ReadonlyArray<ProjectBoardItem>;
}

/**
 * One column per option of the status field, in the field's order, plus a leading no-status
 * column when any item has none. `moved` places cards by a pending move, by item id.
 */
export function boardColumns(
  status: Extract<ProjectBoardField, { _tag: "single-select" }> | null,
  items: ReadonlyArray<ProjectBoardItem>,
  moved: ReadonlyMap<string, string>,
): ReadonlyArray<BoardColumn> {
  if (status === null) return [];
  const optionIds = new Set(status.options.map((option) => option.id));
  const byColumn = new Map<string, ProjectBoardItem[]>();
  for (const item of items) {
    const value = item.values[status.id];
    const placed =
      moved.get(item.id) ?? (value?._tag === "single-select" ? value.optionId : NO_STATUS);
    const column = optionIds.has(placed) ? placed : NO_STATUS;
    byColumn.set(column, [...(byColumn.get(column) ?? []), item]);
  }
  const columns = status.options.map((option) => ({
    id: option.id,
    title: option.name,
    items: byColumn.get(option.id) ?? [],
  }));
  const loose = byColumn.get(NO_STATUS) ?? [];
  return loose.length > 0 ? [{ id: NO_STATUS, title: null, items: loose }, ...columns] : columns;
}

/**
 * GitHub owners of the given projects' repositories, most frequent first, so the boards page can
 * open on the owner the user works with without asking.
 */
export function githubOwnersOf(
  projects: ReadonlyArray<{
    readonly repositoryIdentity?:
      | {
          readonly provider?: string | null | undefined;
          readonly owner?: string | null | undefined;
        }
      | null
      | undefined;
  }>,
): ReadonlyArray<string> {
  const counts = new Map<string, number>();
  for (const project of projects) {
    const identity = project.repositoryIdentity;
    if (identity?.provider !== "github" || !identity.owner) continue;
    counts.set(identity.owner, (counts.get(identity.owner) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([owner]) => owner);
}
