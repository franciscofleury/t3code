import {
  AuthSourceControlWriteScope,
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  WS_METHODS,
} from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createIssueEnvironmentAtoms } from "./issues.ts";
import {
  boardInput,
  createProjectBoardEnvironmentAtoms,
  membershipInput,
} from "./projectBoards.ts";
import { executeAtomQuery } from "./runtime.ts";
import { createEnvironmentSessionAtoms } from "./session.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});
const environmentId = TARGET.environmentId;
const boardRef = { owner: "acme", number: 3 };
const issueRef = {
  projectId: ProjectId.make("project-1"),
  tracker: IssueTrackerKind.make("github"),
  scope: "acme/app",
  key: "7",
};

/** Every read the stubbed server answers, by method and input. */
const makeBoards = Effect.fn("makeBoards")(function* () {
  const reads = yield* Queue.unbounded<string>();
  const read = (method: string) => (input: unknown) =>
    Effect.sync(() => {
      Queue.offerUnsafe(reads, `${method} ${JSON.stringify(input)}`);
      return { items: [], fields: [], memberships: [] } as never;
    });
  const client = {
    [WS_METHODS.projectBoardsGet]: read("board"),
    [WS_METHODS.projectBoardsMemberships]: read("memberships"),
    [WS_METHODS.projectBoardsUpdateItem]: () => Effect.succeed({ itemId: "item-1", added: false }),
    [WS_METHODS.issuesUpdate]: () => Effect.succeed({}),
    [WS_METHODS.issuesSetState]: () => Effect.succeed({}),
  } as unknown as WsRpcProtocolClient;
  const session: RpcSession = {
    client,
    initialConfig: Effect.never,
    subscribeServerConfig: () => Stream.never,
    ready: Effect.void,
    probe: Effect.void,
    inboundFrames: Effect.succeed(0),
    awaitingReply: Effect.succeed(false),
    closed: Effect.never,
  };
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: TARGET,
    state: yield* SubscriptionRef.make<SupervisorConnectionState>({
      ...AVAILABLE_CONNECTION_STATE,
      desired: true,
      network: "online",
      phase: "connected",
      attempt: 1,
      generation: 1,
    }),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const environmentRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
    entries: yield* SubscriptionRef.make<ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>>(
      new Map([[environmentId, { target: TARGET, profile: Option.none(), enabled: true }]]),
    ),
    run: (_environmentId, effect) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    runStream: (_environmentId, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_environmentId, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
  } as EnvironmentRegistry.EnvironmentRegistry["Service"]);
  const runtime = Atom.runtime(
    Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environmentRegistry),
  );
  const boards = createProjectBoardEnvironmentAtoms(runtime);
  const issues = createIssueEnvironmentAtoms(runtime, {
    onIssueChanged: (target, registry) => boards.refreshBoards(registry, target.environmentId),
  });
  // A session already granted source-control writes, so commands skip the auth round trip.
  const granted = AsyncResult.success({
    authenticated: true,
    auth: {
      policy: "remote-reachable" as const,
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test",
    },
    scopes: [AuthSourceControlWriteScope],
  });
  const registry = yield* Effect.acquireRelease(
    Effect.sync(() =>
      AtomRegistry.make({
        initialValues: [
          [createEnvironmentSessionAtoms(runtime).sessionStateAtom(environmentId), granted],
        ],
      }),
    ),
    (registry) => Effect.sync(() => registry.dispose()),
  );
  const show = Effect.fn("show")(function* (atom: Atom.Atom<unknown>) {
    yield* Effect.acquireRelease(
      Effect.sync(() => registry.mount(atom)),
      (unmount) => Effect.sync(unmount),
    );
    yield* Effect.promise(() => executeAtomQuery(registry, atom as never));
    yield* Queue.take(reads);
  });
  // Lets any refresh a write started reach the server before counting what was read.
  const readsSince = Effect.gen(function* () {
    yield* Effect.yieldNow;
    return yield* Queue.clear(reads);
  });
  return { boards, issues, registry, show, readsSince };
});

it.effect("rereads the open issue's memberships when a card moves by item id", () =>
  Effect.gen(function* () {
    const { boards, registry, show, readsSince } = yield* makeBoards();
    const membership = membershipInput({ repository: "acme/app", number: 7 });
    yield* show(boards.memberships({ environmentId, input: membership }));
    yield* show(boards.board({ environmentId, input: boardInput(boardRef) }));

    yield* boards.updateItem.run(registry, {
      environmentId,
      input: {
        ...boardRef,
        target: { itemId: "item-1" },
        changes: [{ field: "Status", value: "Done" }],
      },
    });

    expect([...(yield* readsSince)].toSorted()).toEqual([
      `board ${JSON.stringify(boardInput(boardRef))}`,
      `memberships ${JSON.stringify(membership)}`,
    ]);
  }).pipe(Effect.scoped),
);

it.effect.each(["update", "setState"] as const)(
  "rereads the boards on screen after an issue %s, but not a fields-only picker",
  (write) =>
    Effect.gen(function* () {
      const { boards, issues, registry, show, readsSince } = yield* makeBoards();
      yield* show(boards.board({ environmentId, input: boardInput(boardRef) }));
      yield* show(boards.board({ environmentId, input: boardInput(boardRef, true) }));

      yield* write === "update"
        ? issues.update.run(registry, { environmentId, input: { ...issueRef, title: "Renamed" } })
        : issues.setState.run(registry, { environmentId, input: { ...issueRef, state: "closed" } });

      expect([...(yield* readsSince)]).toEqual([`board ${JSON.stringify(boardInput(boardRef))}`]);
    }).pipe(Effect.scoped),
);

it.effect("a write naming github.com rereads the board and memberships read without a host", () =>
  Effect.gen(function* () {
    const { boards, registry, show, readsSince } = yield* makeBoards();
    const membership = membershipInput({ repository: "acme/app", number: 7 });
    yield* show(boards.memberships({ environmentId, input: membership }));
    yield* show(boards.board({ environmentId, input: boardInput(boardRef) }));

    yield* boards.updateItem.run(registry, {
      environmentId,
      input: {
        host: "github.com",
        ...boardRef,
        target: { repository: "acme/app", number: 7 },
        changes: [{ field: "Iteration", value: null }],
      },
    });

    expect([...(yield* readsSince)].toSorted()).toEqual([
      `board ${JSON.stringify(boardInput(boardRef))}`,
      `memberships ${JSON.stringify(membership)}`,
    ]);
  }).pipe(Effect.scoped),
);
