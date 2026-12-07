import type { LegendListRef } from "@legendapp/list/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { enterInteractiveResizeDrag } from "~/lib/observeResize";
import { syncTimelineRowsOnWidthResize } from "./syncTimelineRowsOnWidthResize";

function makeListStub(
  elements: HTMLElement[],
  getSize: (index: number) => number,
  range: { start: number; end: number; isAtEnd: boolean },
) {
  return {
    getState: () =>
      ({
        data: elements.map((_, i) => String(i)),
        start: range.start,
        end: range.end,
        startBuffered: 0,
        endBuffered: elements.length - 1,
        isAtEnd: range.isAtEnd,
        isFollowingEnd: range.isAtEnd,
        elementAtIndex: (i: number) => elements[i],
        sizeAtIndex: getSize,
      }) as unknown as ReturnType<LegendListRef["getState"]>,
  };
}

function makeRow(text: string, css = "") {
  const el = document.createElement("div");
  el.style.cssText = `position:absolute;left:0;right:0;font-size:14px;line-height:20px;${css}`;
  el.textContent = text;
  return el;
}

describe("syncTimelineRowsOnWidthResize", () => {
  it("re-stacks wrapped absolute rows and updates container height before paint with zero overlap", async () => {
    const scroller = document.createElement("div");
    scroller.style.cssText = "width:520px;height:260px;overflow-y:auto;position:relative";
    const containers = document.createElement("div");
    containers.style.position = "relative";
    const row0 = makeRow(
      "This long chat message wraps onto more lines whenever the chat pane narrows during a divider drag so its height grows dynamically.",
      "top:0px",
    );
    const row1 = makeRow("Second message immediately below the first one.");
    containers.append(row0, row1);
    scroller.append(containers);
    document.body.append(scroller);

    try {
      const h0 = row0.getBoundingClientRect().height;
      const h1 = row1.getBoundingClientRect().height;
      row1.style.top = `${h0}px`;
      containers.style.height = `${h0 + h1}px`;
      let knownSizes = [h0, h1];

      const stop = syncTimelineRowsOnWidthResize(
        scroller,
        makeListStub([row0, row1], (i) => knownSizes[i] ?? 0, { start: 0, end: 1, isAtEnd: true }),
      );
      try {
        await vi.waitFor(() => expect(scroller.clientWidth).toBe(520));
        scroller.style.width = "220px";
        await vi.waitFor(() => {
          const r0 = row0.getBoundingClientRect();
          expect(r0.height).toBeGreaterThan(h0);
          expect(row1.getBoundingClientRect().top).toBeCloseTo(r0.bottom, 1);
        });

        knownSizes = [row0.getBoundingClientRect().height, row1.getBoundingClientRect().height];
        scroller.style.width = "520px";
        await vi.waitFor(() => {
          const r0 = row0.getBoundingClientRect();
          expect(r0.height).toBeCloseTo(h0, 1);
          expect(row1.getBoundingClientRect().top).toBeCloseTo(r0.bottom, 1);
        });
      } finally {
        stop();
      }
    } finally {
      scroller.remove();
    }
  });

  it("freezes off-screen buffered rows with content-visibility hidden during active drags and restores them on end", () => {
    const scroller = document.createElement("div");
    scroller.style.cssText = "width:520px;height:260px";
    const rows = [0, 1, 2, 3, 4].map((i) => {
      const el = makeRow("", `top:${i * 100}px;height:100px`);
      scroller.append(el);
      return el;
    });
    document.body.append(scroller);

    try {
      const stop = syncTimelineRowsOnWidthResize(
        scroller,
        makeListStub(rows, () => 100, { start: 2, end: 3, isAtEnd: false }),
      );
      try {
        const exitDrag = enterInteractiveResizeDrag();
        expect(rows.map((r) => r.style.contentVisibility)).toEqual(["hidden", "", "", "", ""]);
        exitDrag();
        expect(rows[0]!.style.contentVisibility).toBe("");
        expect(rows[0]!.style.containIntrinsicSize).toBe("");
      } finally {
        stop();
      }
    } finally {
      scroller.remove();
    }
  });
});
