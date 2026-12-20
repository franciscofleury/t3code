import { ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ColumnCards, useColumnTitle, type BoardColumnsLayoutProps } from "./BoardColumnsPager";

const COLUMN_WIDTH = 320;

/** Fixed-width status columns side by side, scrolled sideways, for windows 600dp and wider. */
export function BoardColumnsWide(props: BoardColumnsLayoutProps) {
  const columnTitle = useColumnTitle();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="flex-1"
      contentContainerClassName="px-2"
    >
      {props.columns.map((column) => (
        <View key={column.id} style={{ width: COLUMN_WIDTH }}>
          <View className="flex-row items-center gap-1.5 px-4 pb-2" accessibilityRole="header">
            <Text numberOfLines={1} className="shrink font-t3-medium text-sm text-foreground">
              {columnTitle(column)}
            </Text>
            <Text className="text-xs tabular-nums text-foreground-muted">
              {column.items.length}
            </Text>
          </View>
          <ColumnCards column={column} {...props} />
        </View>
      ))}
    </ScrollView>
  );
}
