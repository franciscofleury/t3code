import type { IssueSurface, PullRequestSurface, RightPanelSurface } from "~/rightPanelStore";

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
