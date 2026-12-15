import { EnvironmentId, type ProjectBoard, type ProjectBoardItem } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { BoardColumns } from "./ProjectBoardsPage";

const issue = {
  id: "item-issue",
  kind: "issue",
  title: "Fix the login form",
  url: "https://github.com/acme/web/issues/7",
  repository: "acme/web",
  number: 7,
  state: "open",
  assignees: [],
  labels: [],
  values: { status: { _tag: "single-select", optionId: "todo" } },
} satisfies ProjectBoardItem;

const board: ProjectBoard = {
  owner: "acme",
  number: 1,
  title: "Roadmap",
  url: "https://github.com/orgs/acme/projects/1",
  closed: false,
  truncated: false,
  fields: [
    {
      _tag: "single-select",
      id: "status",
      name: "Status",
      options: [
        { id: "todo", name: "Todo" },
        { id: "done", name: "Done" },
      ],
    },
  ],
  items: [issue],
};

async function renderBoard() {
  const onOpenItem = vi.fn();
  const screen = await render(
    <AppAtomRegistryProvider>
      <BoardColumns
        environmentId={EnvironmentId.make("env")}
        owner="acme"
        board={board}
        iteration={undefined}
        shownSurface={null}
        onOpenItem={onOpenItem}
      />
    </AppAtomRegistryProvider>,
  );
  const card = screen.getByRole("button", { name: /Fix the login form/ });
  (card.element() as HTMLElement).focus();
  return { screen, card, onOpenItem };
}

it("opens a focused card with Enter without picking it up", async () => {
  const { screen, card, onOpenItem } = await renderBoard();
  await using _screen = screen;
  await userEvent.keyboard("{Enter}");
  expect(onOpenItem).toHaveBeenCalledWith(issue, expect.objectContaining({ key: "Enter" }));
  await expect.element(card).not.toHaveAttribute("aria-pressed");
});

it("picks up a focused card with Space, and Enter then drops it instead of opening it", async () => {
  const { screen, card, onOpenItem } = await renderBoard();
  await using _screen = screen;
  await userEvent.keyboard(" ");
  await expect.element(card).toHaveAttribute("aria-pressed", "true");
  await userEvent.keyboard("{Enter}");
  await expect.element(card).not.toHaveAttribute("aria-pressed");
  expect(onOpenItem).not.toHaveBeenCalled();
});
