import type { ProjectBoardItem } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import type { MenuProps } from "../../components/ui/Menu.types";
import { issueStatus } from "../issues/issuePresentation";
import { ListRowLabel } from "../pull-requests/PullRequestListRow";
import { PullRequestAvatar } from "../pull-requests/PullRequestPresentation";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";

function useItemGlyph(item: ProjectBoardItem): {
  readonly icon: AppSymbolName;
  readonly tint: string;
} {
  const m = useMessages();
  if (item.kind === "pull-request" && item.state !== undefined) {
    return pullRequestStatus({ state: item.state, isDraft: false }, m);
  }
  if (item.kind === "issue") {
    return issueStatus(
      item.state === "open"
        ? { category: "open", name: "open" }
        : { category: "closed", name: item.state ?? "closed" },
    );
  }
  return { icon: "doc.text", tint: "accent-icon-muted" };
}

/** One board item: its type, title, repository and number, up to three labels and its people. */
export const BoardCard = memo(function BoardCard(props: {
  readonly item: ProjectBoardItem;
  readonly onOpen: (item: ProjectBoardItem) => void;
  /** The card's menu, left out when the item cannot be changed. */
  readonly menu?: {
    readonly actions: MenuProps["actions"];
    readonly onAction: (item: ProjectBoardItem, id: string) => void;
  };
}) {
  const gt = useGT();
  const { item } = props;
  const glyph = useItemGlyph(item);
  const title = item.title || gt`Untitled`;
  const reference =
    item.repository !== undefined && item.number !== undefined
      ? `${item.repository.split("/")[1] ?? item.repository}#${item.number}`
      : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, reference].filter(Boolean).join(", ")}
      onPress={() => props.onOpen(item)}
      className="gap-2 rounded-xl border border-border-subtle bg-card p-3 active:bg-row-hover"
    >
      <View className="flex-row items-start gap-2">
        <View className="pt-0.5">
          <SymbolView name={glyph.icon} size={16} tintColorClassName={glyph.tint} />
        </View>
        <Text
          className="min-w-0 flex-1 font-t3-medium text-base leading-5 text-foreground"
          numberOfLines={3}
        >
          {title}
        </Text>
        {props.menu === undefined ? null : (
          <Menu
            title={title}
            accessibilityLabel={gt`Change ${{ title }}`}
            actions={props.menu.actions}
            onPressAction={({ nativeEvent }) => props.menu?.onAction(item, nativeEvent.event)}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Change ${{ title }}`}
              hitSlop={10}
              className="-my-0.5"
            >
              <SymbolView name="ellipsis.circle" size={18} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </Menu>
        )}
      </View>
      {reference !== null || item.labels.length > 0 || item.assignees.length > 0 ? (
        <View className="flex-row items-center gap-1.5">
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1">
            {reference === null ? null : (
              <Text className="text-xs tabular-nums text-foreground-muted" numberOfLines={1}>
                {reference}
              </Text>
            )}
            {item.labels.slice(0, 3).map((label) => (
              <ListRowLabel key={label.name} label={label} textClassName="text-foreground-muted" />
            ))}
          </View>
          {item.assignees.length > 0 ? (
            <View className="flex-row gap-0.5">
              {item.assignees.slice(0, 3).map((person) => (
                <PullRequestAvatar
                  key={person.login}
                  actor={{ login: person.login, name: null, avatarUrl: person.avatarUrl ?? null }}
                  size={18}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
});
