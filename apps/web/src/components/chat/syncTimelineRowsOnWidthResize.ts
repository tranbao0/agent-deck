import type { LegendListRef } from "@legendapp/list/react";
import {
  observeResize,
  subscribeInteractiveResizeEnd,
  subscribeInteractiveResizeStart,
} from "~/lib/observeResize";

type ListState = ReturnType<LegendListRef["getState"]>;

function forEachMountedRow(
  state: ListState,
  start: number,
  end: number,
  visit: (index: number, el: HTMLElement, top: number) => void,
) {
  const from = Math.max(0, start);
  const to = Math.min(state.data.length - 1, end);
  for (let index = from; index <= to; index += 1) {
    const el: unknown = state.elementAtIndex(index);
    if (!(el instanceof HTMLElement) || !el.isConnected) continue;
    const top = Number.parseFloat(el.style.top);
    if (Number.isFinite(top) && top >= -100) visit(index, el, top);
  }
}

/*
Reflows LegendList's absolute row positions synchronously before paint during width drags
and hides off-screen buffered rows so unseen messages skip layout.
*/
export function syncTimelineRowsOnWidthResize(
  scrollNode: HTMLElement,
  list: Pick<LegendListRef, "getState">,
): () => void {
  let lastWidth: number | null = scrollNode.clientWidth > 0 ? scrollNode.clientWidth : null;
  let lastLaneWidth: number | null = null;
  let cachedLane: HTMLElement | null = null;
  const hiddenOffscreenRows = new Set<HTMLElement>();

  const freezeOffscreenRows = () => {
    const state = list.getState();
    const visStart = Math.max(0, state.start - 1);
    const visEnd = Math.min(state.data.length - 1, state.end + 1);
    forEachMountedRow(state, state.startBuffered, state.endBuffered, (index, el) => {
      if (index >= visStart && index <= visEnd) return;
      const known = state.sizeAtIndex(index);
      const height = Number.isFinite(known) && known > 0 ? known : el.offsetHeight;
      el.style.containIntrinsicSize = `auto ${Math.max(1, Math.round(height))}px`;
      el.style.contentVisibility = "hidden";
      hiddenOffscreenRows.add(el);
    });
  };

  const unfreezeOffscreenRows = () => {
    for (const el of hiddenOffscreenRows) {
      el.style.contentVisibility = "";
      el.style.containIntrinsicSize = "";
    }
    hiddenOffscreenRows.clear();
  };

  const stopDragStart = subscribeInteractiveResizeStart(freezeOffscreenRows);
  const stopDragEnd = subscribeInteractiveResizeEnd(unfreezeOffscreenRows);

  const stopResize = observeResize(
    scrollNode,
    () => {
      const nextWidth = scrollNode.clientWidth;
      if (lastWidth === null) {
        lastWidth = nextWidth;
        return;
      }
      if (nextWidth === lastWidth || nextWidth <= 0) return;
      lastWidth = nextWidth;

      if (!cachedLane?.isConnected) {
        cachedLane = scrollNode.querySelector<HTMLElement>("[data-timeline-root]");
      }
      if (cachedLane) {
        const nextLaneWidth = cachedLane.clientWidth;
        if (lastLaneWidth !== null && nextLaneWidth === lastLaneWidth) return;
        lastLaneWidth = nextLaneWidth;
      }

      const state = list.getState();
      const useVisible = hiddenOffscreenRows.size > 0;
      const rows: Array<{
        index: number;
        el: HTMLElement;
        top: number;
        height: number;
        prevSize: number;
      }> = [];
      forEachMountedRow(
        state,
        useVisible ? state.start - 1 : state.startBuffered,
        useVisible ? state.end + 1 : state.endBuffered,
        (index, el, top) => {
          if (hiddenOffscreenRows.has(el)) return;
          const height = el.getBoundingClientRect().height;
          if (!Number.isFinite(height)) return;
          const rawPrev = state.sizeAtIndex(index);
          rows.push({
            index,
            el,
            top,
            height,
            prevSize: Number.isFinite(rawPrev) && rawPrev > 0 ? rawPrev : Number.NaN,
          });
        },
      );
      if (rows.length === 0) return;

      let totalDelta = 0;
      let moved = false;
      let cursorTop = rows[0]!.top;
      for (let k = 0; k < rows.length; k += 1) {
        const row = rows[k]!;
        if (Number.isFinite(row.prevSize)) totalDelta += row.height - row.prevSize;
        if (k === 0 || rows[k - 1]!.index + 1 !== row.index) {
          cursorTop = row.top;
        } else if (Math.abs(cursorTop - row.top) > 0.5) {
          row.el.style.top = `${cursorTop}px`;
          moved = true;
        }
        cursorTop += row.height;
      }
      if (!moved && Math.abs(totalDelta) <= 0.5) return;

      const containersEl = rows[0]!.el.parentElement;
      if (containersEl && Math.abs(totalDelta) > 0.5) {
        const currentHeight = Number.parseFloat(containersEl.style.height);
        if (Number.isFinite(currentHeight) && currentHeight > 0) {
          containersEl.style.height = `${Math.max(0, currentHeight + totalDelta)}px`;
        }
      }
      if (state.isAtEnd || state.isFollowingEnd) {
        scrollNode.scrollTop = Math.max(0, scrollNode.scrollHeight - scrollNode.clientHeight);
      }
    },
    { priority: "essential" },
  );

  return () => {
    stopDragStart();
    stopDragEnd();
    stopResize();
    unfreezeOffscreenRows();
  };
}
