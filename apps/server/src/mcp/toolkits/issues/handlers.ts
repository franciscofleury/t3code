import {
  currentIteration,
  IssueOperationError,
  nextIteration,
  threadIssueKeysEqual,
  type ProjectBoard,
  type ProjectBoardItem,
  type IssueDetail,
  type IssueRef,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as IssueService from "../../../issue/IssueService.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadIssueService from "../../../orchestration-v2/ThreadIssueService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import {
  IssueLinkFailedError,
  IssueProjectNotFoundError,
  IssueProjectRequiredError,
  IssuesToolkit,
  IssueTargetIncompleteError,
  type IssueTargetInput,
  IssueThreadNotFoundError,
  IssueThreadRequiredError,
  type ListThreadIssuesResult,
  type ReadProjectBoardResult,
} from "./tools.ts";

const GITHUB_ITEM_URL = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)(?:[/?#].*)?$/;

const projectItemTarget = (input: {
  readonly itemId?: string | undefined;
  readonly url?: string | undefined;
}) => {
  if (input.itemId !== undefined) return Effect.succeed({ itemId: input.itemId });
  const match = input.url === undefined ? null : GITHUB_ITEM_URL.exec(input.url);
  return match === null
    ? Effect.fail(
        new IssueOperationError({
          operation: "updateBoardItem",
          detail: "Name the item by itemId, or by a GitHub issue or pull request URL.",
        }),
      )
    : Effect.succeed({ repository: match[1]!, number: Number(match[2]) });
};

/** The board as an agent reads it: values by field name, filtered to what was asked for. */
export const projectBoardView = (
  board: ProjectBoard,
  filter: {
    /** `YYYY-MM-DD`, for `@current` and `@next`. */
    readonly today: string;
    readonly iteration?: string;
    readonly where?: { readonly [field: string]: string };
  },
): Effect.Effect<ReadProjectBoardResult, IssueOperationError> => {
  const today = filter.today;
  const named = (item: ProjectBoardItem) => {
    const fields: Record<string, string | number> = {};
    for (const field of board.fields) {
      const value = item.values[field.id];
      if (value === undefined) continue;
      switch (value._tag) {
        case "single-select": {
          const option =
            field._tag === "single-select"
              ? field.options.find((candidate) => candidate.id === value.optionId)
              : undefined;
          if (option !== undefined) fields[field.name] = option.name;
          break;
        }
        case "iteration": {
          const iteration =
            field._tag === "iteration"
              ? field.iterations.find((candidate) => candidate.id === value.iterationId)
              : undefined;
          if (iteration !== undefined) fields[field.name] = iteration.title;
          break;
        }
        case "text":
          fields[field.name] = value.text;
          break;
        case "number":
          fields[field.name] = value.number;
          break;
        case "date":
          fields[field.name] = value.date;
          break;
      }
    }
    return fields;
  };

  const where: Record<string, string> = { ...filter.where };
  if (filter.iteration !== undefined) {
    const field = board.fields.find((candidate) => candidate._tag === "iteration");
    if (field === undefined || field._tag !== "iteration") {
      return Effect.fail(
        new IssueOperationError({
          operation: "board",
          detail: "This board has no iteration field.",
        }),
      );
    }
    const keyword = filter.iteration.toLowerCase();
    const iteration =
      keyword === "@current"
        ? currentIteration(field.iterations, today)
        : keyword === "@next"
          ? nextIteration(field.iterations, today)
          : field.iterations.find((candidate) => sameName(candidate.title, filter.iteration!));
    if (iteration === undefined) {
      return Effect.fail(
        new IssueOperationError({
          operation: "board",
          detail: `No iteration matches "${filter.iteration}".`,
        }),
      );
    }
    where[field.name] = iteration.title;
  }

  const rows = board.items.map((item) => ({ item, fields: named(item) }));
  const kept = rows.filter(({ fields }) =>
    Object.entries(where).every(([name, value]) => {
      const entry = Object.entries(fields).find(([field]) => sameName(field, name));
      return entry !== undefined && sameName(String(entry[1]), value);
    }),
  );
  return Effect.succeed({
    title: board.title,
    url: board.url,
    fields: board.fields.map((field) => ({
      name: field.name,
      kind: field._tag,
      ...(field._tag === "single-select"
        ? { values: field.options.map((option) => option.name) }
        : field._tag === "iteration"
          ? {
              values: field.iterations
                .filter((iteration) => !iteration.completed)
                .map((iteration) => iteration.title),
              ...(() => {
                const current = currentIteration(field.iterations, today);
                return current === undefined ? {} : { currentIteration: current.title };
              })(),
            }
          : {}),
    })),
    items: kept.map(({ item, fields }) => ({
      itemId: item.id,
      kind: item.kind,
      title: item.title,
      ...(item.url === undefined ? {} : { url: item.url }),
      ...(item.state === undefined ? {} : { state: item.state }),
      assignees: item.assignees.map((person) => person.login),
      fields,
    })),
    totalItems: board.items.length,
    truncated: board.truncated,
  });
};

const hostOf = (input: { readonly host?: string | undefined }) =>
  input.host === undefined ? {} : { host: input.host };

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A resolved reference, with the host the link stores and whether it may be written. */
interface ResolvedTarget extends IssueRef {
  readonly host: string;
  readonly url: string | null;
  readonly writable: boolean;
  /** Present when resolving the URL already read the issue. */
  readonly issue?: IssueDetail;
}

/** What the tools report from a thread shell; exported so the shape is testable without a layer. */
function listThreadIssues(
  thread: Pick<OrchestrationV2ThreadShell, "issues">,
): ListThreadIssuesResult {
  return {
    issues: (thread.issues ?? []).map((link) => ({
      projectId: link.projectId,
      tracker: link.tracker,
      host: link.host,
      scope: link.scope,
      key: link.key,
      url: link.url,
      source: link.source,
      displayKey: link.displayKey,
      title: link.title,
    })),
  };
}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const issues = yield* IssueService.IssueService;
  const threadIssues = yield* ThreadIssueService.ThreadIssueService;

  /** The caller's own thread, read when a tool defaults to it. */
  const callerThread = Effect.fn("IssuesToolkit.callerThread")(function* () {
    const scope = yield* McpInvocationContext.requireMcpCapability("issues");
    return scope.thread === undefined
      ? undefined
      : yield* engine.getThreadShell(scope.thread.threadId).pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((shell) => shell ?? undefined),
        );
  });

  const requireThread = Effect.fn("IssuesToolkit.requireThread")(function* (
    requested: ThreadId | undefined,
  ) {
    const scope = yield* McpInvocationContext.requireMcpCapability("issues");
    const threadId = requested ?? scope.thread?.threadId;
    if (threadId === undefined) return yield* new IssueThreadRequiredError();
    const thread = yield* engine.getThreadShell(threadId).pipe(
      Effect.map(Option.fromNullishOr),
      Effect.mapError((cause) => new IssueLinkFailedError({ cause })),
    );
    if (Option.isNone(thread) || thread.value.deletedAt !== null) {
      return yield* new IssueThreadNotFoundError({ threadId });
    }
    return thread.value;
  });

  /** Where a key-only reference is read: the named project's tracker, or the caller's thread's. */
  const requireProjectScope = Effect.fn("IssuesToolkit.requireProjectScope")(function* (
    requested: ProjectId | undefined,
    select?: { readonly key?: string | undefined; readonly scope?: string | undefined },
  ) {
    // A named project skips the caller's thread, so the capability is checked here too.
    yield* McpInvocationContext.requireMcpCapability("issues");
    const projectId = requested ?? (yield* callerThread())?.projectId;
    if (projectId === undefined) return yield* new IssueProjectRequiredError();
    return yield* issues.projectScope(projectId, select).pipe(
      Effect.catchTags({
        IssueUnavailableError: () => Effect.fail(new IssueProjectNotFoundError({ projectId })),
      }),
    );
  });

  /**
   * Turns whichever shape the agent passed into one reference. A URL resolves through whichever
   * project here is a checkout of its repository; a key is completed with the named project's
   * binding, or the caller's thread's project.
   */
  const resolveTarget = Effect.fn("IssuesToolkit.resolveTarget")(function* (
    input: IssueTargetInput,
  ) {
    yield* McpInvocationContext.requireMcpCapability("issues");
    if (input.url !== undefined) {
      const preferred = input.projectId ?? (yield* callerThread())?.projectId;
      const resolved = yield* issues.resolveUrl(input.url, preferred);
      return { ...resolved, url: input.url } satisfies ResolvedTarget;
    }
    if (input.key === undefined) return yield* new IssueTargetIncompleteError();
    const scope = yield* requireProjectScope(input.projectId, { key: input.key });
    return {
      ...scope,
      key: input.key,
      url: null,
      writable: true,
    } satisfies ResolvedTarget;
  });

  /** Without a URL when the issue was named by key and never read: an empty one is not reusable. */
  const identityOf = (target: ResolvedTarget) => ({
    projectId: target.projectId,
    tracker: target.tracker,
    host: target.host,
    scope: target.scope,
    key: target.key,
    ...(target.url === null ? {} : { url: target.url }),
  });

  const refOf = (target: ResolvedTarget): IssueRef & { readonly host: string } => ({
    projectId: target.projectId,
    tracker: target.tracker,
    host: target.host,
    scope: target.scope,
    key: target.key,
  });

  const readIssue = (target: ResolvedTarget) =>
    target.issue === undefined ? issues.detail(refOf(target)) : Effect.succeed(target.issue);

  /** A link needs the issue's URL, which a key-only reference does not carry; one read fills it. */
  const linkFailure = <E>(cause: Cause.Cause<E>) =>
    Cause.hasInterruptsOnly(cause)
      ? Effect.failCause(cause as Cause.Cause<never>)
      : Effect.fail(new IssueLinkFailedError({ cause }));

  /** A tool that changes `threadId`, or the caller's own thread when it is omitted. */
  const writesThread = <P extends { readonly threadId?: ThreadId | undefined }, A, E, R>(
    handle: (params: P) => Effect.Effect<A, E, R>,
  ) => McpToolAccess.writesThreads((params: P) => [params.threadId], handle);

  return {
    list_issues: McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        const { projectId } = yield* requireProjectScope(input.projectId);
        const result = yield* issues.list({
          projectId,
          state: input.state ?? "open",
          ...(input.query === undefined ? {} : { query: input.query }),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
          ...(input.cursors === undefined ? {} : { cursors: input.cursors }),
        });
        return {
          issues: result.entries.map((entry) => ({
            projectId: entry.projectId,
            tracker: entry.tracker,
            host: entry.host,
            scope: entry.scope,
            key: entry.key,
            url: entry.url,
            displayKey: entry.displayKey,
            title: entry.title,
            state: entry.state,
            author: entry.author?.login ?? null,
            assignees: entry.assignees.map((actor) => actor.login),
            labels: entry.labels.map((label) => label.name),
            updatedAt: entry.updatedAt,
            commentCount: entry.commentCount,
          })),
          nextCursors: result.nextCursors,
          errors: result.errors.map((error) => ({
            projectId: error.projectId,
            message: error.message,
          })),
        };
      }),
    ),
    read_issue: McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        const target = yield* resolveTarget(input);
        const detail = yield* readIssue(target);
        return {
          ...identityOf(target),
          url: target.url ?? detail.url,
          displayKey: detail.displayKey,
          title: detail.title,
          state: detail.state,
          writable: detail.writable,
          capabilities: detail.capabilities,
          states: detail.states,
          author: detail.author?.login ?? null,
          assignees: detail.assignees.map((actor) => actor.login),
          labels: detail.labels.map((label) => label.name),
          createdAt: detail.createdAt,
          updatedAt: detail.updatedAt,
          closedAt: detail.closedAt,
          body: detail.body,
          comments: detail.comments.map((comment) => ({
            id: comment.id,
            author: comment.author?.login ?? null,
            body: comment.body,
            createdAt: comment.createdAt,
            ...(comment.internal === true ? { internal: true } : {}),
          })),
          commentsTruncated: detail.commentsCursor !== null || detail.commentsUnavailable === true,
          linkedPullRequests: detail.linkedPullRequests.map((pullRequest) => ({
            url: pullRequest.url,
            title: pullRequest.title,
            state: pullRequest.state,
            closesIssue: pullRequest.closesIssue,
          })),
        };
      }),
    ),
    create_issue: McpToolAccess.writesWithCapability((input) =>
      Effect.gen(function* () {
        const scope = yield* requireProjectScope(input.projectId, { scope: input.scope });
        const created = yield* issues.create({
          ...scope,
          title: input.title,
          body: input.body ?? "",
          labels: input.labels ?? [],
          assignees: input.assignees ?? [],
        });
        return {
          ...scope,
          key: created.key,
          url: created.url,
          displayKey: created.displayKey,
        };
      }),
    ),
    comment_on_issue: McpToolAccess.writesWithCapability((input) =>
      Effect.gen(function* () {
        const target = yield* resolveTarget(input);
        yield* issues.comment({ ...refOf(target), body: input.body, audience: input.audience });
        return identityOf(target);
      }),
    ),
    set_issue_state: McpToolAccess.writesWithCapability((input) =>
      Effect.gen(function* () {
        const target = yield* resolveTarget(input);
        yield* issues.setState({
          ...refOf(target),
          state: input.state,
        });
        return identityOf(target);
      }),
    ),
    link_issue: writesThread((input) =>
      Effect.gen(function* () {
        const thread = yield* requireThread(input.threadId);
        const projectId = input.projectId ?? thread.projectId;
        const target: ResolvedTarget = yield* resolveTarget({ ...input, projectId });
        // A project that only lent its tracker to read the issue does not own the link: the
        // asked-for project's issues would never show it.
        if (!target.writable && target.projectId !== projectId) {
          return yield* new IssueOperationError({
            operation: "link",
            detail: `Project ${projectId} has no ${target.host} issue tracker for ${target.scope}.`,
          });
        }
        // Reading the issue proves it exists and names it for the thread's row.
        const issue = target.issue ?? (yield* issues.linkMetadata(refOf(target)));
        const url = target.url ?? issue.url;
        const { alreadyLinked } = yield* threadIssues
          .link({
            threadId: thread.id,
            ref: refOf(target),
            url,
            displayKey: issue.displayKey,
            title: issue.title,
            source: "agent",
          })
          .pipe(Effect.catchCause(linkFailure));
        return { ...identityOf(target), url, alreadyLinked };
      }),
    ),
    unlink_issue: writesThread((input) =>
      Effect.gen(function* () {
        const thread = yield* requireThread(input.threadId);
        const target = yield* resolveTarget({
          ...input,
          projectId: input.projectId ?? thread.projectId,
        });
        const existing = (thread.issues ?? []).find((link) => threadIssueKeysEqual(link, target));
        if (existing === undefined) return { ...identityOf(target), wasLinked: false };
        const { wasLinked } = yield* threadIssues
          .unlink({ threadId: thread.id, key: target })
          .pipe(Effect.catchCause(linkFailure));
        return { ...identityOf(target), url: existing.url, wasLinked };
      }),
    ),
    list_thread_issues: McpToolAccess.reads((input) =>
      requireThread(input.threadId).pipe(Effect.map(listThreadIssues)),
    ),
    list_project_boards: McpToolAccess.reads((input) =>
      issues.boards({ owner: input.owner, ...hostOf(input) }),
    ),
    read_project_board: McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        const board = yield* issues.board({
          owner: input.owner,
          number: input.number,
          ...hostOf(input),
        });
        const today = DateTime.formatIsoDateUtc(yield* DateTime.now);
        return yield* projectBoardView(board, {
          today,
          ...(input.iteration === undefined ? {} : { iteration: input.iteration }),
          ...(input.where === undefined ? {} : { where: input.where }),
        });
      }),
    ),
    update_project_item: McpToolAccess.writesWithCapability((input) =>
      Effect.gen(function* () {
        const target = yield* projectItemTarget(input);
        return yield* issues.updateBoardItem({
          owner: input.owner,
          number: input.number,
          ...hostOf(input),
          target,
          changes: Object.entries(input.fields).map(([field, value]) => ({ field, value })),
        });
      }),
    ),
  } satisfies McpToolAccess.Handlers<typeof IssuesToolkit.tools>;
});

export const layer = McpToolAccess.toLayer(IssuesToolkit, make);
