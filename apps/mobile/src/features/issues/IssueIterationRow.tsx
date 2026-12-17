import { useAtomValue } from "@effect/atom-react";
import { iterationFieldOf } from "@t3tools/client-runtime/project-board-logic";
import { boardInput, membershipInput } from "@t3tools/client-runtime/state/project-boards";
import {
  currentIteration,
  type EnvironmentId,
  type ProjectBoardMembership,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { projectBoardEnvironment } from "../../state/project-boards";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { usePullRequestConnected } from "../pull-requests/usePullRequestConnected";
import { issueCommandError } from "./issuePresentation";

interface IssueOnBoards {
  readonly environmentId: EnvironmentId;
  readonly host: string | undefined;
  /** `owner/name`. */
  readonly repository: string;
  readonly number: number;
}

const REMOVE = "remove";
const today = () => new Date().toISOString().slice(0, 10);

/** The GitHub Projects this issue is on and the iteration it is in on each. */
export function IssueIterationRow({ issue }: { readonly issue: IssueOnBoards }) {
  const connected = usePullRequestConnected(issue.environmentId);
  const canWrite = useAtomValue(
    projectBoardEnvironment.updateItem.permissionAtom(issue.environmentId),
  );
  const memberships = useEnvironmentQuery(
    projectBoardEnvironment.memberships({
      environmentId: issue.environmentId,
      input: membershipInput(issue),
    }),
  );
  const [error, setError] = useState<string | null>(null);
  return (
    <View className="gap-1">
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className="text-xs text-foreground-muted">
          <T>Iteration</T>
        </Text>
        {memberships.data === null ? (
          <Text className="text-xs text-foreground-muted">
            {memberships.error === null ? (
              "…"
            ) : (
              <T context="project boards unreadable">unavailable</T>
            )}
          </Text>
        ) : memberships.data.length === 0 ? (
          <Text className="text-xs text-foreground-muted">
            <T context="on no project">none</T>
          </Text>
        ) : (
          memberships.data.map((membership) => (
            <MembershipIteration
              key={`${membership.board.owner.toLowerCase()}/${membership.board.number}`}
              issue={issue}
              membership={membership}
              allowed={connected && canWrite}
              onError={setError}
            />
          ))
        )}
      </View>
      {error ? (
        <Text selectable className="text-xs text-danger-foreground">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function MembershipIteration(props: {
  readonly issue: IssueOnBoards;
  readonly membership: ProjectBoardMembership;
  readonly allowed: boolean;
  readonly onError: (error: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { issue, membership } = props;
  const { board } = membership;
  const ref = { host: issue.host, owner: board.owner, number: board.number };
  const fields = useEnvironmentQuery(
    projectBoardEnvironment.board({
      environmentId: issue.environmentId,
      input: boardInput(ref, true),
    }),
  );
  const updateItem = useAtomCommand(projectBoardEnvironment.updateItem, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const field = fields.data === null ? null : iterationFieldOf(fields.data);
  const value = field === null ? undefined : membership.values[field.id];
  const selected = value?._tag === "iteration" ? value.iterationId : null;
  const iteration = field?.iterations.find((candidate) => candidate.id === selected);
  const choices = field?.iterations.filter((candidate) => !candidate.completed) ?? [];
  const editable = props.allowed && field !== null && !busy;
  const choose = async (iterationId: string | null) => {
    if (field === null) return;
    setBusy(true);
    props.onError(null);
    const failure = issueCommandError(
      await updateItem({
        environmentId: issue.environmentId,
        input: {
          ...boardInput(ref),
          target: { repository: issue.repository, number: issue.number },
          changes: [{ field: field.id, value: iterationId }],
        },
      }),
      m,
    );
    setBusy(false);
    props.onError(failure);
  };
  const shown = iteration?.title ?? gt({ context: "no iteration" })`No iteration`;
  const trigger = (
    <Pressable
      accessibilityRole={editable ? "button" : undefined}
      accessibilityLabel={gt`Iteration on ${{ board: board.title }}, ${{ iteration: shown }}`}
      disabled={!editable}
      className="max-w-full min-h-8 flex-row items-center gap-1 active:opacity-70"
    >
      <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
        {board.title} ·
      </Text>
      <Text className="text-xs font-t3-medium" numberOfLines={1}>
        {shown}
      </Text>
      {editable ? (
        <SymbolView name="chevron.down" size={9} tintColorClassName="accent-icon-muted" />
      ) : null}
    </Pressable>
  );
  if (!editable) return trigger;
  const current = currentIteration(field.iterations, today());
  return (
    <View className="self-start">
      <Menu
        title={gt`Set iteration`}
        actions={[
          ...choices.map((candidate) => ({
            id: candidate.id,
            title: candidate.title,
            subtitle: candidate.id === current?.id ? gt`Current` : candidate.startDate,
            state: candidate.id === selected ? ("on" as const) : ("off" as const),
          })),
          ...(selected === null
            ? []
            : [
                {
                  id: REMOVE,
                  title: gt`Remove from iteration`,
                  attributes: { destructive: true },
                },
              ]),
        ]}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === REMOVE) void choose(null);
          else if (
            nativeEvent.event !== selected &&
            choices.some((candidate) => candidate.id === nativeEvent.event)
          )
            void choose(nativeEvent.event);
        }}
      >
        {trigger}
      </Menu>
    </View>
  );
}
