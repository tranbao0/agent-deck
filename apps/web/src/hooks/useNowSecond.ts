import { secondTick } from "@t3tools/client-runtime/clock";
import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

export function useNowSecond(enabled = true): number {
  return useSyncExternalStore(
    enabled ? secondTick.subscribe : noopSubscribe,
    secondTick.getSnapshot,
    secondTick.getSnapshot,
  );
}
