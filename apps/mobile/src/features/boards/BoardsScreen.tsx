import { useAtomValue } from "@effect/atom-react";
import {
  ALL_ITERATIONS,
  boardColumns,
  boardItemTarget,
  githubOwnersOf,
  iterationFieldOf,
  itemsInIteration,
  shownIteration,
  boardItemStatus,
  statusFieldOf,
  withPendingChanges,
} from "@t3tools/client-runtime/project-board-logic";
import { boardInput } from "@t3tools/client-runtime/state/project-boards";
import {
  currentIteration,
  type EnvironmentId,
  type ProjectBoard,
  type ProjectBoardItem,
} from "@t3tools/contracts";
import { StackActions, useNavigation } from "@react-navigation/native";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { use, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { prompt as showTextInputDialog } from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import type { MenuProps } from "../../components/ui/Menu.types";
import { Toast } from "../../components/ui/Toast";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import type { ProjectBoardSelection } from "../../persistence/mobile-preferences";
import { useProjects } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { projectBoardEnvironment } from "../../state/project-boards";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { usePullToRefresh } from "../../state/use-pull-to-refresh";
import { useEnvironments } from "../../state/environments";
import { useWorkspaceState } from "../../state/workspace";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { BoardCard } from "./BoardCard";
import { BoardColumnsPager } from "./BoardColumnsPager";
import { BoardColumnsWide } from "./BoardColumnsWide";
import { useBoardItemChanges, type BoardChangeFailure } from "./useBoardItemChanges";

const WIDE_BOARD_MIN_WIDTH = 600;

const OTHER_OWNER = "other-owner";
const NO_MOVES: ReadonlyMap<string, string> = new Map();
const STATUS_ACTION = "status:";
const ITERATION_ACTION = "iteration:";
const REMOVE_ITERATION = "remove-iteration";
const today = () => new Date().toISOString().slice(0, 10);

/** The Boards tab: one GitHub Projects board of the first connected environment that serves them. */
export function BoardsScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const bottomClearance = useWorkspaceTabControls()?.bottomClearance ?? 0;
  const { environments } = useWorkspaceState();
  const { environments: presented } = useEnvironments();
  const labelOf = (environmentId: string) =>
    presented.find((candidate) => candidate.environmentId === environmentId)?.label ??
    environmentId;
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const projects = useProjects();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const saved = AsyncResult.isSuccess(preferences)
    ? preferences.value.projectBoardSelection
    : undefined;

  const capable = environments.filter(
    (environment) =>
      environment.connectionState === "connected" &&
      configs.get(environment.environmentId)?.environment.capabilities.projectBoards === true,
  );
  const environment =
    capable.find((candidate) => candidate.environmentId === saved?.environmentId) ?? capable[0];
  const environmentId = environment?.environmentId ?? null;
  const knownOwners = githubOwnersOf(
    projects.filter((project) => project.environmentId === environmentId),
  );
  const owner = saved?.owner ?? knownOwners[0];

  const boardsQuery = useEnvironmentQuery(
    environmentId !== null && owner !== undefined
      ? projectBoardEnvironment.list({ environmentId, input: { owner } })
      : null,
  );
  const openBoards = (boardsQuery.data ?? []).filter((board) => !board.closed);
  const number =
    saved?.owner === owner &&
    saved?.number !== undefined &&
    openBoards.some((candidate) => candidate.number === saved.number)
      ? saved.number
      : openBoards.length === 1
        ? openBoards[0]!.number
        : undefined;
  const boardAtom =
    environmentId !== null && owner !== undefined && number !== undefined
      ? projectBoardEnvironment.board({ environmentId, input: boardInput({ owner, number }) })
      : null;
  const boardQuery = useEnvironmentQuery(boardAtom);
  const pull = usePullToRefresh(boardAtom);
  const board = boardQuery.data;
  const iteration = saved?.number === number ? saved?.iteration : undefined;

  const select = (selection: ProjectBoardSelection) =>
    void savePreferences({
      projectBoardSelection: {
        ...(environmentId === null ? {} : { environmentId }),
        ...selection,
      },
    });
  const askOwner = () =>
    showTextInputDialog({
      title: gt`Open another owner's projects`,
      placeholder: gt`Organization or user`,
      initialValue: "",
      confirmText: gt({ context: "load the projects an owner has" })`Open`,
      onConfirm: (value) => {
        const typed = value.trim();
        if (typed) select({ owner: typed });
      },
    });
  const openItem = (item: ProjectBoardItem) => {
    if (environmentId === null) return;
    const target = boardItemTarget(item, environmentId, projects);
    if (target === null) return;
    if (target.kind === "external") {
      void tryOpenExternalUrl(target.url);
    } else if (target.kind === "issue") {
      navigation.dispatch(
        StackActions.push("Issue", {
          environmentId,
          projectId: target.projectId,
          tracker: target.tracker,
          ...(target.host === undefined ? {} : { host: target.host }),
          scope: target.scope,
          issueKey: target.key,
        }),
      );
    } else {
      navigation.dispatch(
        StackActions.push("PullRequest", {
          environmentId,
          projectId: target.projectId,
          repository: target.repository,
          number: target.number,
          ...(target.host === undefined ? {} : { host: target.host }),
        }),
      );
    }
  };

  const ownerChoices = [...new Set([...(owner === undefined ? [] : [owner]), ...knownOwners])];
  const filters = (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="grow-0"
      style={{ overflow: "visible" }}
      contentContainerClassName="gap-2 px-4 pb-2 pt-3"
    >
      {capable.length > 1 && environment !== undefined ? (
        <ListFilterMenu
          label={labelOf(environment.environmentId)}
          accessibilityLabel={gt`Environment`}
          actions={capable.map((candidate) => ({
            id: candidate.environmentId,
            title: labelOf(candidate.environmentId),
            state: candidate.environmentId === environmentId ? "on" : "off",
          }))}
          onSelect={(id) => void savePreferences({ projectBoardSelection: { environmentId: id } })}
        />
      ) : null}
      {environmentId === null ? null : (
        <ListFilterMenu
          label={owner ?? gt`Owner`}
          accessibilityLabel={gt`Organization or user`}
          actions={[
            ...ownerChoices.map((candidate) => ({
              id: `owner:${candidate}`,
              title: candidate,
              state: candidate === owner ? ("on" as const) : ("off" as const),
            })),
            { id: OTHER_OWNER, title: gt`Other owner…` },
          ]}
          onSelect={(id) =>
            id === OTHER_OWNER ? askOwner() : select({ owner: id.slice("owner:".length) })
          }
        />
      )}
      {openBoards.length > 0 ? (
        <ListFilterMenu
          label={
            openBoards.find((candidate) => candidate.number === number)?.title ??
            gt`Choose a project`
          }
          accessibilityLabel={gt`Project`}
          actions={openBoards.map((candidate) => ({
            id: String(candidate.number),
            title: candidate.title,
            state: candidate.number === number ? "on" : "off",
          }))}
          onSelect={(id) => select({ owner, number: Number(id) })}
        />
      ) : null}
      {board !== null ? (
        <IterationMenu
          board={board}
          value={iteration}
          onChange={(next) => select({ owner, number, iteration: next })}
        />
      ) : null}
    </ScrollView>
  );

  const body: ReactNode =
    environmentId === null ? (
      <EmptyState
        variant="plain"
        title={gt`GitHub Projects are unavailable`}
        detail={gt`No connected environment supports GitHub Projects. Update its T3 Code server.`}
      />
    ) : owner === undefined ? (
      <EmptyState
        variant="plain"
        title={gt`Choose an owner`}
        detail={gt`Enter the GitHub organization or user that owns your project.`}
        actionLabel={gt`Enter owner`}
        onAction={askOwner}
      />
    ) : boardsQuery.error !== null && boardsQuery.data === null ? (
      <EmptyState
        variant="plain"
        title={gt`Could not read this owner's projects`}
        detail={boardsQuery.error}
        actionLabel={gt`Try again`}
        onAction={boardsQuery.refresh}
      />
    ) : number === undefined ? (
      boardsQuery.data === null ? (
        <Loading />
      ) : (
        <EmptyState
          variant="plain"
          title={openBoards.length === 0 ? gt`No open projects` : gt`Choose a project`}
          detail={
            openBoards.length === 0
              ? gt`${{ owner }} has no open projects you can read.`
              : gt`Pick one of ${{ owner }}'s projects above.`
          }
        />
      )
    ) : board === null ? (
      boardQuery.error !== null && !boardQuery.isPending ? (
        <EmptyState
          variant="plain"
          title={gt`Could not load this project`}
          detail={boardQuery.error}
          actionLabel={gt`Try again`}
          onAction={boardQuery.refresh}
        />
      ) : (
        <Loading />
      )
    ) : (
      <BoardBody
        key={`${environmentId}:${owner}:${board.number}`}
        environmentId={environmentId}
        owner={owner}
        board={board}
        iteration={iteration}
        refreshing={pull.refreshing}
        onRefresh={() => void pull.onRefresh()}
        onOpenItem={openItem}
        bottomInset={Math.max(insets.bottom, bottomClearance) + 16}
      />
    );

  return (
    <SettingsScreen
      title={gt({ context: "screen title, GitHub Projects boards" })`Boards`}
      workspaceRoot
      refresh={
        board === null
          ? undefined
          : { accessibilityLabel: gt`Refresh board`, onPress: () => void pull.onRefresh() }
      }
    >
      {headerOnly ? null : (
        <View className="flex-1">
          {filters}
          {body}
        </View>
      )}
    </SettingsScreen>
  );
}

function Loading() {
  return (
    <View className="items-center py-10">
      <AppActivityIndicator />
    </View>
  );
}

function IterationMenu(props: {
  readonly board: ProjectBoard;
  readonly value: string | undefined;
  readonly onChange: (iteration: string) => void;
}) {
  const gt = useGT();
  const field = iterationFieldOf(props.board);
  if (field === null) return null;
  const shown = shownIteration(field, props.value, today());
  const current = currentIteration(field.iterations, today());
  return (
    <ListFilterMenu
      label={shown?.title ?? gt`All iterations`}
      accessibilityLabel={gt`Iteration`}
      selectionIcon="calendar.badge.clock"
      actions={[
        {
          id: ALL_ITERATIONS,
          title: gt`All iterations`,
          state: shown === null ? "on" : "off",
        },
        ...[...field.iterations].reverse().map((iteration) => ({
          id: iteration.id,
          title: iteration.title,
          subtitle: iteration.id === current?.id ? gt`Current` : iteration.startDate,
          state: iteration.id === shown?.id ? ("on" as const) : ("off" as const),
        })),
      ]}
      onSelect={props.onChange}
    />
  );
}

/** The columns of one board; the place a layout for wide windows is chosen. */
function BoardBody(props: {
  readonly environmentId: EnvironmentId;
  readonly owner: string;
  readonly board: ProjectBoard;
  readonly iteration: string | undefined;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onOpenItem: (item: ProjectBoardItem) => void;
  readonly bottomInset: number;
}) {
  const gt = useGT();
  const [width, setWidth] = useState(0);
  const changes = useBoardItemChanges(props);
  const status = statusFieldOf(props.board);
  if (status === null) {
    return (
      <EmptyState
        variant="plain"
        title={gt`No columns`}
        detail={gt`This project has no single-select field to use as board columns.`}
      />
    );
  }
  const iterationField = iterationFieldOf(props.board);
  const shown = shownIteration(iterationField, props.iteration, today());
  const items = itemsInIteration(
    withPendingChanges(props.board.items, changes.pending),
    iterationField,
    shown,
  );
  const columns = boardColumns(status, items, NO_MOVES);
  const menuActions = (item: ProjectBoardItem): MenuProps["actions"] => {
    const inStatus = boardItemStatus(status, item);
    const iterationValue = iterationField === null ? undefined : item.values[iterationField.id];
    const inIteration = iterationValue?._tag === "iteration" ? iterationValue.iterationId : null;
    return [
      {
        id: "move",
        title: gt`Move to…`,
        subactions: status.options.map((option) => ({
          id: `${STATUS_ACTION}${option.id}`,
          title: option.name,
          state: option.id === inStatus ? ("on" as const) : ("off" as const),
        })),
      },
      ...(iterationField === null
        ? []
        : [
            {
              id: "iteration",
              title: gt`Iteration…`,
              subactions: [
                ...iterationField.iterations
                  .filter((iteration) => !iteration.completed || iteration.id === inIteration)
                  .map((iteration) => ({
                    id: `${ITERATION_ACTION}${iteration.id}`,
                    title: iteration.title,
                    state: iteration.id === inIteration ? ("on" as const) : ("off" as const),
                  })),
                ...(inIteration === null
                  ? []
                  : [{ id: REMOVE_ITERATION, title: gt`Remove from iteration` }]),
              ],
            },
          ]),
    ];
  };
  const onMenuAction = (item: ProjectBoardItem, id: string) => {
    if (id.startsWith(STATUS_ACTION)) {
      const optionId = id.slice(STATUS_ACTION.length);
      if (optionId === boardItemStatus(status, item)) return;
      changes.change(
        item,
        status,
        { _tag: "single-select", optionId },
        gt`The card could not be moved`,
      );
    } else if (iterationField !== null && id.startsWith(ITERATION_ACTION)) {
      const iterationId = id.slice(ITERATION_ACTION.length);
      const value = item.values[iterationField.id];
      if (value?._tag === "iteration" && value.iterationId === iterationId) return;
      changes.change(
        item,
        iterationField,
        { _tag: "iteration", iterationId },
        gt`The iteration could not be changed`,
      );
    } else if (iterationField !== null && id === REMOVE_ITERATION) {
      changes.change(item, iterationField, null, gt`The iteration could not be changed`);
    }
  };
  // The board's own width, not the window's, so a sidebar beside it keeps the paged layout.
  const Layout = width >= WIDE_BOARD_MIN_WIDTH ? BoardColumnsWide : BoardColumnsPager;
  return (
    <View className="flex-1" onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {width === 0 ? null : (
        <Layout
          columns={columns}
          renderCard={(item) => (
            <BoardCard
              item={item}
              onOpen={props.onOpenItem}
              menu={
                changes.canChange
                  ? { actions: menuActions(item), onAction: onMenuAction }
                  : undefined
              }
            />
          )}
          refreshing={props.refreshing}
          onRefresh={props.onRefresh}
          bottomInset={props.bottomInset}
          footer={
            props.board.truncated ? (
              <Text className="px-4 pt-2 text-center text-xs text-foreground-muted">
                {gt`This project has more items than the board shows.`}
              </Text>
            ) : null
          }
        />
      )}
      {changes.failure === null ? null : (
        <FailureToast
          failure={changes.failure}
          onDismiss={changes.dismissFailure}
          bottom={props.bottomInset}
        />
      )}
    </View>
  );
}

function FailureToast(props: {
  readonly failure: BoardChangeFailure;
  readonly onDismiss: () => void;
  readonly bottom: number;
}) {
  const { failure, onDismiss } = props;
  return (
    <View className="absolute inset-x-4 z-50" style={{ bottom: props.bottom }}>
      <Toast
        key={`${failure.title}:${failure.detail}`}
        message={failure.title}
        description={failure.detail}
        tone="danger"
        dismissMode="swipe"
        onDismiss={onDismiss}
      />
    </View>
  );
}
