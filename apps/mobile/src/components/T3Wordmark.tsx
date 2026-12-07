import type { ColorValue } from "react-native";
import Svg, { Rect } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedRect = withUniwind(Rect);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  return (
    <Svg
      accessibilityLabel="Agent Deck"
      height={props.height}
      width={props.height}
      viewBox="0 0 24 24"
    >
      <ThemedRect
        x={2}
        y={3}
        width={8.5}
        height={18}
        rx={2.2}
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
      <ThemedRect
        x={13}
        y={3}
        width={9}
        height={8}
        rx={2.2}
        opacity={0.72}
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
      <ThemedRect
        x={13}
        y={13}
        width={9}
        height={8}
        rx={2.2}
        opacity={0.35}
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
