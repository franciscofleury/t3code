import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * A planning board that lives on a git host, such as a GitHub Project. `owner` is the account or
 * organization login that owns it and `number` its number there. `host` is absent for the public
 * host, and the server's account on that host serves every read and write.
 */
export const ProjectBoardRef = Schema.Struct({
  host: Schema.optional(TrimmedNonEmptyString),
  owner: TrimmedNonEmptyString,
  number: PositiveInt,
});
export type ProjectBoardRef = typeof ProjectBoardRef.Type;

export const ProjectBoardListInput = Schema.Struct({
  host: Schema.optional(TrimmedNonEmptyString),
  owner: TrimmedNonEmptyString,
});
export type ProjectBoardListInput = typeof ProjectBoardListInput.Type;

export const ProjectBoardSummary = Schema.Struct({
  owner: TrimmedNonEmptyString,
  number: PositiveInt,
  title: Schema.String,
  url: Schema.String,
  closed: Schema.Boolean,
});
export type ProjectBoardSummary = typeof ProjectBoardSummary.Type;

export const ProjectBoardOption = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: Schema.String,
  /** The host's color name, such as `GREEN`. */
  color: Schema.optional(Schema.String),
});
export type ProjectBoardOption = typeof ProjectBoardOption.Type;

export const ProjectBoardIteration = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  /** `YYYY-MM-DD`. */
  startDate: Schema.String,
  durationDays: Schema.Number,
  completed: Schema.Boolean,
});
export type ProjectBoardIteration = typeof ProjectBoardIteration.Type;

export const ProjectBoardField = Schema.Union([
  Schema.TaggedStruct("single-select", {
    id: TrimmedNonEmptyString,
    name: Schema.String,
    options: Schema.Array(ProjectBoardOption),
  }),
  Schema.TaggedStruct("iteration", {
    id: TrimmedNonEmptyString,
    name: Schema.String,
    /** Oldest first, completed iterations included. */
    iterations: Schema.Array(ProjectBoardIteration),
  }),
  Schema.TaggedStruct("text", { id: TrimmedNonEmptyString, name: Schema.String }),
  Schema.TaggedStruct("number", { id: TrimmedNonEmptyString, name: Schema.String }),
  Schema.TaggedStruct("date", { id: TrimmedNonEmptyString, name: Schema.String }),
]);
export type ProjectBoardField = typeof ProjectBoardField.Type;

/** An editable field's value on one item, keyed by field id in `ProjectBoardItem.values`. */
export const ProjectBoardValue = Schema.Union([
  Schema.TaggedStruct("single-select", { optionId: TrimmedNonEmptyString }),
  Schema.TaggedStruct("iteration", { iterationId: TrimmedNonEmptyString }),
  Schema.TaggedStruct("text", { text: Schema.String }),
  Schema.TaggedStruct("number", { number: Schema.Number }),
  Schema.TaggedStruct("date", { date: Schema.String }),
]);
export type ProjectBoardValue = typeof ProjectBoardValue.Type;

export const ProjectBoardPerson = Schema.Struct({
  login: Schema.String,
  avatarUrl: Schema.optional(Schema.String),
});
export type ProjectBoardPerson = typeof ProjectBoardPerson.Type;

export const ProjectBoardItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: Schema.Literals(["issue", "pull-request", "draft", "redacted"]),
  title: Schema.String,
  url: Schema.optional(Schema.String),
  /** `owner/name` of the issue or pull request. */
  repository: Schema.optional(Schema.String),
  number: Schema.optional(PositiveInt),
  state: Schema.optional(Schema.Literals(["open", "closed", "merged"])),
  assignees: Schema.Array(ProjectBoardPerson),
  labels: Schema.Array(Schema.Struct({ name: Schema.String, color: Schema.String })),
  values: Schema.Record(Schema.String, ProjectBoardValue),
});
export type ProjectBoardItem = typeof ProjectBoardItem.Type;

export const ProjectBoard = Schema.Struct({
  ...ProjectBoardSummary.fields,
  fields: Schema.Array(ProjectBoardField),
  items: Schema.Array(ProjectBoardItem),
  /** True when the board holds more items than one read returns. */
  truncated: Schema.Boolean,
});
export type ProjectBoard = typeof ProjectBoard.Type;

export const ProjectBoardGetInput = Schema.Struct({
  ...ProjectBoardRef.fields,
  /** Skips the items, for a picker that needs only the fields and their options. */
  fieldsOnly: Schema.optional(Schema.Boolean),
});
export type ProjectBoardGetInput = typeof ProjectBoardGetInput.Type;

/**
 * Names the item to change: an item already on the board, or an issue or pull request
 * (`repository` is `owner/name`) that is added to the board first when it is not on it.
 */
export const ProjectBoardItemTarget = Schema.Union([
  Schema.Struct({ itemId: TrimmedNonEmptyString }),
  Schema.Struct({ repository: TrimmedNonEmptyString, number: PositiveInt }),
]);
export type ProjectBoardItemTarget = typeof ProjectBoardItemTarget.Type;

/**
 * One field change. `field` is a field id or name; `value` is an option (id or name), an
 * iteration (id, title, `@current` or `@next`), text, a number or a `YYYY-MM-DD` date. Null
 * clears the field.
 */
export const ProjectBoardFieldChange = Schema.Struct({
  field: TrimmedNonEmptyString,
  value: Schema.NullOr(Schema.Union([Schema.String, Schema.Number])),
});
export type ProjectBoardFieldChange = typeof ProjectBoardFieldChange.Type;

export const ProjectBoardUpdateItemInput = Schema.Struct({
  ...ProjectBoardRef.fields,
  target: ProjectBoardItemTarget,
  changes: Schema.Array(ProjectBoardFieldChange).check(Schema.isMaxLength(20)),
});
export type ProjectBoardUpdateItemInput = typeof ProjectBoardUpdateItemInput.Type;

export const ProjectBoardUpdateItemResult = Schema.Struct({
  itemId: TrimmedNonEmptyString,
  /** True when the issue or pull request was added to the board by this update. */
  added: Schema.Boolean,
});
export type ProjectBoardUpdateItemResult = typeof ProjectBoardUpdateItemResult.Type;

/** The boards one issue or pull request is on, read for the issue view. */
export const ProjectBoardMembershipInput = Schema.Struct({
  host: Schema.optional(TrimmedNonEmptyString),
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
});
export type ProjectBoardMembershipInput = typeof ProjectBoardMembershipInput.Type;

export const ProjectBoardMembership = Schema.Struct({
  board: ProjectBoardSummary,
  itemId: TrimmedNonEmptyString,
  /** Single-select and iteration values only, keyed by field id. */
  values: Schema.Record(Schema.String, ProjectBoardValue),
});
export type ProjectBoardMembership = typeof ProjectBoardMembership.Type;

function addDays(date: string, days: number): string {
  return DateTime.formatIsoDateUtc(
    DateTime.add(DateTime.makeUnsafe(`${date}T00:00:00Z`), { days }),
  );
}

/** The iteration whose days include `today` (`YYYY-MM-DD`), else undefined. */
export function currentIteration(
  iterations: ReadonlyArray<ProjectBoardIteration>,
  today: string,
): ProjectBoardIteration | undefined {
  return iterations.find(
    (iteration) =>
      iteration.startDate <= today && today < addDays(iteration.startDate, iteration.durationDays),
  );
}

/** The first iteration that starts after `today`, else undefined. */
export function nextIteration(
  iterations: ReadonlyArray<ProjectBoardIteration>,
  today: string,
): ProjectBoardIteration | undefined {
  return [...iterations]
    .filter((iteration) => iteration.startDate > today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
}
