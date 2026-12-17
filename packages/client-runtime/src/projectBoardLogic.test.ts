import {
  EnvironmentId,
  ProjectId,
  SourceControlProviderKind,
  type ProjectBoard,
  type ProjectBoardItem,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ALL_ITERATIONS,
  boardColumns,
  boardItemStatus,
  boardItemTarget,
  boardLinkTarget,
  githubOwnersOf,
  itemsInIteration,
  iterationFieldOf,
  NO_STATUS,
  shownIteration,
  statusFieldOf,
  withPendingChanges,
} from "./projectBoardLogic.ts";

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

const status = {
  _tag: "single-select",
  id: "status",
  name: "Status",
  options: [
    { id: "todo", name: "Todo" },
    { id: "done", name: "Done" },
  ],
} as const;
const priority = {
  _tag: "single-select",
  id: "priority",
  name: "Priority",
  options: [{ id: "high", name: "High" }],
} as const;
const sprint = {
  _tag: "iteration",
  id: "sprint",
  name: "Sprint",
  iterations: [
    { id: "s1", title: "Sprint 1", startDate: "2026-12-01", durationDays: 14, completed: true },
    { id: "s2", title: "Sprint 2", startDate: "2026-12-15", durationDays: 14, completed: false },
  ],
} as const;

const inStatus = (number: number, optionId: string) => ({
  ...item("issue", "acme/web", number),
  values: { status: { _tag: "single-select" as const, optionId } },
});
const inSprint = (number: number, iterationId: string) => ({
  ...item("issue", "acme/web", number),
  values: { sprint: { _tag: "iteration" as const, iterationId } },
});

const board = (fields: ProjectBoard["fields"]) => ({ fields }) as Pick<ProjectBoard, "fields">;

describe("boardColumns", () => {
  it("makes one column per status option, in order, with no-status items first", () => {
    const columns = boardColumns(
      status,
      [inStatus(1, "done"), item("issue", "acme/web", 2), inStatus(3, "gone"), inStatus(4, "todo")],
      new Map(),
    );
    expect(
      columns.map((column) => [column.id, column.title, column.items.map((i) => i.number)]),
    ).toEqual([
      [NO_STATUS, null, [2, 3]],
      ["todo", "Todo", [4]],
      ["done", "Done", [1]],
    ]);
  });

  it("leaves out the no-status column when every item has a status", () => {
    expect(boardColumns(status, [inStatus(1, "todo")], new Map()).map((c) => c.id)).toEqual([
      "todo",
      "done",
    ]);
  });

  it("places a card by its pending move", () => {
    const columns = boardColumns(status, [inStatus(1, "todo")], new Map([["issue-1", "done"]]));
    expect(columns.find((column) => column.id === "done")?.items).toHaveLength(1);
    expect(boardItemStatus(status, inStatus(1, "todo"))).toBe("todo");
    expect(boardItemStatus(status, item("issue", "acme/web", 1))).toBe(NO_STATUS);
  });

  it("has no columns without a status field", () => {
    expect(boardColumns(null, [inStatus(1, "todo")], new Map())).toEqual([]);
  });
});

describe("board fields", () => {
  it("finds the field named Status, else the first single select", () => {
    expect(statusFieldOf(board([priority, status, sprint]))?.id).toBe("status");
    expect(statusFieldOf(board([sprint, priority]))?.id).toBe("priority");
    expect(statusFieldOf(board([sprint]))).toBeNull();
  });

  it("finds the iteration field", () => {
    expect(iterationFieldOf(board([status, sprint]))?.id).toBe("sprint");
    expect(iterationFieldOf(board([status]))).toBeNull();
  });
});

describe("iteration filter", () => {
  it("shows the asked iteration, else the current one, and all on request", () => {
    expect(shownIteration(sprint, "s1", "2026-12-17")?.id).toBe("s1");
    expect(shownIteration(sprint, undefined, "2026-12-17")?.id).toBe("s2");
    expect(shownIteration(sprint, "unknown", "2026-12-17")?.id).toBe("s2");
    expect(shownIteration(sprint, ALL_ITERATIONS, "2026-12-17")).toBeNull();
    expect(shownIteration(sprint, undefined, "2027-06-01")).toBeNull();
    expect(shownIteration(null, "s1", "2026-12-17")).toBeNull();
  });

  it("keeps the items of the shown iteration, or every item when all are shown", () => {
    const items = [inSprint(1, "s1"), inSprint(2, "s2"), item("issue", "acme/web", 3)];
    expect(itemsInIteration(items, sprint, sprint.iterations[1]).map((i) => i.number)).toEqual([2]);
    expect(itemsInIteration(items, sprint, null)).toEqual(items);
    expect(itemsInIteration(items, null, sprint.iterations[1])).toEqual(items);
  });
});

describe("withPendingChanges", () => {
  it("shows items with the changes still on their way to the board", () => {
    const items = [inSprint(1, "s1"), inStatus(2, "todo"), inSprint(3, "s2")];
    const pending = new Map([
      ["issue-1", { sprint: { _tag: "iteration" as const, iterationId: "s2" } }],
      ["issue-2", { status: { _tag: "single-select" as const, optionId: "done" } }],
      ["issue-3", { sprint: null }],
    ]);
    const shown = withPendingChanges(items, pending);
    expect(itemsInIteration(shown, sprint, sprint.iterations[1]).map((i) => i.number)).toEqual([1]);
    expect(
      boardColumns(status, shown, new Map()).map((column) => [
        column.id,
        column.items.map((i) => i.number),
      ]),
    ).toEqual([
      [NO_STATUS, [1, 3]],
      ["todo", []],
      ["done", [2]],
    ]);
    expect(withPendingChanges(items, new Map())).toBe(items);
  });
});

const owned = (provider: string | null, owner: string | null) => ({
  repositoryIdentity: provider === null ? null : { provider, owner },
});

it("lists GitHub owners of projects, most used first", () => {
  expect(
    githubOwnersOf([
      owned("github", "acme"),
      owned("github", "beswarmdev"),
      owned("github", "beswarmdev"),
      owned("gitlab", "elsewhere"),
      owned(null, null),
      owned("github", null),
    ]),
  ).toEqual(["beswarmdev", "acme"]);
});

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

describe("boardItemTarget", () => {
  it("opens an issue through the project checked out from its repository", () => {
    const target = boardItemTarget(item("issue", "acme/web", 7), environmentId, [
      githubProject("api", "acme", "api"),
      githubProject("web", "acme", "web"),
    ]);
    expect(target).toEqual({
      kind: "issue",
      url: "https://github.com/acme/web/issues/7",
      environmentId,
      projectId: "web",
      tracker: "github",
      host: "github.com",
      scope: "acme/web",
      key: "7",
    });
  });

  it("lends a GitHub project of the environment for another repository's items", () => {
    const projects = [
      githubProject("elsewhere", "acme", "api", EnvironmentId.make("other-env")),
      githubProject("api", "acme", "api"),
    ];
    expect(
      boardItemTarget(item("pull-request", "other/lib", 12), environmentId, projects),
    ).toMatchObject({
      kind: "pull-request",
      url: "https://github.com/other/lib/pull/12",
      environmentId,
      projectId: "api",
      repository: "other/lib",
      number: 12,
    });
    expect(boardItemTarget(item("issue", "other/lib", 3), environmentId, projects)).toMatchObject({
      kind: "issue",
      environmentId,
      projectId: "api",
      scope: "other/lib",
      key: "3",
    });
  });

  it("opens the item's page when no GitHub project can read it", () => {
    const issue = item("issue", "other/lib", 3);
    expect(boardItemTarget(issue, environmentId, [localProject])).toEqual({
      kind: "external",
      url: issue.url,
    });
  });

  it("does not open drafts or redacted items", () => {
    const projects = [githubProject("web", "acme", "web")];
    expect(boardItemTarget(item("draft", "acme/web", 1), environmentId, projects)).toBeNull();
    expect(boardItemTarget(item("redacted", "acme/web", 1), environmentId, projects)).toBeNull();
  });
});

describe("boardLinkTarget", () => {
  it("opens a linked item with the access its card would have", () => {
    const projects = [githubProject("web", "acme", "web")];
    expect(
      boardLinkTarget(
        { kind: "issue", repository: "acme/web", number: 7 },
        environmentId,
        projects,
      ),
    ).toMatchObject({
      kind: "issue",
      environmentId,
      projectId: "web",
      scope: "acme/web",
      key: "7",
    });
    expect(
      boardLinkTarget(
        { kind: "pull-request", repository: "other/lib", number: 12 },
        environmentId,
        projects,
      ),
    ).toMatchObject({
      kind: "pull-request",
      environmentId,
      projectId: "web",
      repository: "other/lib",
      number: 12,
    });
    expect(
      boardLinkTarget({ kind: "issue", repository: "acme/web", number: 7 }, environmentId, [
        localProject,
      ]),
    ).toEqual({ kind: "external", url: "https://github.com/acme/web/issues/7" });
  });
});
