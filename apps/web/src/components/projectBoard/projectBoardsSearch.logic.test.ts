import { expect, it } from "vite-plus/test";

import { githubOwnersOf } from "./projectBoardsSearch.logic";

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
