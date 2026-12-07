import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  enterInteractiveResizeDrag,
  isInteractiveResizeActive,
  observeResize,
  subscribeInteractiveResizeEnd,
} from "./observeResize";

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  constructor(private readonly cb: ResizeObserverCallback) {
    MockResizeObserver.instances.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
  emit(target: Element, width: number, height: number) {
    this.cb(
      [{ target, contentRect: { width, height } as DOMRectReadOnly } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
}

describe("observeResize interactive drag priority", () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  afterEach(() => {
    MockResizeObserver.instances = [];
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it("delivers essential callbacks live during drags while coalescing deferred callbacks until drag end", () => {
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    const target = {} as Element;
    const essentialWidths: number[] = [];
    const deferredWidths: number[] = [];
    let dragEnds = 0;

    const stopEssential = observeResize(
      target,
      (entries) => essentialWidths.push(entries[0]!.contentRect.width),
      { priority: "essential" },
    );
    const stopDeferred = observeResize(target, (entries) =>
      deferredWidths.push(entries[0]!.contentRect.width),
    );
    const stopDragEnd = subscribeInteractiveResizeEnd(() => {
      dragEnds += 1;
    });

    const instance = MockResizeObserver.instances[0]!;
    instance.emit(target, 600, 400);
    expect(essentialWidths).toEqual([600]);
    expect(deferredWidths).toEqual([600]);

    const exitDrag = enterInteractiveResizeDrag();
    expect(isInteractiveResizeActive()).toBe(true);
    for (const width of [640, 700, 760]) instance.emit(target, width, 400);

    expect(essentialWidths).toEqual([600, 640, 700, 760]);
    expect(deferredWidths).toEqual([600]);
    expect(dragEnds).toBe(0);

    exitDrag();
    expect(isInteractiveResizeActive()).toBe(false);
    expect(essentialWidths).toEqual([600, 640, 700, 760]);
    expect(deferredWidths).toEqual([600, 760]);
    expect(dragEnds).toBe(1);

    exitDrag();
    expect(dragEnds).toBe(1);

    stopEssential();
    stopDeferred();
    stopDragEnd();
  });

  it("defers flush asynchronously when exiting drag with sync: false", async () => {
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    const target = {} as Element;
    const deferredWidths: number[] = [];
    const stopDeferred = observeResize(target, (entries) =>
      deferredWidths.push(entries[0]!.contentRect.width),
    );
    const instance = MockResizeObserver.instances[0]!;
    instance.emit(target, 500, 400);
    const exitDrag = enterInteractiveResizeDrag();
    instance.emit(target, 620, 400);
    exitDrag({ sync: false });
    expect(deferredWidths).toEqual([500]);
    await Promise.resolve();
    expect(deferredWidths).toEqual([500, 620]);
    stopDeferred();
  });
});
