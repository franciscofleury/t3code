import { resolveChangeRequestLinkTarget } from "@t3tools/client-runtime/change-request-links";
import { resolveIssueLinkTarget } from "@t3tools/client-runtime/issue-links";
import {
  IssueTrackerKind,
  type EnvironmentId,
  type ProjectBoardItem,
  type ProjectId,
  type RepositoryIdentity,
} from "@t3tools/contracts";

import type { IssueGhostSeed } from "~/components/issue/IssueDetailGhost";
import type { IssueSurfaceTarget, RightPanelSurface } from "~/rightPanelStore";

import type { BoardSelection } from "./projectBoardsSearch.logic";

interface BoardProject {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly repositoryIdentity?: RepositoryIdentity | null | undefined;
}

export type BoardItemPanelTarget =
  | {
      readonly kind: "issue";
      readonly url: string;
      readonly issue: IssueSurfaceTarget & { environmentId: string };
    }
  | {
      readonly kind: "pull-request";
      readonly url: string;
      readonly pullRequest: {
        readonly environmentId: string;
        readonly projectId: string;
        readonly host?: string;
        readonly repository: string;
        readonly number: number;
        readonly url: string;
      };
    }
  /** No project in the environment can read it, so the card opens its page instead. */
  | { readonly kind: "external"; readonly url: string };

function boardItemUrl(item: ProjectBoardItem): string | null {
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
export function boardItemPanelTarget(
  item: ProjectBoardItem,
  environmentId: EnvironmentId,
  projects: ReadonlyArray<BoardProject>,
): BoardItemPanelTarget | null {
  if (item.kind !== "issue" && item.kind !== "pull-request") return null;
  const url = boardItemUrl(item);
  if (url === null) return null;
  return panelTargetFor(item.kind, url, environmentId, projects);
}

/** Where a board URL's selection opens, by the same rules as its card. */
export function boardSelectionPanelTarget(
  selection: BoardSelection,
  environmentId: EnvironmentId,
  projects: ReadonlyArray<BoardProject>,
): BoardItemPanelTarget {
  const path = selection.kind === "issue" ? "issues" : "pull";
  const url = `https://github.com/${selection.repo}/${path}/${selection.item}`;
  return panelTargetFor(selection.kind, url, environmentId, projects);
}

function panelTargetFor(
  kind: "issue" | "pull-request",
  url: string,
  environmentId: EnvironmentId,
  projects: ReadonlyArray<BoardProject>,
): BoardItemPanelTarget {
  const candidates = projects.filter((project) => project.environmentId === environmentId);
  if (kind === "issue") {
    const target = resolveIssueLinkTarget({ url, projects: candidates });
    if (target === null) return { kind: "external", url };
    return {
      kind: "issue",
      url,
      issue: {
        environmentId,
        projectId: target.ref.projectId,
        tracker: target.ref.tracker,
        ...(target.ref.host === undefined ? {} : { host: target.ref.host }),
        scope: target.ref.scope,
        key: target.ref.key,
        url,
      },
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
    pullRequest: {
      environmentId,
      projectId: target.project.id,
      ...(target.host === undefined ? {} : { host: target.host }),
      repository: target.repository,
      number: target.number,
      url,
    },
  };
}

/** Whether a panel tab shows this card's issue or pull request. */
export function boardItemShownBy(
  item: ProjectBoardItem,
  environmentId: EnvironmentId,
  surface: RightPanelSurface | null,
): boolean {
  if (item.repository === undefined || item.number === undefined) return false;
  const repository = item.repository.toLowerCase();
  if (surface?.kind === "issue") {
    return (
      item.kind === "issue" &&
      surface.environmentId === environmentId &&
      surface.scope.toLowerCase() === repository &&
      surface.key === String(item.number)
    );
  }
  if (surface?.kind === "pull-request") {
    return (
      item.kind === "pull-request" &&
      surface.environmentId === environmentId &&
      surface.repository.toLowerCase() === repository &&
      surface.number === item.number
    );
  }
  return false;
}

/** The issue panel's loading state from what the card already shows. */
export function boardItemIssueGhost(
  item: ProjectBoardItem,
  surface: Extract<RightPanelSurface, { kind: "issue" }>,
): IssueGhostSeed | null {
  if (item.kind !== "issue" || item.number === undefined) return null;
  const closed = item.state === "closed";
  return {
    tracker: IssueTrackerKind.make(surface.tracker),
    displayKey: `#${item.number}`,
    scope: item.repository ?? surface.scope,
    url: surface.url ?? boardItemUrl(item) ?? "",
    title: item.title,
    author: null,
    state: { category: closed ? "closed" : "open", name: closed ? "Closed" : "Open" },
    createdAt: null,
    closedAt: null,
    labels: item.labels,
    assignees: item.assignees.map((person) => ({
      login: person.login,
      name: null,
      avatarUrl: person.avatarUrl ?? null,
    })),
  };
}
