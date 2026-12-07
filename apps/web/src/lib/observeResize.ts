import { flushSync } from "react-dom";

type ResizeCallback = (entries: readonly ResizeObserverEntry[]) => void;

export type ResizeObservationPriority = "essential" | "deferred";

export interface ObserveResizeOptions {
  readonly priority?: ResizeObservationPriority;
}

interface Subscription {
  readonly callback: ResizeCallback;
  readonly priority: ResizeObservationPriority;
  active: boolean;
}

interface Target {
  readonly subscriptions: Set<Subscription>;
  waiting: Set<Subscription> | null;
  last: ResizeObserverEntry | null;
}

let observer: ResizeObserver | null = null;
const targets = new Map<Element, Target>();
let interactiveDragDepth = 0;
const deferredEntries = new Map<Element, ResizeObserverEntry>();
const dragStartListeners = new Set<() => void>();
const dragEndListeners = new Set<() => void>();

function safeCall(fn: () => void) {
  try {
    fn();
  } catch (error) {
    queueMicrotask(() => {
      throw error;
    });
  }
}

function subscribe(set: Set<() => void>, listener: () => void): () => void {
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

export const isInteractiveResizeActive = (): boolean => interactiveDragDepth > 0;
export const subscribeInteractiveResizeStart = (listener: () => void) =>
  subscribe(dragStartListeners, listener);
export const subscribeInteractiveResizeEnd = (listener: () => void) =>
  subscribe(dragEndListeners, listener);

function invokeBatches(batches: ReadonlyMap<Subscription, ResizeObserverEntry[]>) {
  for (const [subscription, batch] of batches) {
    if (subscription.active) safeCall(() => subscription.callback(batch));
  }
}

function deliver(entries: readonly ResizeObserverEntry[], deferredOnly = false, syncFlush = true) {
  const essentialBatches = new Map<Subscription, ResizeObserverEntry[]>();
  const deferredBatches = new Map<Subscription, ResizeObserverEntry[]>();
  const dragging = interactiveDragDepth > 0;

  for (const entry of entries) {
    const target = targets.get(entry.target);
    if (!target) continue;
    let recipients = target.subscriptions;
    if (target.waiting) {
      // Re-observing for a new subscriber redelivers an unchanged size to everyone else too.
      const prev = target.last?.contentRect;
      if (prev?.width === entry.contentRect.width && prev.height === entry.contentRect.height) {
        recipients = target.waiting;
      }
      target.waiting = null;
    }
    target.last = entry;
    let hasDeferred = false;
    for (const sub of recipients) {
      if (deferredOnly && sub.priority === "essential") continue;
      if (dragging && sub.priority === "deferred") {
        hasDeferred = true;
        continue;
      }
      const bucket = sub.priority === "essential" ? essentialBatches : deferredBatches;
      const batch = bucket.get(sub);
      if (batch) batch.push(entry);
      else bucket.set(sub, [entry]);
    }
    if (hasDeferred) deferredEntries.set(entry.target, entry);
  }

  // Essential callbacks do pre-paint DOM work directly without forcing a React flushSync commit mid-drag.
  if (essentialBatches.size > 0) invokeBatches(essentialBatches);
  if (deferredBatches.size > 0) {
    if (syncFlush) flushSync(() => invokeBatches(deferredBatches));
    else queueMicrotask(() => invokeBatches(deferredBatches));
  }
}

export function enterInteractiveResizeDrag(): (options?: { readonly sync?: boolean }) => void {
  interactiveDragDepth += 1;
  if (interactiveDragDepth === 1) {
    if (typeof document !== "undefined") document.documentElement.dataset.paneResizing = "true";
    for (const listener of dragStartListeners) safeCall(listener);
  }
  let released = false;
  return (options) => {
    if (released) return;
    released = true;
    interactiveDragDepth = Math.max(0, interactiveDragDepth - 1);
    if (interactiveDragDepth > 0) return;
    if (typeof document !== "undefined") delete document.documentElement.dataset.paneResizing;
    const sync = options?.sync !== false;
    if (deferredEntries.size > 0) {
      const pending = Array.from(deferredEntries.values());
      deferredEntries.clear();
      deliver(pending, true, sync);
    }
    for (const listener of dragEndListeners) safeCall(listener);
  };
}

// Flushes callbacks together before paint; ordinary React updates would leave a stale frame.
export function observeResize(
  elements: Element | readonly Element[],
  callback: ResizeCallback,
  options?: ObserveResizeOptions,
): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  const shared = (observer ??= new ResizeObserver((entries) => deliver(entries)));
  const subscription: Subscription = {
    callback,
    priority: options?.priority ?? "deferred",
    active: true,
  };
  const observed: readonly Element[] = Array.isArray(elements) ? elements : [elements as Element];
  for (const element of observed) {
    const target = targets.get(element);
    if (!target) {
      targets.set(element, { subscriptions: new Set([subscription]), waiting: null, last: null });
      shared.observe(element);
      continue;
    }
    target.subscriptions.add(subscription);
    if (!target.last) continue;
    (target.waiting ??= new Set()).add(subscription);
    shared.unobserve(element);
    shared.observe(element);
  }
  return () => {
    if (!subscription.active) return;
    subscription.active = false;
    const unobserved = observed.filter((element) => {
      const target = targets.get(element);
      if (!target?.subscriptions.delete(subscription)) return false;
      target.waiting?.delete(subscription);
      const removed = target.subscriptions.size === 0 && targets.delete(element);
      if (removed) deferredEntries.delete(element);
      return removed;
    });
    if (targets.size > 0) {
      for (const element of unobserved) shared.unobserve(element);
    } else {
      observer?.disconnect();
      observer = null;
      deferredEntries.clear();
    }
  };
}
