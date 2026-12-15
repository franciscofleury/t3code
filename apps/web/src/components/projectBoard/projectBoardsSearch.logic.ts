import type { ProjectBoardField, ProjectBoardItem } from "@t3tools/contracts";

import type { IssueSurface, PullRequestSurface, RightPanelSurface } from "~/rightPanelStore";

/** The board column for items with no status, and the iteration choice that shows every item. */
export const NO_STATUS = "no-status";
export const ALL_ITERATIONS = "all";

export interface ProjectBoardsSearch {
  readonly owner?: string | undefined;
  readonly number?: number | undefined;
  /** An iteration id, `all`, or absent for the current iteration. */
  readonly iteration?: string | undefined;
  /** The open panel tab, by what any user can open: no environment or project ids. */
  readonly kind?: BoardSelectionKind | undefined;
  /** `owner/name`. */
  readonly repo?: string | undefined;
  readonly item?: number | undefined;
}

export type BoardSelectionKind = "issue" | "pull-request";

export interface BoardSelection {
  readonly kind: BoardSelectionKind;
  readonly repo: string;
  readonly item: number;
}

/** The search patch that leaves no panel tab named. */
export const NO_BOARD_SELECTION = { kind: undefined, repo: undefined, item: undefined } as const;

const REPOSITORY = /^[\w.-]+\/[\w.-]+$/u;

const text = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

const positiveInteger = (value: unknown) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
};

/** A selection names all of kind, repository and number, or nothing. */
function boardSelectionFromUrl(search: Record<string, unknown>): BoardSelection | null {
  const kind = search["kind"];
  const repo = text(search["repo"]);
  const item = positiveInteger(search["item"]);
  if (kind !== "issue" && kind !== "pull-request") return null;
  if (repo === undefined || !REPOSITORY.test(repo) || item === undefined) return null;
  return { kind, repo, item };
}

export function projectBoardsSearchFromUrl(search: Record<string, unknown>): ProjectBoardsSearch {
  return {
    owner: text(search["owner"]),
    number: positiveInteger(search["number"]),
    iteration: text(search["iteration"]),
    ...(boardSelectionFromUrl(search) ?? NO_BOARD_SELECTION),
  };
}

export function boardSelectionOf(search: ProjectBoardsSearch): BoardSelection | null {
  if (search.kind === undefined || search.repo === undefined || search.item === undefined) {
    return null;
  }
  return { kind: search.kind, repo: search.repo, item: search.item };
}

const isGitHubHost = (host: string | undefined) =>
  host === undefined || host.toLowerCase() === "github.com";

/**
 * The search naming a panel tab, or clearing the selection for a tab a board URL cannot name
 * (another tracker, another host).
 */
export function boardSearchSelectionFor(
  surface:
    | RightPanelSurface
    | Pick<IssueSurface, "kind" | "tracker" | "host" | "scope" | "key">
    | Pick<PullRequestSurface, "kind" | "host" | "repository" | "number">
    | null,
): BoardSelection | typeof NO_BOARD_SELECTION {
  if (surface?.kind === "issue") {
    const item = positiveInteger(surface.key);
    return surface.tracker === "github" &&
      isGitHubHost(surface.host) &&
      REPOSITORY.test(surface.scope) &&
      /^\d+$/u.test(surface.key) &&
      item !== undefined
      ? { kind: "issue", repo: surface.scope, item }
      : NO_BOARD_SELECTION;
  }
  if (surface?.kind === "pull-request") {
    return isGitHubHost(surface.host) && REPOSITORY.test(surface.repository)
      ? { kind: "pull-request", repo: surface.repository, item: surface.number }
      : NO_BOARD_SELECTION;
  }
  return NO_BOARD_SELECTION;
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
