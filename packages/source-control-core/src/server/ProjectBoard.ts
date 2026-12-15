import type * as Effect from "effect/Effect";
import type {
  ProjectBoard,
  ProjectBoardGetInput,
  ProjectBoardListInput,
  ProjectBoardMembership,
  ProjectBoardMembershipInput,
  ProjectBoardSummary,
  ProjectBoardUpdateItemInput,
  ProjectBoardUpdateItemResult,
} from "@t3tools/contracts";

import type { IssueTrackerError } from "./IssueTracker.ts";

/**
 * A host's planning boards, such as GitHub Projects. Boards belong to an account rather than a
 * repository, so every call is addressed by host and owner login alone.
 */
export interface ProjectBoardApi {
  readonly list: (
    input: ProjectBoardListInput,
  ) => Effect.Effect<ReadonlyArray<ProjectBoardSummary>, IssueTrackerError>;
  readonly get: (input: ProjectBoardGetInput) => Effect.Effect<ProjectBoard, IssueTrackerError>;
  readonly memberships: (
    input: ProjectBoardMembershipInput,
  ) => Effect.Effect<ReadonlyArray<ProjectBoardMembership>, IssueTrackerError>;
  /** Resolves field and value names, and adds an issue or pull request missing from the board. */
  readonly updateItem: (
    input: ProjectBoardUpdateItemInput,
  ) => Effect.Effect<ProjectBoardUpdateItemResult, IssueTrackerError>;
}
