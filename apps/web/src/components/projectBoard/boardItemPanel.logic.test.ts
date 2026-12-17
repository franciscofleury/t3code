import { EnvironmentId, type ProjectBoardItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { IssueSurface } from "~/rightPanelStore";

import { boardItemIssueGhost, boardItemShownBy } from "./boardItemPanel.logic";

const environmentId = EnvironmentId.make("env");

const item = (kind: ProjectBoardItem["kind"], repository: string, number: number) =>
  ({
    id: `${kind}-${number}`,
    kind,
    title: "Fix the thing",
    url: `https://github.com/${repository}/${kind === "issue" ? "issues" : "pull"}/${number}`,
    repository,
    number,
    state: "open",
    assignees: [{ login: "alice", avatarUrl: "https://avatars.example/alice" }],
    labels: [{ name: "bug", color: "d73a4a" }],
    values: {},
  }) satisfies ProjectBoardItem;

describe("board item panel surface", () => {
  const surface: IssueSurface = {
    id: "issue:env:web:github:github.com:acme%2Fweb:7",
    kind: "issue",
    environmentId,
    projectId: "web",
    tracker: "github",
    host: "github.com",
    scope: "acme/web",
    key: "7",
    url: "https://github.com/Acme/Web/issues/7",
  };

  it("matches the card a tab shows, and no other", () => {
    expect(boardItemShownBy(item("issue", "Acme/Web", 7), environmentId, surface)).toBe(true);
    expect(boardItemShownBy(item("pull-request", "acme/web", 7), environmentId, surface)).toBe(
      false,
    );
    expect(boardItemShownBy(item("issue", "acme/web", 8), environmentId, surface)).toBe(false);
  });

  it("seeds the issue ghost from what the card shows", () => {
    expect(boardItemIssueGhost(item("issue", "Acme/Web", 7), surface)).toMatchObject({
      tracker: "github",
      displayKey: "#7",
      scope: "Acme/Web",
      title: "Fix the thing",
      state: { category: "open" },
      createdAt: null,
      labels: [{ name: "bug", color: "d73a4a" }],
      assignees: [{ login: "alice", name: null, avatarUrl: "https://avatars.example/alice" }],
    });
  });
});
