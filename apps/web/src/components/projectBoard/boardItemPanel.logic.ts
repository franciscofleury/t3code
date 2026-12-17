import { boardItemUrl } from "@t3tools/client-runtime/project-board-logic";
import { IssueTrackerKind, type EnvironmentId, type ProjectBoardItem } from "@t3tools/contracts";

import type { IssueGhostSeed } from "~/components/issue/IssueDetailGhost";
import type { RightPanelSurface } from "~/rightPanelStore";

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
