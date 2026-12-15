import { expect, it } from "vite-plus/test";

import type { IssueSurface, PullRequestSurface } from "~/rightPanelStore";

import {
  boardSearchSelectionFor,
  boardSelectionOf,
  githubOwnersOf,
  NO_BOARD_SELECTION,
  projectBoardsSearchFromUrl,
} from "./projectBoardsSearch.logic";

const project = (provider: string | null, owner: string | null) => ({
  repositoryIdentity: provider === null ? null : { provider, owner },
});

it("lists GitHub owners of projects, most used first", () => {
  expect(
    githubOwnersOf([
      project("github", "acme"),
      project("github", "beswarmdev"),
      project("github", "beswarmdev"),
      project("gitlab", "elsewhere"),
      project(null, null),
      project("github", null),
    ]),
  ).toEqual(["beswarmdev", "acme"]);
});

const issueSurface: IssueSurface = {
  id: "issue:env:web:github:github.com:acme%2Fweb:7",
  kind: "issue",
  environmentId: "env",
  projectId: "web",
  tracker: "github",
  host: "github.com",
  scope: "acme/web",
  key: "7",
};
const pullRequestSurface: PullRequestSurface = {
  id: "pull-request:env:web:acme/web:12",
  kind: "pull-request",
  environmentId: "env",
  projectId: "web",
  repository: "acme/web",
  number: 12,
};

it("names the active panel tab in the URL and reads it back", () => {
  for (const surface of [issueSurface, pullRequestSurface]) {
    const search = projectBoardsSearchFromUrl({
      owner: "acme",
      number: "3",
      ...boardSearchSelectionFor(surface),
    });
    expect(search).toMatchObject({ owner: "acme", number: 3 });
    expect(boardSelectionOf(search)).toEqual(boardSearchSelectionFor(surface));
  }
  expect(boardSearchSelectionFor(issueSurface)).toEqual({
    kind: "issue",
    repo: "acme/web",
    item: 7,
  });
  expect(boardSearchSelectionFor(pullRequestSurface)).toEqual({
    kind: "pull-request",
    repo: "acme/web",
    item: 12,
  });
});

it("clears the selection for no tab, or one a board URL cannot name", () => {
  expect(boardSearchSelectionFor(null)).toEqual(NO_BOARD_SELECTION);
  expect(boardSearchSelectionFor({ ...issueSurface, tracker: "linear", key: "ENG-7" })).toEqual(
    NO_BOARD_SELECTION,
  );
  expect(boardSearchSelectionFor({ ...pullRequestSurface, host: "gitlab.com" })).toEqual(
    NO_BOARD_SELECTION,
  );
});

it("drops a partial or malformed selection from the URL", () => {
  const valid = { kind: "issue", repo: "acme/web", item: "7" };
  expect(boardSelectionOf(projectBoardsSearchFromUrl(valid))).toEqual({
    kind: "issue",
    repo: "acme/web",
    item: 7,
  });
  for (const broken of [
    { ...valid, kind: "draft" },
    { ...valid, repo: "acme" },
    { ...valid, repo: "../acme/web" },
    { ...valid, item: "0" },
    { ...valid, item: "seven" },
    { kind: "issue", repo: "acme/web" },
  ]) {
    expect(projectBoardsSearchFromUrl(broken)).toMatchObject(NO_BOARD_SELECTION);
  }
});
