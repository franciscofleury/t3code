import { LegendList } from "@legendapp/list/react-native";
import type { BoardColumn } from "@t3tools/client-runtime/project-board-logic";
import type { ProjectBoardItem } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, View, type ScrollViewInstance } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";

/** What every board layout takes, so the screen can pick one by width. */
export interface BoardColumnsLayoutProps {
  readonly columns: ReadonlyArray<BoardColumn>;
  readonly renderCard: (item: ProjectBoardItem) => ReactNode;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  /** Under each column's cards, such as the truncation notice. */
  readonly footer: ReactElement | null;
  readonly bottomInset: number;
}

export function useColumnTitle() {
  const gt = useGT();
  return (column: BoardColumn) => column.title ?? gt({ context: "board column" })`No status`;
}

/** One full-width status column at a time, swiped sideways, under a strip naming every column. */
export function BoardColumnsPager(props: BoardColumnsLayoutProps) {
  const columnTitle = useColumnTitle();
  const pager = useRef<ScrollViewInstance>(null);
  const strip = useRef<ScrollViewInstance>(null);
  const [width, setWidth] = useState(0);
  // By column, so a move that adds or removes the no-status column keeps the same column shown.
  const [shown, setShown] = useState({ id: props.columns[0]?.id, index: 0 });
  const found = props.columns.findIndex((column) => column.id === shown.id);
  const active = found >= 0 ? found : Math.min(shown.index, Math.max(0, props.columns.length - 1));
  const show = (index: number) => setShown({ id: props.columns[index]?.id, index });

  const pillX = useRef<number[]>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native pager and strip keep their own offsets; move them when the shown column's index changes
  useEffect(() => {
    pager.current?.scrollTo({ x: active * width, animated: true });
    strip.current?.scrollTo({ x: Math.max(0, (pillX.current[active] ?? 0) - 16), animated: true });
  }, [active, width]);

  return (
    <View className="flex-1" onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <ScrollView
        ref={strip}
        horizontal
        showsHorizontalScrollIndicator={false}
        className="grow-0"
        contentContainerClassName="gap-2 px-4 pb-2"
      >
        {props.columns.map((column, index) => (
          <Pressable
            key={column.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: index === active }}
            onPress={() => show(index)}
            onLayout={(event) => {
              pillX.current[index] = event.nativeEvent.layout.x;
            }}
            className={cn(
              "flex-row items-center gap-1.5 rounded-2xl px-3 py-1.5",
              index === active ? "bg-primary" : "bg-subtle",
            )}
          >
            <Text
              numberOfLines={1}
              className={cn(
                "max-w-[180px] font-t3-medium text-sm",
                index === active ? "text-primary-foreground" : "text-foreground",
              )}
            >
              {columnTitle(column)}
            </Text>
            <Text
              className={cn(
                "text-xs tabular-nums",
                index === active ? "text-primary-foreground" : "text-foreground-muted",
              )}
            >
              {column.items.length}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      {width === 0 ? null : (
        <ScrollView
          ref={pager}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          className="flex-1"
          onMomentumScrollEnd={(event) =>
            show(Math.round(event.nativeEvent.contentOffset.x / width))
          }
        >
          {props.columns.map((column) => (
            <View key={column.id} style={{ width }}>
              <ColumnCards column={column} {...props} />
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

/** One column's cards, scrolled vertically with pull to refresh. */
export function ColumnCards(props: BoardColumnsLayoutProps & { readonly column: BoardColumn }) {
  const gt = useGT();
  return (
    <LegendList
      data={props.column.items}
      extraData={props.renderCard}
      keyExtractor={(item) => item.id}
      estimatedItemSize={96}
      recycleItems
      renderItem={({ item }) => <View className="px-4 pb-2">{props.renderCard(item)}</View>}
      renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
      refreshControl={<RefreshControl refreshing={props.refreshing} onRefresh={props.onRefresh} />}
      alwaysBounceVertical
      contentContainerStyle={{ paddingTop: 4, paddingBottom: props.bottomInset }}
      ListEmptyComponent={
        <Text className="px-4 py-8 text-center text-sm text-foreground-muted">
          {gt`No items in this column.`}
        </Text>
      }
      ListFooterComponent={props.footer}
    />
  );
}
