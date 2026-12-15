import { boardInput, membershipInput } from "@t3tools/client-runtime/state/project-boards";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  currentIteration,
  type EnvironmentId,
  type ProjectBoardMembership,
  type ProjectBoardSummary,
} from "@t3tools/contracts";
import { CalendarClockIcon, CalendarPlusIcon, CheckIcon } from "lucide-react";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { projectBoardEnvironment } from "~/state/projectBoards";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { PullRequestMetaRow } from "../pullRequest/PullRequestSummaryTab";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { toastManager } from "../ui/toast";

interface IssueOnBoards {
  readonly environmentId: EnvironmentId;
  readonly host: string | undefined;
  /** `owner/name`. */
  readonly repository: string;
  readonly number: number;
}

const today = () => new Date().toISOString().slice(0, 10);

const boardKey = (board: Pick<ProjectBoardSummary, "owner" | "number">) =>
  `${board.owner.toLowerCase()}/${board.number}`;

/** The GitHub Projects this issue is on and the iteration it is in on each, with a picker. */
export function IssueIterationRow({
  issue,
  allowed,
  disabledReason,
}: {
  issue: IssueOnBoards;
  allowed: boolean;
  disabledReason: string;
}) {
  const gt = useGT();
  const memberships = useEnvironmentQuery(
    projectBoardEnvironment.memberships({
      environmentId: issue.environmentId,
      input: membershipInput(issue),
    }),
  );
  const items = memberships.data ?? [];
  return (
    <PullRequestMetaRow icon={<CalendarClockIcon className="size-3.5" />} label={gt`Iteration`}>
      <span className="flex min-w-0 flex-wrap items-center gap-1">
        {memberships.data === null ? (
          <span className="text-muted-foreground">
            {memberships.error === null ? (
              "…"
            ) : (
              <T context="project boards unreadable">Unavailable</T>
            )}
          </span>
        ) : items.length === 0 ? (
          <span className="text-muted-foreground">
            <T context="on no project">None</T>
          </span>
        ) : (
          items.map((membership) => (
            <MembershipBadge
              key={boardKey(membership.board)}
              issue={issue}
              membership={membership}
            />
          ))
        )}
        <IterationPicker
          issue={issue}
          memberships={items}
          allowed={allowed && memberships.data !== null}
          disabledReason={disabledReason}
        />
      </span>
    </PullRequestMetaRow>
  );
}

function useIterationField(issue: IssueOnBoards, board: ProjectBoardSummary | null) {
  const fields = useEnvironmentQuery(
    board === null
      ? null
      : projectBoardEnvironment.board({
          environmentId: issue.environmentId,
          input: boardInput({ host: issue.host, owner: board.owner, number: board.number }, true),
        }),
  );
  const field = fields.data?.fields.find((candidate) => candidate._tag === "iteration");
  return {
    field: field?._tag === "iteration" ? field : null,
    pending: fields.isPending && fields.data === null,
    error: fields.error,
  };
}

function MembershipBadge({
  issue,
  membership,
}: {
  issue: IssueOnBoards;
  membership: ProjectBoardMembership;
}) {
  const { field } = useIterationField(issue, membership.board);
  const value = field === null ? undefined : membership.values[field.id];
  const iteration =
    field === null || value?._tag !== "iteration"
      ? undefined
      : field.iterations.find((candidate) => candidate.id === value.iterationId);
  return (
    <Badge variant="outline">
      <span className="flex max-w-64 min-w-0 items-center gap-1">
        <span className="min-w-0 truncate text-muted-foreground">{membership.board.title}</span>
        <span aria-hidden>·</span>
        <span className="shrink-0">
          {iteration?.title ?? <T context="no iteration">No iteration</T>}
        </span>
      </span>
    </Badge>
  );
}

function IterationPicker({
  issue,
  memberships,
  allowed,
  disabledReason,
}: {
  issue: IssueOnBoards;
  memberships: ReadonlyArray<ProjectBoardMembership>;
  allowed: boolean;
  disabledReason: string;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const owner = issue.repository.split("/")[0] ?? "";
  const ownerBoards = useEnvironmentQuery(
    open
      ? projectBoardEnvironment.list({
          environmentId: issue.environmentId,
          input: { ...(issue.host === undefined ? {} : { host: issue.host }), owner },
        })
      : null,
  );
  const seen = new Set(memberships.map((membership) => boardKey(membership.board)));
  const boards = [
    ...memberships.map((membership) => membership.board),
    ...(ownerBoards.data ?? []).filter((board) => !board.closed && !seen.has(boardKey(board))),
  ];
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Set iteration`}
            title={allowed ? gt`Set iteration` : disabledReason}
            disabled={!allowed}
          />
        }
      >
        <CalendarPlusIcon aria-hidden className="size-3.5" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>
            <T>GitHub Projects</T>
          </MenuGroupLabel>
          {boards.length === 0 ? (
            <MenuItem disabled>
              {ownerBoards.isPending ? (
                <T>Loading projects…</T>
              ) : ownerBoards.error !== null ? (
                <T>Projects could not be read</T>
              ) : (
                <T>No open projects</T>
              )}
            </MenuItem>
          ) : (
            boards.map((board) => (
              <MenuSub key={boardKey(board)}>
                <MenuSubTrigger>
                  <span className="min-w-0 flex-1 truncate">{board.title}</span>
                </MenuSubTrigger>
                <MenuSubPopup>
                  <BoardIterationChoices
                    issue={issue}
                    board={board}
                    membership={memberships.find(
                      (membership) => boardKey(membership.board) === boardKey(board),
                    )}
                  />
                </MenuSubPopup>
              </MenuSub>
            ))
          )}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

function BoardIterationChoices({
  issue,
  board,
  membership,
}: {
  issue: IssueOnBoards;
  board: ProjectBoardSummary;
  membership: ProjectBoardMembership | undefined;
}) {
  const m = useMessages();
  const gt = useGT();
  const { field, pending, error } = useIterationField(issue, board);
  const updateItem = useAtomCommand(projectBoardEnvironment.updateItem, { reportFailure: false });
  if (field === null) {
    return (
      <MenuItem disabled>
        {pending ? (
          <T>Loading iterations…</T>
        ) : error !== null ? (
          <T>Iterations could not be read</T>
        ) : (
          <T>This project has no iteration field</T>
        )}
      </MenuItem>
    );
  }
  const value = membership?.values[field.id];
  const selected = value?._tag === "iteration" ? value.iterationId : null;
  const current = currentIteration(field.iterations, today());
  const choose = async (iterationId: string | null) => {
    const result = await updateItem({
      environmentId: issue.environmentId,
      input: {
        ...boardInput({ host: issue.host, owner: board.owner, number: board.number }),
        target: { repository: issue.repository, number: issue.number },
        changes: [{ field: field.id, value: iterationId }],
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: m(msg("The iteration could not be changed")),
        description: readableFailure(
          squashAtomCommandFailure(result),
          m(msg("GitHub refused it.")),
        ),
      });
    }
  };
  const open = field.iterations.filter((iteration) => !iteration.completed);
  return (
    <>
      {open.map((iteration) => (
        <MenuItem key={iteration.id} onClick={() => void choose(iteration.id)}>
          <CheckIcon
            aria-hidden
            className={selected === iteration.id ? "size-3.5" : "size-3.5 opacity-0"}
          />
          <span className="flex-1">{iteration.title}</span>
          <span className="text-xs text-muted-foreground">
            {iteration.id === current?.id ? gt`Current` : iteration.startDate}
          </span>
        </MenuItem>
      ))}
      {membership !== undefined && selected !== null ? (
        <>
          <MenuSeparator />
          <MenuItem onClick={() => void choose(null)}>
            <span className="size-3.5" />
            <T>Remove from iteration</T>
          </MenuItem>
        </>
      ) : null}
    </>
  );
}
