import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import { boardInput } from "@t3tools/client-runtime/state/project-boards";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  currentIteration,
  type EnvironmentId,
  type ProjectBoard,
  type ProjectBoardField,
  type ProjectBoardItem,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  CalendarClockIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  FileTextIcon,
  KanbanSquareIcon,
} from "lucide-react";
import { msg, T, useGT, useMessages } from "gt-react";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { PullRequestsUnavailableState } from "~/components/pullRequest/PullRequestsUnavailableState";
import { readableFailure } from "~/components/pullRequest/pullRequestDetail.logic";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SidebarInset } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { useOpenLink } from "~/browser/useOpenLink";
import { issueStatePresentation } from "~/components/issue/issuePresentation";
import { PullRequestStateGlyph } from "~/components/pullRequest/pullRequestPresentation";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useEnvironments } from "~/state/environments";
import { environmentProjects } from "~/state/projects";
import { projectBoardEnvironment } from "~/state/projectBoards";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  ALL_ITERATIONS,
  boardColumns,
  githubOwnersOf,
  NO_STATUS,
  type ProjectBoardsSearch,
} from "./projectBoardsSearch.logic";

type SingleSelectField = Extract<ProjectBoardField, { _tag: "single-select" }>;
type IterationField = Extract<ProjectBoardField, { _tag: "iteration" }>;

const LastBoard = Schema.Struct({
  owner: Schema.String,
  number: Schema.optional(Schema.Number),
});
const StoredLastBoard = Schema.NullOr(LastBoard);
const NO_LAST_BOARD: typeof LastBoard.Type | null = null;

const today = () => new Date().toISOString().slice(0, 10);

export function ProjectBoardsPage() {
  const gt = useGT();
  const navigate = useNavigate({ from: "/boards" });
  const search = useSearch({ from: "/_chat/boards" });
  const { environments } = useEnvironments();
  const capable = environments.filter(
    (environment) => environment.serverConfig?.environment.capabilities.projectBoards === true,
  );
  const environmentId = capable[0]?.environmentId ?? null;
  const update = (patch: Partial<ProjectBoardsSearch>) =>
    void navigate({ search: (previous) => ({ ...previous, ...patch }), replace: true });
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const knownOwners = githubOwnersOf(
    projects.filter((project) => project.environmentId === environmentId),
  );
  const [lastBoard, setLastBoard] = useLocalStorage(
    "t3code.projectBoards.last",
    NO_LAST_BOARD,
    StoredLastBoard,
  );
  // The URL wins; otherwise reopen the last board, else the owner of the user's GitHub projects.
  const owner = search.owner ?? lastBoard?.owner ?? knownOwners[0];
  // Null until the user types, so the field follows the owner chosen above.
  const [typedOwner, setOwnerDraft] = useState<string | null>(null);
  const ownerDraft = typedOwner ?? owner ?? "";

  const boards = useEnvironmentQuery(
    environmentId !== null && owner !== undefined
      ? projectBoardEnvironment.list({ environmentId, input: { owner } })
      : null,
  );
  const openBoards = (boards.data ?? []).filter((board) => !board.closed);
  const rememberedNumber =
    search.owner === undefined && lastBoard?.owner === owner ? lastBoard?.number : undefined;
  const number =
    search.number ??
    (rememberedNumber !== undefined &&
    openBoards.some((candidate) => candidate.number === rememberedNumber)
      ? rememberedNumber
      : undefined) ??
    (openBoards.length === 1 ? openBoards[0]!.number : undefined);
  const boardQuery = useEnvironmentQuery(
    environmentId !== null && owner !== undefined && number !== undefined
      ? projectBoardEnvironment.board({
          environmentId,
          input: boardInput({ owner, number }),
        })
      : null,
  );
  const board = boardQuery.data;
  const selectedBoard = openBoards.find((candidate) => candidate.number === number);

  return (
    <SidebarInset
      {...workspaceAreaProps("boards", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Boards breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T context="page title, GitHub Projects boards">Boards</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="min-w-0 flex-1" />
          {board !== null ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Refresh board`}
              onClick={boardQuery.refresh}
              disabled={boardQuery.isPending}
            >
              <RefreshIcon refreshing={boardQuery.isPending} />
            </Button>
          ) : null}
        </WorkspacePageHeader>

        <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
          <form
            className="flex items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              const typed = ownerDraft.trim();
              if (typed) setLastBoard({ owner: typed });
              update({ owner: typed || undefined, number: undefined, iteration: undefined });
            }}
          >
            <Input
              aria-label={gt`Organization or user`}
              placeholder={gt`Organization or user`}
              value={ownerDraft}
              onChange={(event) => setOwnerDraft(event.currentTarget.value)}
              className="w-48"
            />
            <Button type="submit" variant="outline">
              <T context="load the projects an owner has">Open</T>
            </Button>
            {knownOwners.length > 0 ? (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={gt`Organizations from your projects`}
                    />
                  }
                >
                  <ChevronDownIcon aria-hidden className="size-4" />
                </MenuTrigger>
                <MenuPopup align="start">
                  <MenuGroup>
                    <MenuGroupLabel>
                      <T>From your projects</T>
                    </MenuGroupLabel>
                    {knownOwners.map((candidate) => (
                      <MenuItem
                        key={candidate}
                        onClick={() => {
                          setOwnerDraft(null);
                          setLastBoard({ owner: candidate });
                          update({ owner: candidate, number: undefined, iteration: undefined });
                        }}
                      >
                        {candidate}
                      </MenuItem>
                    ))}
                  </MenuGroup>
                </MenuPopup>
              </Menu>
            ) : null}
          </form>

          {openBoards.length > 0 ? (
            <Menu>
              <MenuTrigger render={<Button variant="outline" />}>
                <KanbanSquareIcon aria-hidden className="size-4" />
                <span className="max-w-56 truncate">
                  {selectedBoard?.title ?? gt`Choose a project`}
                </span>
              </MenuTrigger>
              <MenuPopup align="start">
                <MenuRadioGroup
                  value={number === undefined ? "" : String(number)}
                  onValueChange={(value) => {
                    if (owner !== undefined) setLastBoard({ owner, number: Number(value) });
                    update({ owner, number: Number(value), iteration: undefined });
                  }}
                >
                  {openBoards.map((candidate) => (
                    <MenuRadioItem key={candidate.number} value={String(candidate.number)}>
                      {candidate.title}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
          ) : null}

          {board !== null ? (
            <IterationSelect
              board={board}
              value={search.iteration}
              onChange={(iteration) => update({ iteration })}
            />
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {environmentId === null ? (
            <WorkspacePageContainer width="expanded">
              <PullRequestsUnavailableState
                title={gt`GitHub Projects are unavailable`}
                error={gt`No connected environment supports GitHub Projects. Update its T3 Code server.`}
              />
            </WorkspacePageContainer>
          ) : owner === undefined ? (
            <EmptyHint>
              <T>Enter the GitHub organization or user that owns your project.</T>
            </EmptyHint>
          ) : boards.error !== null && boards.data === null ? (
            <WorkspacePageContainer width="expanded">
              <PullRequestsUnavailableState
                title={gt`Could not read this owner's projects`}
                error={boards.error}
                onRetry={boards.refresh}
              />
            </WorkspacePageContainer>
          ) : number === undefined ? (
            <EmptyHint>
              {boards.isPending ? <T>Loading projects…</T> : <T>Choose a project.</T>}
            </EmptyHint>
          ) : board === null ? (
            boardQuery.error !== null && !boardQuery.isPending ? (
              <WorkspacePageContainer width="expanded">
                <PullRequestsUnavailableState
                  title={gt`Could not load this project`}
                  error={boardQuery.error}
                  onRetry={boardQuery.refresh}
                />
              </WorkspacePageContainer>
            ) : (
              <EmptyHint>
                <T>Loading board…</T>
              </EmptyHint>
            )
          ) : (
            <BoardColumns
              environmentId={environmentId}
              owner={owner}
              board={board}
              iteration={search.iteration}
            />
          )}
        </div>
      </div>
    </SidebarInset>
  );
}

function EmptyHint({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
      {children}
    </div>
  );
}

function iterationFieldOf(board: ProjectBoard): IterationField | null {
  const field = board.fields.find((candidate) => candidate._tag === "iteration");
  return field?._tag === "iteration" ? field : null;
}

function statusFieldOf(board: ProjectBoard): SingleSelectField | null {
  const selects = board.fields.filter(
    (candidate): candidate is SingleSelectField => candidate._tag === "single-select",
  );
  return selects.find((field) => field.name.toLowerCase() === "status") ?? selects[0] ?? null;
}

/** The iteration the board shows: the one asked for, else the current one, else all. */
function shownIteration(field: IterationField | null, asked: string | undefined) {
  if (field === null || asked === ALL_ITERATIONS) return null;
  return (
    field.iterations.find((iteration) => iteration.id === asked) ??
    currentIteration(field.iterations, today()) ??
    null
  );
}

function IterationSelect({
  board,
  value,
  onChange,
}: {
  board: ProjectBoard;
  value: string | undefined;
  onChange: (iteration: string) => void;
}) {
  const gt = useGT();
  const field = iterationFieldOf(board);
  if (field === null) return null;
  const shown = shownIteration(field, value);
  const current = currentIteration(field.iterations, today());
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline" />}>
        <CalendarClockIcon aria-hidden className="size-4" />
        <span className="max-w-48 truncate">{shown?.title ?? gt`All iterations`}</span>
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup value={shown?.id ?? ALL_ITERATIONS} onValueChange={onChange}>
          <MenuRadioItem value={ALL_ITERATIONS}>
            <T>All iterations</T>
          </MenuRadioItem>
          {[...field.iterations].reverse().map((iteration) => (
            <MenuRadioItem key={iteration.id} value={iteration.id}>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span
                  className={cn("flex-1 truncate", iteration.completed && "text-muted-foreground")}
                >
                  {iteration.title}
                </span>
                <span className="text-xs text-muted-foreground">
                  {iteration.id === current?.id ? gt`Current` : iteration.startDate}
                </span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function BoardColumns({
  environmentId,
  owner,
  board,
  iteration,
}: {
  environmentId: EnvironmentId;
  owner: string;
  board: ProjectBoard;
  iteration: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const updateItem = useAtomCommand(projectBoardEnvironment.updateItem, { reportFailure: false });
  // Moves shown before the refreshed board arrives; dropped when the move fails.
  const [moved, setMoved] = useState<ReadonlyMap<string, string>>(new Map());
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );
  const status = statusFieldOf(board);
  const iterationField = iterationFieldOf(board);
  const shown = shownIteration(iterationField, iteration);
  const items = board.items.filter((item) => {
    if (iterationField === null || shown === null) return true;
    const value = item.values[iterationField.id];
    return value?._tag === "iteration" && value.iterationId === shown.id;
  });
  const columns = boardColumns(status, items, moved);
  const ref = { owner, number: board.number };

  const change = async (
    item: ProjectBoardItem,
    field: ProjectBoardField,
    value: string | null,
    failureTitle: string,
  ) => {
    const result = await updateItem({
      environmentId,
      input: {
        ...boardInput(ref),
        target: { itemId: item.id },
        changes: [{ field: field.id, value }],
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: failureTitle,
        description: readableFailure(
          squashAtomCommandFailure(result),
          m(msg("GitHub refused it.")),
        ),
      });
    }
    return result._tag !== "Failure";
  };

  const onDragEnd = (event: DragEndEvent) => {
    if (status === null || event.over === null) return;
    const item = items.find((candidate) => candidate.id === event.active.id);
    const columnId = String(event.over.id);
    if (item === undefined) return;
    const from = moved.get(item.id) ?? columnOf(status, item);
    if (from === columnId) return;
    setMoved((previous) => new Map(previous).set(item.id, columnId));
    void change(
      item,
      status,
      columnId === NO_STATUS ? null : columnId,
      m(msg("The card could not be moved")),
    ).then(() =>
      setMoved((previous) => {
        const next = new Map(previous);
        next.delete(item.id);
        return next;
      }),
    );
  };

  if (status === null) {
    return (
      <EmptyHint>
        <T>This project has no single-select field to use as board columns.</T>
      </EmptyHint>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={columnUnderPointer}
      onDragEnd={onDragEnd}
      accessibility={{
        screenReaderInstructions: {
          draggable: gt`To pick up a card, press Space or Enter. Use the arrow keys to move it to another column, Space or Enter to drop it, and Escape to cancel.`,
        },
      }}
    >
      <div className="flex h-full min-h-0 gap-3 px-4 pb-4">
        {columns.map((column) => (
          <BoardColumn
            key={column.id}
            id={column.id}
            title={column.title}
            count={column.items.length}
          >
            {column.items.map((item) => (
              <BoardCard
                key={item.id}
                item={item}
                iterationField={iterationField}
                onIteration={(iterationId) =>
                  iterationField === null
                    ? undefined
                    : void change(
                        item,
                        iterationField,
                        iterationId,
                        m(msg("The iteration could not be changed")),
                      )
                }
              />
            ))}
          </BoardColumn>
        ))}
      </div>
      {board.truncated ? (
        <p className="px-4 pb-3 text-xs text-muted-foreground">
          <T>This project has more items than the board shows.</T>
        </p>
      ) : null}
    </DndContext>
  );
}

// The column under the pointer wins; keyboard drags have no pointer, so they
// fall back to the column the card overlaps most.
const columnUnderPointer: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length > 0 ? hits : rectIntersection(args);
};

function columnOf(status: SingleSelectField, item: ProjectBoardItem): string {
  const value = item.values[status.id];
  return value?._tag === "single-select" ? value.optionId : NO_STATUS;
}

function BoardColumn({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title: string | null;
  count: number;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section
      ref={setNodeRef}
      className={cn(
        "flex w-72 shrink-0 flex-col rounded-lg border bg-muted/40",
        isOver && "border-primary/60 bg-accent/40",
      )}
    >
      <header className="flex items-center gap-2 px-3 py-2 text-sm font-medium">
        <span className="truncate">{title ?? <T context="board column">No status</T>}</span>
        <span className="text-xs text-muted-foreground">{count}</span>
      </header>
      <div className="flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {children}
      </div>
    </section>
  );
}

function ItemGlyph({ item }: { item: ProjectBoardItem }) {
  if (item.kind === "pull-request" && item.state !== undefined) {
    return <PullRequestStateGlyph state={item.state} isDraft={false} className="mt-0.5 size-3.5" />;
  }
  if (item.kind === "issue") {
    const presentation = issueStatePresentation({
      category: item.state === "open" ? "open" : "closed",
      name: item.state ?? "open",
    });
    return (
      <presentation.Icon
        aria-hidden
        className={cn("mt-0.5 size-3.5 shrink-0", presentation.toneClassName)}
      />
    );
  }
  return <FileTextIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />;
}

function BoardCard({
  item,
  iterationField,
  onIteration,
}: {
  item: ProjectBoardItem;
  iterationField: IterationField | null;
  onIteration: (iterationId: string | null) => void;
}) {
  const gt = useGT();
  const openLink = useOpenLink(null);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: item.id,
  });
  const iterationValue = iterationField === null ? undefined : item.values[iterationField.id];
  const iterationId = iterationValue?._tag === "iteration" ? iterationValue.iterationId : null;
  return (
    <article
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={
        transform === null
          ? undefined
          : { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
      }
      className={cn(
        "flex cursor-grab flex-col gap-1.5 rounded-md border bg-background p-2 text-sm shadow-xs",
        isDragging && "z-10 cursor-grabbing shadow-md",
      )}
    >
      <div className="flex items-start gap-1.5">
        <ItemGlyph item={item} />
        <span className="min-w-0 flex-1 break-words">{item.title || gt`Untitled`}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        {item.repository !== undefined && item.number !== undefined ? (
          <span className="truncate">
            {item.repository.split("/")[1]}#{item.number}
          </span>
        ) : null}
        {item.labels.slice(0, 3).map((label) => (
          <Badge key={label.name} variant="outline">
            <span className="max-w-24 truncate">{label.name}</span>
          </Badge>
        ))}
        <span className="flex-1" />
        {item.assignees
          .slice(0, 3)
          .map((person) =>
            person.avatarUrl === undefined ? null : (
              <img
                key={person.login}
                src={person.avatarUrl}
                alt={person.login}
                className="size-4 rounded-full"
              />
            ),
          )}
        {iterationField !== null ? (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Move to another iteration`}
                  onPointerDown={(event) => event.stopPropagation()}
                />
              }
            >
              <CalendarClockIcon aria-hidden className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuGroup>
                <MenuGroupLabel>{iterationField.name}</MenuGroupLabel>
                {iterationField.iterations
                  .filter((iteration) => !iteration.completed)
                  .map((iteration) => (
                    <MenuItem
                      key={iteration.id}
                      disabled={iteration.id === iterationId}
                      onClick={() => onIteration(iteration.id)}
                    >
                      {iteration.title}
                    </MenuItem>
                  ))}
              </MenuGroup>
              {iterationId !== null ? (
                <>
                  <MenuSeparator />
                  <MenuItem onClick={() => onIteration(null)}>
                    <T>Remove from iteration</T>
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>
        ) : null}
        {item.url !== undefined ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Open on GitHub`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => void openLink(item.url!, { event }).catch(console.error)}
          >
            <ExternalLinkIcon aria-hidden className="size-3.5" />
          </Button>
        ) : null}
      </div>
    </article>
  );
}
