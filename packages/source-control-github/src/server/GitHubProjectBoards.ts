import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { GraphQLClient, GraphQLClientError } from "effect/graphql";
import {
  currentIteration,
  IssueTrackerKind,
  nextIteration,
  type ProjectBoardField,
  type ProjectBoardItem,
  type ProjectBoardIteration,
  type ProjectBoardSummary,
  type ProjectBoardValue,
} from "@t3tools/contracts";
import { IssueTrackerError } from "@t3tools/source-control-core/server/IssueTracker";
import type { ProjectBoardApi } from "@t3tools/source-control-core/server/ProjectBoard";

import { reasonFor } from "./GitHubIssueTracker.ts";
import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import * as GitHubGraphQlClient from "./gitHubGraphQlClient.ts";
import type { ProjectV2FieldValue } from "../../schema/github.graphql.ts";
import {
  ProjectBoardsGraphQLGroup,
  type ProjectBoardItem as RawBoardItem,
  type ProjectV2 as RawBoardPage,
} from "./projectBoards.graphql.ts";

const KIND = IssueTrackerKind.make("github");
const PUBLIC_HOST = "github.com";
const PAGE_ROWS = 100;
/** A board past this many items reads as truncated; GitHub caps a project at 50,000. */
const MAX_ITEMS = 1_000;
const REPOSITORY = /^([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9_.-]+)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const group = ProjectBoardsGraphQLGroup.middleware(GitHubGraphQlClient.GitHubGraphQlAuth);

const FAILURE_DETAIL: Record<IssueTrackerError["reason"], string> = {
  "missing-tool": "GitHub CLI is not installed.",
  unauthenticated:
    "GitHub authentication is unavailable, or the token lacks the `project` scope. Sign in and retry.",
  "rate-limited": "GitHub API rate limit exceeded.",
  "not-found": "GitHub could not find that project, or the token cannot read it.",
  failed: "The GitHub Projects request failed.",
};

/** Structural reads: the generated unions differ only by which of these fields they carry. */
interface RawFieldValue {
  readonly optionId?: string | null;
  readonly iterationId?: string;
  readonly text?: string | null;
  readonly number?: number | null;
  readonly date?: string | null;
  readonly field?: { readonly id?: string } | null;
}

interface RawField {
  readonly id?: string;
  readonly name?: string;
  readonly dataType?: string;
  readonly options?: ReadonlyArray<{ id: string; name: string; color: string }>;
  readonly configuration?: {
    readonly iterations: ReadonlyArray<RawIteration>;
    readonly completedIterations: ReadonlyArray<RawIteration>;
  };
}

interface RawIteration {
  readonly id: string;
  readonly title: string;
  readonly startDate: string;
  readonly duration: number;
}

interface RawRow {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly closed: boolean;
  readonly owner: { readonly login?: string };
}

const toSummary = (row: RawRow, fallbackOwner: string): ProjectBoardSummary => ({
  owner: row.owner.login ?? fallbackOwner,
  number: row.number,
  title: row.title,
  url: row.url,
  closed: row.closed,
});

const toIteration = (iteration: RawIteration, completed: boolean): ProjectBoardIteration => ({
  id: iteration.id,
  title: iteration.title,
  startDate: iteration.startDate,
  durationDays: iteration.duration,
  completed,
});

function toField(raw: RawField): ProjectBoardField | null {
  if (raw.id === undefined || raw.name === undefined) return null;
  if (raw.options !== undefined) {
    return {
      _tag: "single-select",
      id: raw.id,
      name: raw.name,
      options: raw.options.map((option) => ({
        id: option.id,
        name: option.name,
        color: option.color,
      })),
    };
  }
  if (raw.configuration !== undefined) {
    return {
      _tag: "iteration",
      id: raw.id,
      name: raw.name,
      iterations: [
        ...raw.configuration.completedIterations.map((iteration) => toIteration(iteration, true)),
        ...raw.configuration.iterations.map((iteration) => toIteration(iteration, false)),
      ].sort((a, b) => a.startDate.localeCompare(b.startDate)),
    };
  }
  switch (raw.dataType) {
    case "TEXT":
      return { _tag: "text", id: raw.id, name: raw.name };
    case "NUMBER":
      return { _tag: "number", id: raw.id, name: raw.name };
    case "DATE":
      return { _tag: "date", id: raw.id, name: raw.name };
    default:
      return null;
  }
}

/** Values of the fields in `editable`; the title, assignees and the like are read from content. */
function toValues(
  nodes: ReadonlyArray<RawFieldValue | null> | null | undefined,
  editable: (fieldId: string) => boolean,
): Record<string, ProjectBoardValue> {
  const values: Record<string, ProjectBoardValue> = {};
  for (const node of nodes ?? []) {
    const fieldId = node?.field?.id;
    if (node == null || fieldId === undefined || !editable(fieldId)) continue;
    if (typeof node.optionId === "string") {
      values[fieldId] = { _tag: "single-select", optionId: node.optionId };
    } else if (typeof node.iterationId === "string") {
      values[fieldId] = { _tag: "iteration", iterationId: node.iterationId };
    } else if (typeof node.number === "number") {
      values[fieldId] = { _tag: "number", number: node.number };
    } else if (typeof node.date === "string") {
      values[fieldId] = { _tag: "date", date: node.date };
    } else if (typeof node.text === "string") {
      values[fieldId] = { _tag: "text", text: node.text };
    }
  }
  return values;
}

interface RawContent {
  readonly __typename?: string;
  readonly number?: number;
  readonly title?: string;
  readonly url?: string;
  readonly state?: string;
  readonly pullRequestState?: string;
  readonly repository?: { readonly nameWithOwner: string };
  readonly assignees?: {
    readonly nodes?: ReadonlyArray<{ login: string; avatarUrl: string } | null> | null;
  };
  readonly labels?: {
    readonly nodes?: ReadonlyArray<{ name: string; color: string } | null> | null;
  } | null;
}

const ITEM_KIND = {
  ISSUE: "issue",
  PULL_REQUEST: "pull-request",
  DRAFT_ISSUE: "draft",
  REDACTED: "redacted",
} as const satisfies Record<string, ProjectBoardItem["kind"]>;

function toItem(raw: RawBoardItem, editable: (fieldId: string) => boolean): ProjectBoardItem {
  const content: RawContent = (raw.content as RawContent | null) ?? {};
  const state = (content.state ?? content.pullRequestState)?.toLowerCase();
  return {
    id: raw.id,
    kind: ITEM_KIND[raw.type as keyof typeof ITEM_KIND] ?? "redacted",
    title: content.title ?? "",
    ...(content.url === undefined ? {} : { url: content.url }),
    ...(content.repository === undefined ? {} : { repository: content.repository.nameWithOwner }),
    ...(content.number === undefined ? {} : { number: content.number }),
    ...(state === "open" || state === "closed" || state === "merged" ? { state } : {}),
    assignees: (content.assignees?.nodes ?? []).flatMap((person) =>
      person == null ? [] : [{ login: person.login, avatarUrl: person.avatarUrl }],
    ),
    labels: (content.labels?.nodes ?? []).flatMap((label) =>
      label == null ? [] : [{ name: label.name, color: label.color }],
    ),
    values: toValues(raw.fieldValues.nodes as ReadonlyArray<RawFieldValue | null> | null, editable),
  };
}

const today = DateTime.now.pipe(Effect.map(DateTime.formatIsoDateUtc));

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const make = Effect.gen(function* () {
  const client = yield* GraphQLClient.make(group).pipe(Effect.provide(GitHubGraphQlClient.layer));

  const fail =
    (operation: string) =>
    (error: GitHubRequestPolicy.GitHubApiError | GraphQLClientError.GraphQLClientError) =>
      new IssueTrackerError({
        tracker: KIND,
        operation,
        reason: reasonFor(error),
        detail: GraphQLClientError.isGraphQLClientError(error)
          ? `GitHub returned an unreadable ${operation} response.`
          : FAILURE_DETAIL[reasonFor(error)],
        ...("retryAt" in error && error.retryAt !== undefined ? { retryAt: error.retryAt } : {}),
        cause: error,
      });

  const invalid = (operation: string, detail: string, reason: "failed" | "not-found" = "failed") =>
    new IssueTrackerError({ tracker: KIND, operation, reason, detail });

  const graphql =
    (host: string, operation: string) =>
    <A, E extends GitHubRequestPolicy.GitHubApiError | GraphQLClientError.GraphQLClientError, R>(
      effect: Effect.Effect<A, E, R>,
    ) =>
      effect.pipe(GitHubGraphQlClient.call({ host, operation }), Effect.mapError(fail(operation)));

  const readPage = (
    host: string,
    input: { readonly owner: string; readonly number: number },
    cursor: string | null,
    rows: number,
    operation: string,
  ): Effect.Effect<RawBoardPage | null, IssueTrackerError> =>
    client.ProjectBoardItems({ login: input.owner, number: input.number, cursor, rows }).pipe(
      graphql(host, operation),
      Effect.map(({ repositoryOwner: owner }) =>
        owner != null && "projectV2" in owner ? owner.projectV2 : null,
      ),
    );

  /** The board with its node id, fields and up to `MAX_ITEMS` raw items. */
  const readBoard = Effect.fn("GitHubProjectBoards.readBoard")(function* (
    input: { readonly host?: string | undefined; readonly owner: string; readonly number: number },
    operation: string,
    withItems: boolean,
  ) {
    const host = input.host ?? PUBLIC_HOST;
    let cursor: string | null = null;
    const items: Array<RawBoardItem> = [];
    let truncated = false;
    for (;;) {
      const project: RawBoardPage | null = yield* readPage(
        host,
        input,
        cursor,
        withItems ? PAGE_ROWS : 1,
        operation,
      );
      if (project == null) {
        return yield* invalid(operation, FAILURE_DETAIL["not-found"], "not-found");
      }
      const fields: Array<ProjectBoardField> = (project.fields.nodes ?? []).flatMap((node) => {
        const field = node == null ? null : toField(node as RawField);
        return field === null ? [] : [field];
      });
      if (!withItems) return { host, project, fields, items: [], truncated: false };
      items.push(...(project.items.nodes ?? []).flatMap((node) => (node == null ? [] : [node])));
      const page: { readonly hasNextPage: boolean; readonly endCursor: string | null } =
        project.items.pageInfo;
      if (!page.hasNextPage || page.endCursor == null) {
        return { host, project, fields, items, truncated };
      }
      if (items.length >= MAX_ITEMS) {
        truncated = true;
        return { host, project, fields, items, truncated };
      }
      cursor = page.endCursor;
    }
  });

  const repository = (value: string, operation: string) => {
    const match = REPOSITORY.exec(value.trim());
    return match === null
      ? Effect.fail(invalid(operation, "Name the repository as owner/name."))
      : Effect.succeed({ owner: match[1]!, name: match[2]! });
  };

  const contentItems = Effect.fn("GitHubProjectBoards.contentItems")(function* (
    input: {
      readonly host?: string | undefined;
      readonly repository: string;
      readonly number: number;
    },
    operation: string,
  ) {
    const { owner, name } = yield* repository(input.repository, operation);
    const result = yield* client
      .ProjectBoardContentItems({ owner, name, number: input.number })
      .pipe(graphql(input.host ?? PUBLIC_HOST, operation));
    const content = result.repository?.issueOrPullRequest;
    if (content == null || !("id" in content)) {
      return yield* invalid(
        operation,
        `GitHub could not find ${input.repository}#${input.number}.`,
        "not-found",
      );
    }
    return {
      contentId: content.id,
      items: (content.projectItems?.nodes ?? []).flatMap((node) => (node == null ? [] : [node])),
    };
  });

  /** The GitHub field value for one change, or null to clear the field. */
  const resolveValue = (
    field: ProjectBoardField,
    value: string | number | null,
    operation: string,
    today: string,
  ): Effect.Effect<ProjectV2FieldValue | null, IssueTrackerError> => {
    if (value === null) return Effect.succeed(null);
    const text = String(value).trim();
    switch (field._tag) {
      case "single-select": {
        const option = field.options.find(
          (candidate) => candidate.id === text || sameName(candidate.name, text),
        );
        return option === undefined
          ? Effect.fail(
              invalid(
                operation,
                `"${text}" is not an option of ${field.name}. Options: ${field.options.map((o) => o.name).join(", ")}.`,
              ),
            )
          : Effect.succeed({ singleSelectOptionId: option.id });
      }
      case "iteration": {
        const keyword = text.toLowerCase();
        const iteration =
          keyword === "@current"
            ? currentIteration(field.iterations, today)
            : keyword === "@next"
              ? nextIteration(field.iterations, today)
              : field.iterations.find(
                  (candidate) => candidate.id === text || sameName(candidate.title, text),
                );
        return iteration === undefined
          ? Effect.fail(
              invalid(
                operation,
                `"${text}" is not an iteration of ${field.name}. Iterations: ${field.iterations
                  .filter((candidate) => !candidate.completed)
                  .map((candidate) => candidate.title)
                  .join(", ")}.`,
              ),
            )
          : Effect.succeed({ iterationId: iteration.id });
      }
      case "number": {
        const number = typeof value === "number" ? value : Number(text);
        return Number.isFinite(number)
          ? Effect.succeed({ number })
          : Effect.fail(invalid(operation, `${field.name} takes a number.`));
      }
      case "date":
        return DATE.test(text)
          ? Effect.succeed({ date: text })
          : Effect.fail(invalid(operation, `${field.name} takes a YYYY-MM-DD date.`));
      case "text":
        return Effect.succeed({ text: String(value) });
    }
  };

  const api: ProjectBoardApi = {
    list: Effect.fn("GitHubProjectBoards.list")(function* (input) {
      const result = yield* client
        .ProjectBoardList({ login: input.owner, rows: 50 })
        .pipe(graphql(input.host ?? PUBLIC_HOST, "listBoards"));
      const owner = result.repositoryOwner;
      const nodes = owner != null && "projectsV2" in owner ? (owner.projectsV2.nodes ?? []) : [];
      return nodes.flatMap((row) => (row == null ? [] : [toSummary(row as RawRow, input.owner)]));
    }),

    get: Effect.fn("GitHubProjectBoards.get")(function* (input) {
      const read = yield* readBoard(input, "getBoard", input.fieldsOnly !== true);
      const editable = new Set(read.fields.map((field) => field.id));
      return {
        ...toSummary(read.project as RawRow, input.owner),
        fields: read.fields,
        items: read.items.map((item) => toItem(item, (id) => editable.has(id))),
        truncated: read.truncated,
      };
    }),

    memberships: Effect.fn("GitHubProjectBoards.memberships")(function* (input) {
      const read = yield* contentItems(input, "boardMemberships");
      return read.items.map((item) => ({
        board: toSummary(item.project as RawRow, ""),
        itemId: item.id,
        values: Object.fromEntries(
          Object.entries(
            toValues((item.fieldValues.nodes ?? []) as ReadonlyArray<RawFieldValue>, () => true),
          ).filter(([, value]) => value._tag === "single-select" || value._tag === "iteration"),
        ),
      }));
    }),

    updateItem: Effect.fn("GitHubProjectBoards.updateItem")(function* (input) {
      const operation = "updateBoardItem";
      const host = input.host ?? PUBLIC_HOST;
      const board = yield* readBoard(input, operation, false);
      const projectId = board.project.id;
      const date = yield* today;

      const changes: Array<{ field: ProjectBoardField; value: ProjectV2FieldValue | null }> = [];
      for (const change of input.changes) {
        const field = board.fields.find(
          (candidate) => candidate.id === change.field || sameName(candidate.name, change.field),
        );
        if (field === undefined) {
          return yield* invalid(
            operation,
            `This board has no editable field "${change.field}". Fields: ${board.fields.map((f) => f.name).join(", ")}.`,
          );
        }
        changes.push({ field, value: yield* resolveValue(field, change.value, operation, date) });
      }

      let itemId: string;
      let added = false;
      if ("itemId" in input.target) {
        itemId = input.target.itemId;
      } else {
        const content = yield* contentItems(
          { host, repository: input.target.repository, number: input.target.number },
          operation,
        );
        const existing = content.items.find((item) => item.project.id === projectId);
        if (existing !== undefined) {
          itemId = existing.id;
        } else {
          const created = yield* client
            .ProjectBoardAddItem({ projectId, contentId: content.contentId })
            .pipe(graphql(host, operation));
          const id = created.addProjectV2ItemById?.item?.id;
          if (id == null) return yield* invalid(operation, "GitHub did not add the item.");
          itemId = id;
          added = true;
        }
      }

      for (const { field, value } of changes) {
        if (value === null) {
          yield* client
            .ProjectBoardClearField({ projectId, itemId, fieldId: field.id })
            .pipe(graphql(host, operation));
        } else {
          yield* client
            .ProjectBoardSetField({ projectId, itemId, fieldId: field.id, value })
            .pipe(graphql(host, operation));
        }
      }
      return { itemId, added };
    }),
  };
  return api;
});
