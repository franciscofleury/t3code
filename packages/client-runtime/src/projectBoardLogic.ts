import {
  currentIteration,
  type EnvironmentId,
  type ProjectBoard,
  type ProjectBoardField,
  type ProjectBoardItem,
  type ProjectBoardValue,
  type ProjectId,
  type RepositoryIdentity,
} from "@t3tools/contracts";

import { resolveChangeRequestLinkTarget } from "./changeRequestLinks.ts";
import { resolveIssueLinkTarget } from "./issueLinks.ts";

/** The board column for items with no status, and the iteration choice that shows every item. */
export const NO_STATUS = "no-status";
export const ALL_ITERATIONS = "all";

export type StatusField = Extract<ProjectBoardField, { _tag: "single-select" }>;
export type IterationField = Extract<ProjectBoardField, { _tag: "iteration" }>;
type Iteration = IterationField["iterations"][number];

export interface BoardColumn {
  readonly id: string;
  /** Null for the no-status column. */
  readonly title: string | null;
  readonly items: ReadonlyArray<ProjectBoardItem>;
}

/** The field named Status, else the board's first single select. */
export function statusFieldOf(board: Pick<ProjectBoard, "fields">): StatusField | null {
  const selects = board.fields.filter(
    (candidate): candidate is StatusField => candidate._tag === "single-select",
  );
  return selects.find((field) => field.name.toLowerCase() === "status") ?? selects[0] ?? null;
}

export function iterationFieldOf(board: Pick<ProjectBoard, "fields">): IterationField | null {
  const field = board.fields.find((candidate) => candidate._tag === "iteration");
  return field?._tag === "iteration" ? field : null;
}

/** The status option an item sits in, or the no-status column. */
export function boardItemStatus(status: StatusField, item: ProjectBoardItem): string {
  const value = item.values[status.id];
  return value?._tag === "single-select" ? value.optionId : NO_STATUS;
}

/**
 * One column per option of the status field, in the field's order, plus a leading no-status
 * column when any item has none. `moved` places cards by a pending move, by item id.
 */
export function boardColumns(
  status: StatusField | null,
  items: ReadonlyArray<ProjectBoardItem>,
  moved: ReadonlyMap<string, string>,
): ReadonlyArray<BoardColumn> {
  if (status === null) return [];
  const optionIds = new Set(status.options.map((option) => option.id));
  const byColumn = new Map<string, ProjectBoardItem[]>();
  for (const item of items) {
    const placed = moved.get(item.id) ?? boardItemStatus(status, item);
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

/** Field values sent to the board but not yet read back, by item id then field id; null clears. */
export type PendingChanges = ReadonlyMap<
  string,
  Readonly<Record<string, ProjectBoardValue | null>>
>;

/** The items as they will read once their pending changes land. */
export function withPendingChanges(
  items: ReadonlyArray<ProjectBoardItem>,
  pending: PendingChanges,
): ReadonlyArray<ProjectBoardItem> {
  if (pending.size === 0) return items;
  return items.map((item) => {
    const changes = pending.get(item.id);
    if (changes === undefined) return item;
    const values = { ...item.values };
    for (const [field, value] of Object.entries(changes)) {
      if (value === null) delete values[field];
      else values[field] = value;
    }
    return { ...item, values };
  });
}

/**
 * The iteration the board shows: the one asked for, else the current one on `today`
 * (`YYYY-MM-DD`), else null for all.
 */
export function shownIteration(
  field: IterationField | null,
  asked: string | undefined,
  today: string,
): Iteration | null {
  if (field === null || asked === ALL_ITERATIONS) return null;
  return (
    field.iterations.find((iteration) => iteration.id === asked) ??
    currentIteration(field.iterations, today) ??
    null
  );
}

/** The items in the shown iteration, or every item when no iteration is shown. */
export function itemsInIteration(
  items: ReadonlyArray<ProjectBoardItem>,
  field: IterationField | null,
  shown: Pick<Iteration, "id"> | null | undefined,
): ReadonlyArray<ProjectBoardItem> {
  if (field === null || shown == null) return items;
  return items.filter((item) => {
    const value = item.values[field.id];
    return value?._tag === "iteration" && value.iterationId === shown.id;
  });
}

/**
 * GitHub owners of the given projects' repositories, most frequent first, so a board can open on
 * the owner the user works with without asking.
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

interface BoardProject {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly repositoryIdentity?: RepositoryIdentity | null | undefined;
}

/** Where a board item opens; each client maps it to its own navigation. */
export type BoardItemTarget =
  | {
      readonly kind: "issue";
      readonly url: string;
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId;
      readonly tracker: string;
      readonly host?: string;
      readonly scope: string;
      readonly key: string;
    }
  | {
      readonly kind: "pull-request";
      readonly url: string;
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId;
      readonly host?: string;
      readonly repository: string;
      readonly number: number;
    }
  /** No project in the environment can read it, so it opens its page instead. */
  | { readonly kind: "external"; readonly url: string };

/** The item's GitHub page, or null for drafts and redacted items. */
export function boardItemUrl(item: ProjectBoardItem): string | null {
  if (item.url !== undefined) return item.url;
  if (item.repository === undefined || item.number === undefined) return null;
  const path = item.kind === "issue" ? "issues" : "pull";
  return `https://github.com/${item.repository}/${path}/${item.number}`;
}

/**
 * Where a card opens, by the rules a link in a thread follows: the project checked out from the
 * item's repository, else any project on its host lending its credentials read-only. Drafts and
 * redacted items have no page to open.
 */
export function boardItemTarget(
  item: ProjectBoardItem,
  environmentId: EnvironmentId,
  projects: ReadonlyArray<BoardProject>,
): BoardItemTarget | null {
  if (item.kind !== "issue" && item.kind !== "pull-request") return null;
  const url = boardItemUrl(item);
  if (url === null) return null;
  return targetFor(item.kind, url, environmentId, projects);
}

/** Where an issue or pull request named by repository and number opens, by the same rules. */
export function boardLinkTarget(
  link: {
    readonly kind: "issue" | "pull-request";
    readonly repository: string;
    readonly number: number;
  },
  environmentId: EnvironmentId,
  projects: ReadonlyArray<BoardProject>,
): BoardItemTarget {
  const path = link.kind === "issue" ? "issues" : "pull";
  const url = `https://github.com/${link.repository}/${path}/${link.number}`;
  return targetFor(link.kind, url, environmentId, projects);
}

function targetFor(
  kind: "issue" | "pull-request",
  url: string,
  environmentId: EnvironmentId,
  projects: ReadonlyArray<BoardProject>,
): BoardItemTarget {
  const candidates = projects.filter((project) => project.environmentId === environmentId);
  if (kind === "issue") {
    const target = resolveIssueLinkTarget({ url, projects: candidates });
    if (target === null) return { kind: "external", url };
    return {
      kind: "issue",
      url,
      environmentId,
      projectId: target.ref.projectId,
      tracker: target.ref.tracker,
      ...(target.ref.host === undefined ? {} : { host: target.ref.host }),
      scope: target.ref.scope,
      key: target.ref.key,
    };
  }
  const target = resolveChangeRequestLinkTarget({
    url,
    projects: candidates,
    configLoaded: () => true,
    environmentId,
    lendHostProject: true,
  });
  if (target === null) return { kind: "external", url };
  return {
    kind: "pull-request",
    url,
    environmentId,
    projectId: target.project.id,
    ...(target.host === undefined ? {} : { host: target.host }),
    repository: target.repository,
    number: target.number,
  };
}
