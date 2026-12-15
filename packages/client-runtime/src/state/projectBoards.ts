import {
  WS_METHODS,
  type EnvironmentId,
  type ProjectBoardGetInput,
  type ProjectBoardMembershipInput,
  type ProjectBoardRef,
  type ProjectBoardUpdateItemInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "./runtime.ts";

/** One spelling per board, so every reader and every refresh lands on the same atom. */
export function boardInput(
  ref: Pick<ProjectBoardRef, "host" | "owner" | "number">,
  fieldsOnly = false,
): ProjectBoardGetInput {
  return {
    ...(ref.host === undefined ? {} : { host: ref.host }),
    owner: ref.owner,
    number: ref.number,
    ...(fieldsOnly ? { fieldsOnly: true } : {}),
  };
}

export function membershipInput(input: {
  readonly host?: string | undefined;
  readonly repository: string;
  readonly number: number;
}): ProjectBoardMembershipInput {
  return {
    ...(input.host === undefined ? {} : { host: input.host }),
    repository: input.repository,
    number: input.number,
  };
}

/**
 * GitHub Projects boards. Reads are reused briefly; each update refreshes the board it touched
 * and, when it named an issue, that issue's memberships. Updates run serially per environment so
 * two quick moves of one card land in order.
 */
export function createProjectBoardEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  const board = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:project-boards:get",
    tag: WS_METHODS.projectBoardsGet,
    staleTimeMs: 30_000,
  });
  const memberships = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:project-boards:memberships",
    tag: WS_METHODS.projectBoardsMemberships,
    staleTimeMs: 30_000,
  });
  const refreshBoard = (
    environmentId: EnvironmentId,
    ref: Pick<ProjectBoardRef, "host" | "owner" | "number">,
    registry: AtomRegistry.AtomRegistry,
  ) => registry.refresh(board({ environmentId, input: boardInput(ref) }));

  return {
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:project-boards:list",
      tag: WS_METHODS.projectBoardsList,
      staleTimeMs: 5 * 60_000,
    }),
    board,
    memberships,
    refreshBoard,
    updateItem: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-boards:update-item",
      tag: WS_METHODS.projectBoardsUpdateItem,
      scheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
      },
      onSuccess: (
        {
          environmentId,
          input,
        }: { environmentId: EnvironmentId; input: ProjectBoardUpdateItemInput },
        registry: AtomRegistry.AtomRegistry,
      ) =>
        Effect.sync(() => {
          refreshBoard(environmentId, input, registry);
          if ("repository" in input.target) {
            registry.refresh(
              memberships({
                environmentId,
                input: membershipInput({ host: input.host, ...input.target }),
              }),
            );
          }
        }),
    }),
  };
}
