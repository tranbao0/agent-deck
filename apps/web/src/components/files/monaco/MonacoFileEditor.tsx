import { KeyCode, KeyMod, Range, Uri, editor } from "monaco-editor/editor";
import { useMessages } from "gt-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ProjectId, ScopedThreadRef } from "@t3tools/contracts";

import { appearanceFontStack, clampCodeFontSize, DEFAULT_CODE_FONT_STACK } from "~/appearanceFonts";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { buildFileReviewComment, type ReviewCommentContext } from "~/reviewCommentContext";
import { DiffCommentAnnotation } from "../../diffs/DiffCommentAnnotation";
import {
  formatFileCommentRange,
  nextFileCommentId,
  normalizeFileCommentRange,
  type FileCommentAnnotationEntry,
} from "../fileCommentAnnotations";
import {
  changeFileSaveSession,
  flushFileSaveSession,
  useFileSaveSession,
  type FilePendingListener,
  type FileSaveTarget,
} from "../fileSaveSessions";
import { setProjectFileQueryData } from "../projectFilesQueryState";
import { attachCommentZone, syncFileReviewComments } from "./monacoComments";
import { monacoLanguage } from "./monacoLanguage";
import { ensureMonacoSetup } from "./monacoSetup";
import { setMonacoTheme } from "./monacoTheme";
import "./monacoOverrides.css";

export interface FileEditorHandle {
  focus(): void;
}

export interface MonacoEditorViewState {
  view: editor.ICodeEditorViewState;
  revealRequestId: number | null;
}

export interface MonacoFileEditorProps extends FileSaveTarget {
  projectId?: ProjectId | undefined;
  composerDraftTarget: ScopedThreadRef | DraftId;
  contents: string;
  resolvedTheme: "light" | "dark";
  revealLine: number | null;
  revealRequestId: number;
  wordWrap: boolean;
  viewStates: {
    get: (key: string) => MonacoEditorViewState | undefined;
    set: (key: string, value: MonacoEditorViewState) => unknown;
  };
  onPendingChange: FilePendingListener;
  onEditorChange: (instance: FileEditorHandle | null) => void;
}

interface CommentEntry extends FileCommentAnnotationEntry {
  trackingId: string;
}

const EMPTY_REVIEW_COMMENTS: ReadonlyArray<ReviewCommentContext> = [];

function CommentZone({
  instance,
  id,
  line,
  children,
}: {
  instance: editor.IStandaloneCodeEditor;
  id: string;
  line: number;
  children: ReactNode;
}) {
  const [node] = useState(() => {
    const element = document.createElement("div");
    element.className = "monaco-file-comment";
    return element;
  });
  const zone = useRef<ReturnType<typeof attachCommentZone> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches the portal host to the editor scroll layout
  useLayoutEffect(() => {
    const attached = attachCommentZone(instance, id, node);
    zone.current = attached;
    return () => {
      zone.current = null;
      attached.dispose();
    };
  }, [id, instance, node]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the tracked comment through changes in the editor model
  useLayoutEffect(() => {
    zone.current?.setLine(line);
  }, [line]);
  return createPortal(<div>{children}</div>, node);
}

function trackCommentRange(
  model: editor.ITextModel,
  { startLine, endLine }: FileCommentAnnotationEntry,
): string {
  return model.deltaDecorations(
    [],
    [
      {
        range: model.validateRange(new Range(startLine, 1, endLine, Number.MAX_SAFE_INTEGER)),
        options: { stickiness: editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges },
      },
    ],
  )[0]!;
}

function readTrackedComments(
  model: editor.ITextModel,
  entries: ReadonlyArray<CommentEntry>,
): CommentEntry[] {
  return entries.map((entry) => {
    const range = model.getDecorationRange(entry.trackingId);
    return range
      ? { ...entry, startLine: range.startLineNumber, endLine: range.endLineNumber }
      : entry;
  });
}

function computeExternalEdits(model: editor.ITextModel, current: string, next: string) {
  if (current === next) return null;
  let start = 0;
  let oldEnd = current.length;
  let newEnd = next.length;
  while (start < oldEnd && start < newEnd && current[start] === next[start]) start += 1;
  while (oldEnd > start && newEnd > start && current[oldEnd - 1] === next[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  const from = model.getPositionAt(start);
  const to = model.getPositionAt(oldEnd);
  return {
    edits: [
      {
        range: Range.fromPositions(from, to),
        text: next.slice(model.getOffsetAt(from), newEnd + model.getOffsetAt(to) - oldEnd),
      },
    ],
  };
}

function applyExternalContents(
  instance: editor.IStandaloneCodeEditor,
  model: editor.ITextModel,
  contents: string,
  comments: ReadonlyArray<CommentEntry>,
  applyingExternal: { current: boolean },
): { entries: CommentEntry[]; next: string } | null {
  const raw = model.getValue(undefined, true);
  const current = raw.replace(/^\uFEFF/u, "");
  const normalizedContents = contents.replace(/^\uFEFF/u, "");
  const next = normalizedContents.replace(/\r\n?|\n/g, model.getEOL());
  const change = computeExternalEdits(model, current, next);
  const hadHistory = model.canUndo() || model.canRedo();
  const rawChanged = raw !== contents;
  if (!change && !hadHistory && !rawChanged) return null;
  applyingExternal.current = true;
  try {
    if (change) model.applyEdits(change.edits);
    const shiftedComments = comments.length > 0 ? readTrackedComments(model, comments) : null;
    if (!hadHistory && !rawChanged) {
      return shiftedComments ? { entries: shiftedComments, next } : null;
    }
    const viewState = instance.saveViewState();
    model.setValue(contents);
    const entries = shiftedComments
      ? shiftedComments.map((entry) => ({
          ...entry,
          trackingId: trackCommentRange(model, entry),
        }))
      : null;
    if (viewState) instance.restoreViewState(viewState);
    return entries
      ? { entries, next: normalizedContents.replace(/\r\n?|\n/g, model.getEOL()) }
      : null;
  } finally {
    applyingExternal.current = false;
  }
}

export default function MonacoFileEditor(props: MonacoFileEditorProps) {
  const {
    environmentId,
    cwd,
    relativePath,
    composerDraftTarget,
    contents,
    resolvedTheme,
    revealLine,
    revealRequestId,
    wordWrap,
    viewStates,
    onPendingChange,
    onEditorChange,
  } = props;
  const fontFamily = useClientSettings((settings) =>
    appearanceFontStack(settings.fontFamilyCode, DEFAULT_CODE_FONT_STACK),
  );
  const fontSize = useClientSettings((settings) => clampCodeFontSize(settings.fontSizeCode));
  const messages = useMessages();
  const modelId = useId();
  const promptComments = useComposerDraftStore(
    (store) => store.getComposerDraft(composerDraftTarget)?.reviewComments ?? EMPTY_REVIEW_COMMENTS,
  );
  const promptIds = new Set(promptComments.map((comment) => comment.id));
  const [comments, setComments] = useState<CommentEntry[]>([]);
  const [instance, setInstance] = useState<editor.IStandaloneCodeEditor | null>(null);
  const commentsRef = useRef<CommentEntry[]>([]);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const applyingExternal = useRef(false);
  const lastSyncedContents = useRef<string | null>(null);
  const handledRevealRequest = useRef<number | null>(null);
  const saveTarget = { environmentId, cwd, relativePath };
  useFileSaveSession(saveTarget, onPendingChange);

  function updateComments(entries: CommentEntry[]) {
    commentsRef.current = entries;
    setComments(entries);
  }

  function storeComment(comment: ReviewCommentContext) {
    useComposerDraftStore.getState().addReviewComment(composerDraftTarget, comment);
  }

  function removeComment(entry: CommentEntry) {
    editorRef.current?.getModel()?.deltaDecorations([entry.trackingId], []);
    updateComments(commentsRef.current.filter((candidate) => candidate.id !== entry.id));
    if (entry.kind === "comment") {
      useComposerDraftStore.getState().removeReviewComment(composerDraftTarget, entry.id);
    }
  }

  function submitComment(entry: CommentEntry, text: string) {
    const model = editorRef.current?.getModel();
    if (!model) return;
    const submitted = { ...entry, kind: "comment" as const, text };
    storeComment(
      buildFileReviewComment({ ...submitted, filePath: relativePath, contents: model.getValue() }),
    );
    updateComments(
      commentsRef.current.map((candidate) => (candidate.id === entry.id ? submitted : candidate)),
    );
  }

  function beginComment(instance: editor.IStandaloneCodeEditor, start: number, end: number) {
    const model = instance.getModel();
    if (!model || commentsRef.current.some((entry) => entry.kind === "draft")) return;
    instance.setPosition({ lineNumber: end, column: 1 });
    const entry: FileCommentAnnotationEntry = {
      id: nextFileCommentId(),
      kind: "draft",
      text: "",
      ...normalizeFileCommentRange({ start, end }),
    };
    updateComments([
      ...commentsRef.current,
      { ...entry, trackingId: trackCommentRange(model, entry) },
    ]);
  }

  const save = useStableCallback(() => flushFileSaveSession(saveTarget));
  const syncCommentEntries = useStableCallback((entries: CommentEntry[], next: string) => {
    updateComments(entries);
    const active = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
    syncFileReviewComments(
      entries,
      new Set(active?.reviewComments.map((comment) => comment.id)),
      relativePath,
      next,
      storeComment,
    );
  });
  const commentsChanged = useStableCallback((model: editor.ITextModel, next: string) => {
    if (commentsRef.current.length === 0) return;
    syncCommentEntries(readTrackedComments(model, commentsRef.current), next);
  });

  const write = useStableCallback((next: string) => {
    lastSyncedContents.current = next;
    setProjectFileQueryData(environmentId, cwd, relativePath, next);
    changeFileSaveSession(saveTarget, next);
  });

  const begin = useStableCallback(beginComment);
  const mountEditor = useStableCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    ensureMonacoSetup();
    setMonacoTheme(resolvedTheme);
    const key = JSON.stringify([environmentId, cwd, relativePath, composerDraftTarget]);
    lastSyncedContents.current = contents;
    const model = editor.createModel(
      contents,
      monacoLanguage(relativePath),
      Uri.from({ scheme: "t3-file", path: `/${modelId}/${relativePath}` }),
    );
    const nextInstance = editor.create(node, {
      model,
      fontFamily,
      fontSize,
      automaticLayout: false,
      glyphMargin: false,
      find: { cursorMoveOnType: false },
      minimap: { enabled: false },
      overviewRulerBorder: false,
      folding: true,
      lineNumbers: "on",
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: true, indentation: true },
      scrollBeyondLastLine: false,
      tabSize: 2,
      detectIndentation: true,
      wordWrap: wordWrap ? "on" : "off",
      stickyScroll: { enabled: false },
      "semanticHighlighting.enabled": false,
      accessibilitySupport: "auto",
    });
    editorRef.current = nextInstance;
    void node.ownerDocument.fonts.ready.then(() => {
      if (editorRef.current === nextInstance) editor.remeasureFonts();
    });
    setInstance(nextInstance);
    const previous = viewStates.get(key);
    if (previous) nextInstance.restoreViewState(previous.view);
    handledRevealRequest.current = previous?.revealRequestId ?? null;
    const existing = promptComments
      .filter((comment) => comment.sectionId === `file:${relativePath}`)
      .map((comment) => {
        const entry: FileCommentAnnotationEntry = {
          id: comment.id,
          kind: "comment",
          startLine: Math.min(model.getLineCount(), comment.startIndex + 1),
          endLine: Math.min(model.getLineCount(), comment.endIndex + 1),
          text: comment.text,
        };
        return { ...entry, trackingId: trackCommentRange(model, entry) };
      });
    updateComments(existing);

    const stopObservingResize = observeResize(node, () => nextInstance.layout());
    const contentListener = model.onDidChangeContent(() => {
      if (applyingExternal.current) return;
      const value = model.getValue(undefined, true);
      write(value);
      if (commentsRef.current.length > 0) commentsChanged(model, value.replace(/^\uFEFF/u, ""));
    });
    nextInstance.addCommand(KeyMod.CtrlCmd | KeyCode.KeyS, save);
    let anchor: number | undefined;
    const downListener = nextInstance.onMouseDown(({ target, event }) => {
      anchor =
        event.leftButton && target.type === editor.MouseTargetType.GUTTER_LINE_NUMBERS
          ? ((event.shiftKey ? nextInstance.getSelection()?.selectionStartLineNumber : undefined) ??
            target.position?.lineNumber)
          : undefined;
    });
    const upListener = nextInstance.onMouseUp(({ target }) => {
      const start = anchor;
      anchor = undefined;
      if (start === undefined) return;
      const selection = nextInstance.getSelection();
      const end = target.position?.lineNumber ?? selection?.positionLineNumber ?? start;
      begin(nextInstance, start, end);
    });
    onEditorChange({ focus: () => nextInstance.focus() });

    return () => {
      onEditorChange(null);
      const state = nextInstance.saveViewState();
      if (state)
        viewStates.set(key, { view: state, revealRequestId: handledRevealRequest.current });
      save();
      editorRef.current = null;
      lastSyncedContents.current = null;
      stopObservingResize();
      contentListener.dispose();
      downListener.dispose();
      upListener.dispose();
      nextInstance.dispose();
      model.dispose();
    };
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes editor options with the panel
  useLayoutEffect(() => {
    setMonacoTheme(resolvedTheme);
    instance?.updateOptions({ wordWrap: wordWrap ? "on" : "off" });
  }, [instance, resolvedTheme, wordWrap]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates the live editor's font and text measurements
  useLayoutEffect(() => {
    if (!instance) return;
    instance.updateOptions({ fontFamily, fontSize });
    editor.remeasureFonts();
  }, [instance, fontFamily, fontSize]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies source changes from the file query to the live model
  useLayoutEffect(() => {
    const model = instance?.getModel();
    if (!instance || !model || model.isDisposed() || contents === lastSyncedContents.current) {
      return;
    }
    lastSyncedContents.current = contents;
    const synced = applyExternalContents(
      instance,
      model,
      contents,
      commentsRef.current,
      applyingExternal,
    );
    if (synced) syncCommentEntries(synced.entries, synced.next);
  }, [instance, contents, commentsRef, syncCommentEntries]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each link request scrolls and decorates its target in Monaco
  useLayoutEffect(() => {
    const model = instance?.getModel();
    if (!instance || !model || model.isDisposed() || revealLine === null) return;
    if (handledRevealRequest.current === revealRequestId) return;
    handledRevealRequest.current = revealRequestId;
    const line = model.validatePosition({ lineNumber: revealLine, column: 1 }).lineNumber;
    instance.setPosition({ lineNumber: line, column: 1 });
    instance.revealLineInCenter(line, editor.ScrollType.Immediate);
    const highlight = instance.createDecorationsCollection([
      {
        range: new Range(line, 1, line, 1),
        options: { isWholeLine: true, className: "file-editor-revealed-line" },
      },
    ]);
    const timer = window.setTimeout(() => highlight.clear(), 2200);
    return () => {
      window.clearTimeout(timer);
      if (!model.isDisposed()) highlight.clear();
    };
  }, [instance, revealLine, revealRequestId, handledRevealRequest]);

  return (
    <>
      <div ref={mountEditor} data-monaco-file-surface className="min-h-0 min-w-0 flex-1" />
      {instance &&
        comments
          .filter((entry) => entry.kind === "draft" || promptIds.has(entry.id))
          .map((entry) => (
            <CommentZone key={entry.id} id={entry.id} instance={instance} line={entry.endLine}>
              <DiffCommentAnnotation
                environmentId={environmentId}
                projectId={props.projectId}
                ownerKey={JSON.stringify([
                  environmentId,
                  composerDraftTarget,
                  relativePath,
                  entry.id,
                ])}
                kind={entry.kind}
                rangeLabel={formatFileCommentRange(entry.startLine, entry.endLine, messages)}
                text={entry.text}
                onCancel={() => removeComment(entry)}
                onComment={(text) => submitComment(entry, text)}
                onDelete={() => removeComment(entry)}
              />
            </CommentZone>
          ))}
    </>
  );
}
