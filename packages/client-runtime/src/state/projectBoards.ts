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

/** The server reads a missing host as github.com, so spelling it out would split the atom key. */
const hostField = (host: string | undefined) =>
  host === undefined || host === "github.com" ? {} : { host };

/** One spelling per board, so every reader and every refresh lands on the same atom. */
export function boardInput(
  ref: Pick<ProjectBoardRef, "host" | "owner" | "number">,
  fieldsOnly = false,
): ProjectBoardGetInput {
  return {
    ...hostField(ref.host),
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
    ...hostField(input.host),
    repository: input.repository,
    number: input.number,
  };
}

/**
 * Remembers the target behind each query atom handed out, so a write can refresh the ones still
 * read. Weak, so a closed view's atom goes once the registry drops it; nothing read, nothing sent.
 */
function trackLiveQueries<T extends { readonly environmentId: EnvironmentId }, A>(
  query: (target: T, mountScope?: string) => Atom.Atom<A>,
) {
  const targetsOf = new WeakMap<Atom.Atom<unknown>, T>();
  return {
    query: (target: T, mountScope?: string) => {
      const atom = query(target, mountScope);
      targetsOf.set(atom, target);
      return atom;
    },
    refreshLive: (
      registry: AtomRegistry.AtomRegistry,
      environmentId: EnvironmentId,
      include: (target: T) => boolean = () => true,
    ) => {
      const live = [...registry.getNodes().values()].filter(({ atom }) => {
        const target = targetsOf.get(atom);
        return target?.environmentId === environmentId && include(target);
      });
      for (const { atom } of live) registry.refresh(atom);
    },
  };
}

/**
 * GitHub Projects boards. Reads are reused briefly; each update refreshes the board it touched
 * and the memberships an open issue shows. Updates run serially per environment so two quick
 * moves of one card land in order.
 */
export function createProjectBoardEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  const boards = trackLiveQueries(
    createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:project-boards:get",
      tag: WS_METHODS.projectBoardsGet,
      staleTimeMs: 30_000,
    }),
  );
  const board = boards.query;
  const memberships = trackLiveQueries(
    createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:project-boards:memberships",
      tag: WS_METHODS.projectBoardsMemberships,
      staleTimeMs: 30_000,
    }),
  );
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
    memberships: memberships.query,
    refreshBoard,
    /** After an issue write elsewhere: the boards still read show its new title, state or people. */
    refreshBoards: (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) =>
      boards.refreshLive(registry, environmentId, ({ input }) => input.fieldsOnly !== true),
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
              memberships.query({
                environmentId,
                input: membershipInput({ host: input.host, ...input.target }),
              }),
            );
          } else {
            // An item id does not say which issue moved, so every open issue view rereads.
            memberships.refreshLive(registry, environmentId);
          }
        }),
    }),
  };
}
