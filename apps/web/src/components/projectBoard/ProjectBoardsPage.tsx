import {
  DndContext,
  KeyboardCode,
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
  type IssueTrackerKind,
  type ProjectBoard,
  type ProjectBoardField,
  type ProjectBoardItem,
  type ProjectId,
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
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from "react";

import { RightPanelTabs, type RightPanelTabsHandle } from "~/components/RightPanelTabs";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { PanelLayoutControls } from "~/components/chat/PanelLayoutControls";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "~/components/chat/composerFocusRedirect";
import {
  loadIssueDetailPanel,
  loadPullRequestDetailPanel,
  preloadIssueDetailPanel,
  preloadPullRequestDetailPanel,
} from "~/components/chat/rightPanelSurfacePreload";
import { IssueDetailGhost } from "~/components/issue/IssueDetailGhost";
import { issuePanelReference } from "~/components/issue/useIssueIntentPrefetch";
import { PullRequestDetailGhost } from "~/components/pullRequest/PullRequestGhosts";
import { PullRequestMarkdownPanelContext } from "~/components/pullRequest/PullRequestMarkdown";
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
import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { useActiveCopyReferenceReader } from "~/hooks/useActiveCopyReferenceTarget";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { copyActiveReference } from "~/lib/copyThreadReference";
import { isRightPanelShortcutBlockedByContextMenu } from "~/shortcuts/rightPanelShortcuts";
import { trackRequiredChunkLoad } from "~/lib/chunkReloadGuard";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { usePanelAnimationSettings, usePanelPresence } from "~/panelAnimations";
import {
  BOARDS_PANEL_REF,
  selectActiveRightPanelSurface,
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { useEnvironments } from "~/state/environments";
import { environmentProjects } from "~/state/projects";
import { projectBoardEnvironment } from "~/state/projectBoards";
import { useEnvironmentQuery } from "~/state/query";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  boardItemIssueGhost,
  boardItemPanelTarget,
  boardItemShownBy,
  boardSelectionPanelTarget,
  type BoardItemPanelTarget,
} from "./boardItemPanel.logic";

import {
  ALL_ITERATIONS,
  boardColumns,
  boardSearchSelectionFor,
  boardSelectionOf,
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

const IssueDetailPanel = lazy(() => trackRequiredChunkLoad(loadIssueDetailPanel));
const PullRequestDetailPanel = lazy(() => trackRequiredChunkLoad(loadPullRequestDetailPanel));

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_RECORD = {} as const;
const EMPTY_MAP = new Map<string, string>();

function getShortcutContext() {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

type OpenEvent = MouseEvent | ReactKeyboardEvent;

/** Plain clicks open the panel; modified ones keep their browser meaning, as links do. */
const isModifiedClick = (event: OpenEvent) =>
  event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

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

  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const openLink = useOpenLink(null);
  // One panel for the page, kept across owners, boards and iterations.
  const rightPanelRef = environmentId === null ? null : BOARDS_PANEL_REF;
  const rightPanelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, rightPanelRef),
  );
  const selectedSurface = useRightPanelStore((state) =>
    selectSelectedRightPanelSurface(state.byThreadKey, rightPanelRef),
  );
  const panelSurface =
    selectedSurface?.kind === "issue" || selectedSurface?.kind === "pull-request"
      ? selectedSurface
      : null;
  const { active: panelAnimationsActive, durationMs } = usePanelAnimationSettings();
  const presenceValue = { activeSurface: panelSurface, surfaces: rightPanelState.surfaces };
  const presence = usePanelPresence(
    rightPanelState.isOpen && panelSurface !== null,
    presenceValue,
    panelAnimationsActive,
    rightPanelRef?.threadId ?? null,
    durationMs,
  );
  const renderedSurface = presence.value?.activeSurface ?? null;
  const panelEnvironmentId =
    (renderedSurface?.environmentId as EnvironmentId | undefined) ?? environmentId;
  const shownSurface = rightPanelState.isOpen ? panelSurface : null;
  const ghostItem =
    renderedSurface?.kind === "issue" && board !== null && environmentId !== null
      ? board.items.find((item) => boardItemShownBy(item, environmentId, renderedSurface))
      : undefined;
  const issueGhost =
    ghostItem !== undefined && renderedSurface?.kind === "issue"
      ? boardItemIssueGhost(ghostItem, renderedSurface)
      : null;

  // Pushed, not replaced, so Back hides a tab the way it does on the Issues page.
  const selectSurfaceInUrl = (surface: RightPanelSurface | null) =>
    void navigate({
      search: (previous) => ({ ...previous, ...boardSearchSelectionFor(surface) }),
    });
  const selectActiveSurfaceInUrl = () => {
    if (rightPanelRef === null) return;
    selectSurfaceInUrl(
      selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, rightPanelRef),
    );
  };
  const openSurface = (
    target: Exclude<BoardItemPanelTarget, { kind: "external" }>,
    options: { readonly syncUrl: boolean },
  ) => {
    if (rightPanelRef === null) return;
    const store = useRightPanelStore.getState();
    if (target.kind === "issue") store.openIssue(rightPanelRef, target.issue);
    else store.openPullRequest(rightPanelRef, target.pullRequest);
    if (options.syncUrl) selectActiveSurfaceInUrl();
  };
  const openItem = (item: ProjectBoardItem, event: OpenEvent) => {
    if (environmentId === null) return;
    const target = boardItemPanelTarget(item, environmentId, projects);
    if (target === null) return;
    if (target.kind === "external" || isModifiedClick(event)) {
      void openLink(target.url, { event }).catch(console.error);
      return;
    }
    openSurface(target, { syncUrl: true });
  };

  // A board link names its tab by repository and number; projects lend the access to read it.
  const urlSelection = boardSelectionOf(search);
  const urlTarget =
    urlSelection === null || environmentId === null
      ? null
      : boardSelectionPanelTarget(urlSelection, environmentId, projects);
  const urlSurfaceTarget = urlTarget?.kind === "external" ? null : urlTarget;
  const urlSurfaceKey = urlSurfaceTarget === null ? null : JSON.stringify(urlSurfaceTarget);
  const openUrlSurface = useEffectEvent(() => {
    if (urlSurfaceTarget !== null) openSurface(urlSurfaceTarget, { syncUrl: false });
  });
  const urlNamedSurfaceRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the URL-linked item into the right panel store once projects can resolve it, hiding it when history clears the selection
  useEffect(() => {
    const wasNamed = urlNamedSurfaceRef.current;
    urlNamedSurfaceRef.current = false;
    if (rightPanelRef === null) return;
    if (urlSurfaceKey === null) {
      // Back past the first selection hides the panel and keeps its tabs.
      if (wasNamed) useRightPanelStore.getState().close(rightPanelRef);
      return;
    }
    urlNamedSurfaceRef.current = true;
    openUrlSurface();
  }, [rightPanelRef, urlSurfaceKey]);

  const closeSurfaces = (surfaces: readonly RightPanelSurface[]) => {
    if (rightPanelRef === null) return;
    useRightPanelStore.getState().closeSurfaces(
      rightPanelRef,
      surfaces.map((surface) => surface.id),
    );
    selectActiveSurfaceInUrl();
  };
  const toggleRightPanel = () => {
    if (rightPanelRef === null) return;
    if (rightPanelState.isOpen) {
      useRightPanelStore.getState().close(rightPanelRef);
      selectSurfaceInUrl(null);
      return;
    }
    if (panelSurface === null) return;
    useRightPanelStore.getState().show(rightPanelRef);
    selectSurfaceInUrl(panelSurface);
  };

  const readActiveCopyTarget = useActiveCopyReferenceReader({
    panelRef: rightPanelRef,
    fallbackEnvironmentId: panelEnvironmentId,
    fallbackIssueUrl: ghostItem?.url ?? null,
    thread: null,
  });

  const rightPanelTabsRef = useRef<RightPanelTabsHandle>(null);
  const onRightPanelKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || isCommandPaletteOpen() || panelSurface === null) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: { ...getShortcutContext(), rightPanelOpen: rightPanelState.isOpen },
    });
    if (command === "thread.copyReference") {
      const target = readActiveCopyTarget();
      if (target === null) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) void copyActiveReference(target, { notifySuccess: true });
      return;
    }
    if (command === "rightPanel.close" && !rightPanelState.isOpen) return;
    if (command !== "rightPanel.toggle" && command !== "rightPanel.close") return;
    if (isRightPanelShortcutBlockedByContextMenu(command)) return;
    if (document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (command === "rightPanel.close") {
      if (!rightPanelTabsRef.current?.closeSelectedTabs()) closeSurfaces([panelSurface]);
    } else toggleRightPanel();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document right panel shortcut
  useEffect(() => {
    document.addEventListener("keydown", onRightPanelKeyDown);
    return () => document.removeEventListener("keydown", onRightPanelKeyDown);
  }, []);

  return (
    <SidebarInset
      {...workspaceAreaProps("boards", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={!rightPanelState.isOpen}
            className="relative bg-background"
          >
            <WorkspaceBreadcrumb ariaLabel={gt`Boards breadcrumb`}>
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">
                  <T context="page title, GitHub Projects boards">Boards</T>
                </h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <div className="min-w-0 flex-1" />
            <div
              className="flex items-center gap-1 [-webkit-app-region:no-drag]"
              data-workspace-titlebar-controls
            >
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
              <PanelLayoutControls
                showTerminalControl={false}
                showThreadPanelControl={false}
                terminalAvailable={false}
                terminalOpen={false}
                terminalShortcutLabel={null}
                threadPanelOpen={false}
                threadPanelPresentation="inline"
                threadPanelShortcutLabel={null}
                onToggleThreadPanel={() => undefined}
                rightPanelAvailable={panelSurface !== null}
                rightPanelOpen={rightPanelState.isOpen}
                rightPanelShortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggle")}
                rightPanelUnavailableLabel={gt`Open a card first`}
                onToggleTerminal={() => undefined}
                onToggleRightPanel={toggleRightPanel}
              />
            </div>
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
                shownSurface={shownSurface}
                onOpenItem={openItem}
              />
            )}
          </div>
        </div>

        {presence.present &&
        renderedSurface &&
        panelEnvironmentId !== null &&
        rightPanelRef !== null ? (
          <RightPanelTabs
            ref={rightPanelTabsRef}
            mode="inline"
            open={rightPanelState.isOpen}
            keybindings={keybindings}
            getShortcutContext={getShortcutContext}
            widthStorageKey="t3code:board-panel-width"
            defaultWidth={
              typeof window === "undefined"
                ? 640
                : Math.min(640, Math.floor(window.innerWidth * 0.45))
            }
            surfaces={presence.value?.surfaces ?? []}
            environmentId={panelEnvironmentId}
            activeSurfaceId={renderedSurface.id}
            pendingSurfaceIds={EMPTY_SET}
            previewSessions={EMPTY_RECORD}
            desktopByTabId={EMPTY_RECORD}
            terminalLabelsById={EMPTY_MAP}
            onActivate={(surface) => {
              useRightPanelStore.getState().activateSurface(rightPanelRef, surface.id);
              selectSurfaceInUrl(surface);
            }}
            onCloseSurface={(surface) => closeSurfaces([surface])}
            onCloseSelectedSurfaces={closeSurfaces}
            onCloseOtherSurfaces={(surface) => {
              useRightPanelStore.getState().closeOtherSurfaces(rightPanelRef, surface.id);
              selectSurfaceInUrl(surface);
            }}
            onCloseSurfacesToRight={(surface) => {
              useRightPanelStore.getState().closeSurfacesToRight(rightPanelRef, surface.id);
              selectActiveSurfaceInUrl();
            }}
            onCloseAllSurfaces={() => {
              useRightPanelStore.getState().closeAllSurfaces(rightPanelRef);
              selectSurfaceInUrl(null);
            }}
            onMoveSurfaces={(surfaceIds, targetId) =>
              useRightPanelStore.getState().moveSurfaces(rightPanelRef, surfaceIds, targetId)
            }
            onCopyFilePath={() => undefined}
            onAddBrowser={() => undefined}
            onAddBrowserInProfile={() => undefined}
            onAddTerminal={() => undefined}
            onAddDiff={() => undefined}
            onAddFiles={() => undefined}
            onAddPullRequest={() => undefined}
            onAddPullRequests={() => undefined}
            onAddDevice={() => undefined}
            browserAvailable={false}
            terminalAvailable={false}
            diffAvailable={false}
            filesAvailable={false}
            pullRequestAvailable={false}
            pullRequestsAvailable={false}
            deviceAvailable={false}
          >
            <PullRequestMarkdownPanelContext value={rightPanelRef}>
              {renderedSurface.kind === "issue" ? (
                <Suspense fallback={<IssueDetailGhost seed={issueGhost} />}>
                  <IssueDetailPanel
                    key={`${panelEnvironmentId}:${renderedSurface.id}`}
                    environmentId={panelEnvironmentId}
                    listEntry={issueGhost}
                    reference={issuePanelReference({
                      projectId: renderedSurface.projectId as ProjectId,
                      tracker: renderedSurface.tracker as IssueTrackerKind,
                      host: renderedSurface.host,
                      scope: renderedSurface.scope,
                      key: renderedSurface.key,
                    })}
                    onSelectPullRequest={(reference) => {
                      useRightPanelStore.getState().openPullRequest(rightPanelRef, {
                        projectId: reference.projectId,
                        repository: reference.repository,
                        number: reference.number,
                        ...(reference.host === undefined ? {} : { host: reference.host }),
                        environmentId: panelEnvironmentId,
                      });
                      selectActiveSurfaceInUrl();
                    }}
                    onSelectIssue={({ host, ...reference }) => {
                      useRightPanelStore.getState().openIssue(rightPanelRef, {
                        ...reference,
                        ...(host === undefined ? {} : { host }),
                        environmentId: panelEnvironmentId,
                      });
                      selectActiveSurfaceInUrl();
                    }}
                  />
                </Suspense>
              ) : (
                <Suspense fallback={<PullRequestDetailGhost />}>
                  <PullRequestDetailPanel
                    key={renderedSurface.id}
                    getShortcutContext={getShortcutContext}
                    shortcutsEnabled={panelSurface?.id === renderedSurface.id}
                    environmentId={panelEnvironmentId}
                    reference={{
                      projectId: renderedSurface.projectId as ProjectId,
                      repository: renderedSurface.repository,
                      number: renderedSurface.number,
                      ...(renderedSurface.host ? { host: renderedSurface.host } : {}),
                    }}
                  />
                </Suspense>
              )}
            </PullRequestMarkdownPanelContext>
          </RightPanelTabs>
        ) : null}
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

export function BoardColumns({
  environmentId,
  owner,
  board,
  iteration,
  shownSurface,
  onOpenItem,
}: {
  environmentId: EnvironmentId;
  owner: string;
  board: ProjectBoard;
  iteration: string | undefined;
  /** The panel tab showing, whose card is highlighted. */
  shownSurface: RightPanelSurface | null;
  onOpenItem: (item: ProjectBoardItem, event: OpenEvent) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const updateItem = useAtomCommand(projectBoardEnvironment.updateItem, { reportFailure: false });
  // Moves shown before the refreshed board arrives; dropped when the move fails.
  const [moved, setMoved] = useState<ReadonlyMap<string, string>>(new Map());
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    // Enter opens the focused card, so only Space picks it up.
    useSensor(KeyboardSensor, { keyboardCodes: BOARD_KEYBOARD_CODES }),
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
          draggable: gt`Press Enter to open a card's details. To pick up a card, press Space. Use the arrow keys to move it to another column, Space or Enter to drop it, and Escape to cancel.`,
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
                shown={boardItemShownBy(item, environmentId, shownSurface)}
                onOpen={(event) => onOpenItem(item, event)}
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

const BOARD_KEYBOARD_CODES = {
  start: [KeyboardCode.Space],
  cancel: [KeyboardCode.Esc],
  end: [KeyboardCode.Space, KeyboardCode.Enter, KeyboardCode.Tab],
};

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
  shown,
  onOpen,
  iterationField,
  onIteration,
}: {
  item: ProjectBoardItem;
  shown: boolean;
  onOpen: (event: OpenEvent) => void;
  iterationField: IterationField | null;
  onIteration: (iterationId: string | null) => void;
}) {
  const gt = useGT();
  const openLink = useOpenLink(null);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: item.id,
  });
  const cardRef = useRef<HTMLElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the card the panel now shows into view, since the panel narrows the board
  useEffect(() => {
    if (shown) cardRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [shown]);
  const iterationValue = iterationField === null ? undefined : item.values[iterationField.id];
  const iterationId = iterationValue?._tag === "iteration" ? iterationValue.iterationId : null;
  const preload =
    item.kind === "issue"
      ? preloadIssueDetailPanel
      : item.kind === "pull-request"
        ? preloadPullRequestDetailPanel
        : undefined;
  return (
    <article
      ref={(node) => {
        cardRef.current = node;
        setNodeRef(node);
      }}
      {...attributes}
      {...listeners}
      aria-current={shown ? "true" : undefined}
      onPointerEnter={preload}
      onFocus={preload}
      onClick={(event) => {
        // dnd-kit swallows the click that ends a drag; the card's own buttons and menus act alone.
        if (event.button !== 0 || event.defaultPrevented) return;
        const target = event.target;
        if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
        if (target.closest("button, a") !== null) return;
        onOpen(event);
      }}
      onKeyDown={(event) => {
        listeners?.onKeyDown?.(event);
        // Enter during a keyboard drag drops the card; the card's own buttons keep their Enter.
        if (event.key !== "Enter" || event.defaultPrevented || isDragging) return;
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onOpen(event);
      }}
      style={
        transform === null
          ? undefined
          : { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
      }
      className={cn(
        "flex cursor-grab flex-col gap-1.5 rounded-md border bg-background p-2 text-sm shadow-xs",
        shown && "border-primary/60 bg-accent/40",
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
