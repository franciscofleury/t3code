import {
  EnvironmentId,
  ProjectId,
  SourceControlProviderKind,
  type ProjectBoardItem,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { IssueSurface } from "~/rightPanelStore";

import {
  boardItemIssueGhost,
  boardItemPanelTarget,
  boardItemShownBy,
  boardSelectionPanelTarget,
} from "./boardItemPanel.logic";

const environmentId = EnvironmentId.make("env");

const githubProject = (id: string, owner: string, name: string, environment = environmentId) => ({
  id: ProjectId.make(id),
  environmentId: environment,
  repositoryIdentity: {
    canonicalKey: `github.com/${owner}/${name}`,
    locator: {
      source: "git-remote" as const,
      remoteName: "origin",
      remoteUrl: `https://github.com/${owner}/${name}.git`,
    },
    provider: SourceControlProviderKind.make("github"),
    displayName: `${owner}/${name}`,
    owner,
    name,
  },
});
const localProject = { id: ProjectId.make("local"), environmentId, repositoryIdentity: null };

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

describe("boardItemPanelTarget", () => {
  it("opens an issue through the project checked out from its repository", () => {
    const target = boardItemPanelTarget(item("issue", "acme/web", 7), environmentId, [
      githubProject("api", "acme", "api"),
      githubProject("web", "acme", "web"),
    ]);
    expect(target).toMatchObject({
      kind: "issue",
      issue: { environmentId, projectId: "web", scope: "acme/web", key: "7" },
    });
  });

  it("lends a GitHub project of the environment for another repository's items", () => {
    const projects = [
      githubProject("elsewhere", "acme", "api", EnvironmentId.make("other-env")),
      githubProject("api", "acme", "api"),
    ];
    expect(
      boardItemPanelTarget(item("pull-request", "other/lib", 12), environmentId, projects),
    ).toMatchObject({
      kind: "pull-request",
      pullRequest: { environmentId, projectId: "api", repository: "other/lib", number: 12 },
    });
    expect(
      boardItemPanelTarget(item("issue", "other/lib", 3), environmentId, projects),
    ).toMatchObject({
      kind: "issue",
      issue: { environmentId, projectId: "api", scope: "other/lib", key: "3" },
    });
  });

  it("opens the item's page when no GitHub project can read it", () => {
    const issue = item("issue", "other/lib", 3);
    expect(boardItemPanelTarget(issue, environmentId, [localProject])).toEqual({
      kind: "external",
      url: issue.url,
    });
  });

  it("does not open drafts or redacted items", () => {
    const projects = [githubProject("web", "acme", "web")];
    expect(boardItemPanelTarget(item("draft", "acme/web", 1), environmentId, projects)).toBeNull();
    expect(
      boardItemPanelTarget(item("redacted", "acme/web", 1), environmentId, projects),
    ).toBeNull();
  });
});

describe("boardSelectionPanelTarget", () => {
  it("opens a board link's item with the access its card would have", () => {
    const projects = [githubProject("web", "acme", "web")];
    expect(
      boardSelectionPanelTarget(
        { kind: "issue", repo: "acme/web", item: 7 },
        environmentId,
        projects,
      ),
    ).toMatchObject({
      kind: "issue",
      issue: { environmentId, projectId: "web", scope: "acme/web", key: "7" },
    });
    expect(
      boardSelectionPanelTarget(
        { kind: "pull-request", repo: "other/lib", item: 12 },
        environmentId,
        projects,
      ),
    ).toMatchObject({
      kind: "pull-request",
      pullRequest: { environmentId, projectId: "web", repository: "other/lib", number: 12 },
    });
    expect(
      boardSelectionPanelTarget({ kind: "issue", repo: "acme/web", item: 7 }, environmentId, [
        localProject,
      ]),
    ).toEqual({ kind: "external", url: "https://github.com/acme/web/issues/7" });
  });
});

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
