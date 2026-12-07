import { DEFAULT_THEMES, preloadHighlighter } from "@pierre/diffs";
import { EnvironmentId, ThreadId, type ProjectReadFileResult } from "@t3tools/contracts";
import { editor } from "monaco-editor/editor";
import { AsyncResult } from "effect/reactivity";
import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { useComposerDraftStore } from "~/composerDraftStore";
import { projectEnvironment } from "~/state/projects";
import {
  clearProjectFileQueryData,
  getOptimisticProjectFileQueryData,
  getUnsavedProjectFileQueryData,
} from "./projectFilesQueryState";
import { StrictMode, type ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp, userEvent } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../../test/render";
import appCss from "~/index.css?inline";
import { isMacPlatform } from "~/lib/utils";
import { createWorkspaceFocusController, workspaceAreaProps } from "~/lib/workspaceFocus";

const state = vi.hoisted(() => ({
  files: new Map<string, ProjectReadFileResult>(),
  fileRefresh: vi.fn(),
  writeFile: vi.fn(),
  assetUrl: { _tag: "Loading" } as import("~/assets/assetUrls").AssetUrlState,
  assetUrlForRevision: null as
    | ((revision: string | null | undefined) => import("~/assets/assetUrls").AssetUrlState)
    | null,
  assetResources: [] as Array<import("@t3tools/contracts").AssetResource>,
  mintUrl: vi.fn<() => Promise<string | null>>(),
  browserAssetMints: 0,
  openedBrowserUrls: [] as string[],
  diffWorkersReady: true,
}));

vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: ((_registry: unknown, _command: unknown, request: unknown) =>
    state.writeFile(request)) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/state/filesystem"), async (original) => ({
  ...(await original()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.writeFile) as never,
}));
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const noConfig = Atom.make(null);
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: (() => noConfig) as never },
  };
});
vi.mock(import("~/remoteOpen"), async (original) => ({
  ...(await original()),
  useRemoteOpenState: () => ({ mode: "local-exec" }) as never,
  useRemoteOpenResolution: () => ({ state: { mode: "local-exec" }, isResolved: true }) as never,
}));
vi.mock(import("~/hooks/useTheme"), async (original) => ({
  ...(await original()),
  useTheme: () => ({ resolvedTheme: "dark" }) as never,
  useRenderedAppearance: () => "dark",
}));
vi.mock(import("~/hooks/useWorkspaceMutationRefresh"), () => ({
  useWorkspaceMutationRefresh: vi.fn(),
}));
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlRefresh: () => state.mintUrl,
  useAssetUrlState: (
    _environmentId: unknown,
    resource: import("@t3tools/contracts").AssetResource | null,
    revision?: string | null,
  ) => {
    if (resource) state.assetResources.push(resource);
    return state.assetUrlForRevision ? state.assetUrlForRevision(revision) : state.assetUrl;
  },
}));
vi.mock(import("~/browser/previewRuntime"), async (original) => ({
  ...(await original()),
  usePreviewAvailable: () => true,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironmentHttpBaseUrl: () => "http://environment.test",
}));
vi.mock(import("~/state/assets"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const Effect = await import("effect/Effect");
  // Like the real query family, a minted URL stays cached until the atom is refreshed.
  const createUrl = Atom.family((_key: string) =>
    Atom.make(
      Effect.sync(() => ({
        relativeUrl: `/api/assets/mint-${++state.browserAssetMints}/page.html`,
        expiresAt: Number.MAX_SAFE_INTEGER,
      })),
    ).pipe(Atom.keepAlive),
  );
  return {
    ...actual,
    assetEnvironment: {
      ...actual.assetEnvironment,
      createUrl: ((target: { input: { resource: { path: string } } }) =>
        createUrl(target.input.resource.path)) as never,
    },
  };
});
vi.mock(import("~/browser/openFileInPreview"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    openFileInPreview: (async (input: Parameters<typeof actual.openFileInPreview>[0]) => {
      const result = await input.createAssetUrl({
        environmentId: input.threadRef.environmentId,
        input: {
          resource: {
            _tag: "workspace-file",
            threadId: input.threadRef.threadId,
            path: input.filePath,
          },
        },
      });
      if (result._tag === "Success") state.openedBrowserUrls.push(result.value.relativeUrl);
      return AsyncResult.success(undefined);
    }) as never,
  };
});
// The Word engine compiles a large WebAssembly bundle; these tests only need the URL it loads.
vi.mock(import("./OfficeFilePreview"), () => ({
  OfficeFilePreview: ({ src }: { src: string }) => <div data-testid="office-preview">{src}</div>,
}));
vi.mock(import("./FileBreadcrumbs"), () => ({ FileBreadcrumbs: () => <></> }));
vi.mock(import("./FileBrowserPanel"), () => ({
  default: ({ onRefreshSelectedFile }: { onRefreshSelectedFile?: () => void }) => (
    <div role="tree">
      {onRefreshSelectedFile ? (
        <button type="button" onClick={onRefreshSelectedFile}>
          Refresh workspace files
        </button>
      ) : null}
      <button type="button" role="treeitem" data-item-path="src/">
        src
      </button>
      <button type="button" role="treeitem" data-item-path="server.ts">
        server.ts
      </button>
    </div>
  ),
}));
vi.mock(import("../DiffWorkerPoolProvider"), () => ({
  // Like the real provider, a pool that is still starting unmounts the viewer it wraps.
  DiffWorkerPoolProvider: ({ children }: { children?: ReactNode }) => (
    <>{state.diffWorkersReady ? children : null}</>
  ),
}));
vi.mock(import("./projectFilesQueryState"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useProjectFileQuery: (...args: Parameters<typeof actual.useProjectFileQuery>) => {
      const query = actual.useProjectFileQuery(...args);
      return {
        ...query,
        refresh: () => {
          state.fileRefresh();
        },
      };
    },
  };
});
vi.mock(import("~/state/projects"), async (original) => {
  const actual = await original();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const readFile = Atom.family((path: string) =>
    Atom.readable(() => {
      const file = state.files.get(path);
      return file ? AsyncResult.success(file) : AsyncResult.initial<ProjectReadFileResult, never>();
    }).pipe(Atom.keepAlive),
  );
  return {
    ...actual,
    projectEnvironment: {
      ...actual.projectEnvironment,
      readFile: (({ input }: Parameters<typeof actual.projectEnvironment.readFile>[0]) =>
        readFile(input.relativePath)) as typeof actual.projectEnvironment.readFile,
    },
  };
});

import { __resetClientSettingsPersistenceForTests } from "~/hooks/useSettings";
import FilePreviewPanel from "./FilePreviewPanel";

const environmentId = EnvironmentId.make("markdown-preview-test");
const threadRef = { environmentId, threadId: ThreadId.make("thread") };
function setup() {
  const keys = ["t3code.fileExplorerOpen", "t3code.renderMarkdown"];
  const previous = keys.map((key) => localStorage.getItem(key));
  localStorage.setItem(keys[0]!, "false");
  localStorage.setItem(keys[1]!, "true");
  state.fileRefresh.mockReset();
  state.files.clear();
  state.assetUrl = { _tag: "Loading" };
  state.assetUrlForRevision = null;
  state.assetResources = [];
  state.openedBrowserUrls = [];
  state.diffWorkersReady = true;
  let mints = 0;
  state.mintUrl.mockReset().mockImplementation(async () => `/assets/report.docx?mint=${++mints}`);
  state.writeFile.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  return {
    [Symbol.dispose]() {
      const paths = [...state.files.keys()];
      state.files.clear();
      for (const path of paths) {
        clearProjectFileQueryData(environmentId, "/workspace", path);
        appAtomRegistry.refresh(fileReadAtom(path));
      }
      for (const [index, key] of keys.entries()) {
        const value = previous[index];
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
    },
  };
}

function fileReadAtom(relativePath: string) {
  return projectEnvironment.readFile({
    environmentId,
    input: { cwd: "/workspace", relativePath },
  });
}

function setFile(file: ProjectReadFileResult) {
  state.files.set(file.relativePath, file);
  appAtomRegistry.refresh(fileReadAtom(file.relativePath));
}

function markdownPreview(
  truncated: boolean,
  contents = "- [ ] Keep the rest of this file\n",
  relativePath = "tasks.md",
) {
  setFile({
    relativePath,
    contents,
    byteLength: truncated ? 1_200_000 : contents.length,
    truncated,
  });
  return filePreview(relativePath);
}

function filePreview(
  relativePath: string,
  workspaceMutationId: string | null = null,
  reveal: { line: number; requestId: number } | null = null,
  thread = threadRef,
) {
  return (
    <AppAtomRegistryProvider>
      <FilePreviewPanel
        environmentId={environmentId}
        cwd="/workspace"
        projectName="Project"
        relativePath={relativePath}
        threadRef={thread}
        composerDraftTarget={thread}
        keybindings={[]}
        availableEditors={[]}
        openInShortcutEnabled={false}
        revealLine={reveal?.line ?? null}
        revealRequestId={reveal?.requestId ?? 0}
        onOpenFile={vi.fn()}
        onNavigateFolder={vi.fn()}
        folderTrail={undefined}
        onPendingChange={vi.fn()}
        selectedFilePending={false}
        workspaceMutationId={workspaceMutationId}
      />
    </AppAtomRegistryProvider>
  );
}

function documentPreview(workspaceMutationId: string, fileRevision: string) {
  state.assetUrl = {
    _tag: "Success",
    url: "/assets/report.docx",
    expiresAt: Number.MAX_SAFE_INTEGER,
    fileRevision,
  };
  return filePreview("report.docx", workspaceMutationId);
}

function activeFileEditor() {
  return editor.getEditors().find((instance) => instance.getDomNode()?.isConnected);
}

function deepActiveElement() {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function sourcePanel(relativePath: string) {
  return (
    <div style={{ height: 400, width: 650, display: "flex", flexDirection: "column" }}>
      {filePreview(relativePath)}
    </div>
  );
}

function seedSourceFile(relativePath: string, contents: string) {
  setFile({ relativePath, contents, byteLength: contents.length, truncated: false });
}

function editorShortcut(key: string) {
  const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
  return userEvent.keyboard(`{${modifier}>}${key}{/${modifier}}`);
}

function fileWrite(relativePath: string, contents: string) {
  return { environmentId, input: { cwd: "/workspace", relativePath, contents } };
}

function unsavedContents(relativePath: string) {
  return getUnsavedProjectFileQueryData(environmentId, "/workspace", relativePath)?.contents;
}

it("keeps an outside change out of undo history before the first edit", async () => {
  using _settings = setup();
  const path = "fresh-read.ts";
  const cached = "alpha\n";
  const fresh = "alpha\nagent\n";
  seedSourceFile(path, cached);
  await using screen = await render(sourcePanel(path));
  await expect.element(screen.getByRole("textbox", { name: "Editor content" })).toBeInTheDocument();
  const instance = activeFileEditor()!;
  expect(instance.getValue()).toBe(cached);

  await act(() => seedSourceFile(path, fresh));
  expect(instance.getValue()).toBe(fresh);
  instance.setPosition({ lineNumber: 1, column: 6 });
  instance.focus();

  await editorShortcut("z");
  expect(instance.getValue()).toBe(fresh);
  expect(unsavedContents(path)).toBeUndefined();
  await editorShortcut("s");
  expect(state.writeFile).not.toHaveBeenCalled();

  await userEvent.keyboard("X");
  expect(instance.getValue()).toBe("alphaX\nagent\n");
  await editorShortcut("z");
  expect(instance.getValue()).toBe(fresh);
  await editorShortcut("z");
  expect(instance.getValue()).toBe(fresh);
});

it("clears prior undo history on an outside reload while preserving cursor and comments", async () => {
  using _settings = setup();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const path = "undo.txt";
  const original = "alpha\nbeta\n";
  const typed = "alpha\nbetaX\n";
  const reloaded = "NEW\nalpha\nbetaX\n";
  seedSourceFile(path, original);
  await using screen = await render(sourcePanel(path));
  await expect.element(screen.getByRole("textbox", { name: "Editor content" })).toBeInTheDocument();
  expect(activeFileEditor()?.getValue()).toBe(original);
  const instance = activeFileEditor()!;
  instance.setPosition({ lineNumber: 2, column: 5 });
  instance.focus();
  await userEvent.keyboard("X");
  await editorShortcut("s");
  expect(state.writeFile.mock.calls).toEqual([[fileWrite(path, typed)]]);
  expect(instance.getValue()).toBe(typed);
  expect(unsavedContents(path)).toBeUndefined();

  const lineTwo = [...screen.container.querySelectorAll(".line-numbers")].find(
    (element) => element.textContent === "2",
  );
  expect(lineTwo).toBeTruthy();
  await userEvent.click(lineTwo!);
  await userEvent.fill(screen.getByRole("textbox", { name: "Comment on lines L2" }), "Check beta");
  await userEvent.click(screen.getByRole("button", { name: "Comment", exact: true }));
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.reviewComments).toEqual([
    expect.objectContaining({ startIndex: 1, endIndex: 1, text: "Check beta", diff: "betaX" }),
  ]);

  instance.setPosition({ lineNumber: 2, column: 6 });
  instance.focus();

  await act(() => {
    // A completed read clears the saved overlay before its new contents reach the editor.
    clearProjectFileQueryData(environmentId, "/workspace", path);
    seedSourceFile(path, reloaded);
  });
  expect(instance.getValue()).toBe(reloaded);
  expect(unsavedContents(path)).toBeUndefined();
  expect(instance.getPosition()).toMatchObject({ lineNumber: 3, column: 6 });
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.reviewComments).toEqual([
    expect.objectContaining({ startIndex: 2, endIndex: 2, text: "Check beta", diff: "betaX" }),
  ]);

  await editorShortcut("z");
  expect(instance.getValue()).toBe(reloaded);
  expect(unsavedContents(path)).toBeUndefined();
  await editorShortcut("s");
  expect(state.writeFile).toHaveBeenCalledOnce();

  await userEvent.keyboard("Y");
  expect(instance.getValue()).toBe("NEW\nalpha\nbetaXY\n");
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.reviewComments).toEqual([
    expect.objectContaining({ startIndex: 2, endIndex: 2, text: "Check beta", diff: "betaXY" }),
  ]);
  await editorShortcut("z");
  expect(instance.getValue()).toBe(reloaded);
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.reviewComments).toEqual([
    expect.objectContaining({ startIndex: 2, endIndex: 2, text: "Check beta", diff: "betaX" }),
  ]);
  await editorShortcut("z");
  expect(instance.getValue()).toBe(reloaded);
});

it.each([
  {
    label: "CRLF line endings",
    path: "undo-crlf.txt",
    reloaded: "alpha\r\nbetaX\r\n",
  },
  {
    label: "a UTF-8 BOM",
    path: "undo-bom.txt",
    reloaded: "\uFEFFalpha\nbetaX\n",
  },
])(
  "clears prior undo history when an outside reload changes only $label",
  async ({ path, reloaded }) => {
    using _settings = setup();
    const original = "alpha\nbeta\n";
    const typed = "alpha\nbetaX\n";
    seedSourceFile(path, original);
    await using screen = await render(sourcePanel(path));
    await expect
      .element(screen.getByRole("textbox", { name: "Editor content" }))
      .toBeInTheDocument();
    const instance = activeFileEditor()!;
    instance.setPosition({ lineNumber: 2, column: 5 });
    instance.focus();
    await userEvent.keyboard("X");
    await editorShortcut("s");
    expect(state.writeFile.mock.calls).toEqual([[fileWrite(path, typed)]]);
    expect(unsavedContents(path)).toBeUndefined();

    await act(() => {
      clearProjectFileQueryData(environmentId, "/workspace", path);
      seedSourceFile(path, reloaded);
    });
    expect(unsavedContents(path)).toBeUndefined();

    using _timers = fakeTimers();
    await editorShortcut("z");
    const unsavedAfterUndo = unsavedContents(path);
    await vi.advanceTimersByTimeAsync(600);
    expect(state.writeFile).toHaveBeenCalledOnce();
    expect(unsavedAfterUndo).toBeUndefined();
    expect(unsavedContents(path)).toBeUndefined();
    expect(instance.getModel()?.getValue(undefined, true)).toBe(reloaded);
  },
);

it("preserves undo history when a completed read echoes the saved file unchanged", async () => {
  using _settings = setup();
  const path = "undo-echo.txt";
  const original = "alpha\nbeta\n";
  const typed = "alpha\nbetaX\n";
  seedSourceFile(path, original);
  await using screen = await render(sourcePanel(path));
  await expect.element(screen.getByRole("textbox", { name: "Editor content" })).toBeInTheDocument();
  const instance = activeFileEditor()!;
  instance.setPosition({ lineNumber: 2, column: 5 });
  instance.focus();
  await userEvent.keyboard("X");
  await editorShortcut("s");
  expect(state.writeFile.mock.calls).toEqual([[fileWrite(path, typed)]]);
  expect(unsavedContents(path)).toBeUndefined();

  await act(() => {
    clearProjectFileQueryData(environmentId, "/workspace", path);
    seedSourceFile(path, typed);
  });
  expect(instance.getValue()).toBe(typed);
  expect(unsavedContents(path)).toBeUndefined();

  await editorShortcut("z");
  expect(instance.getValue()).toBe(original);
  expect(unsavedContents(path)).toBe(original);
});

it("keeps the cursor and undo history as typing updates the local file copy", async () => {
  using _settings = setup();
  const path = "typing.txt";
  seedSourceFile(path, "start end");
  const save = Promise.withResolvers<ReturnType<typeof AsyncResult.success>>();
  state.writeFile.mockReturnValue(save.promise);
  using _save = { [Symbol.dispose]: () => save.resolve(AsyncResult.success(undefined)) };
  await using screen = await render(sourcePanel(path));
  await expect.element(screen.getByRole("textbox", { name: "Editor content" })).toBeInTheDocument();
  expect(activeFileEditor()?.getValue()).toBe("start end");
  const instance = activeFileEditor()!;
  instance.setPosition({ lineNumber: 1, column: 7 });
  instance.focus();

  await userEvent.keyboard("a");
  expect(unsavedContents(path)).toBe("start aend");
  expect(instance.getPosition()?.column).toBe(8);
  await userEvent.keyboard("b");
  expect(unsavedContents(path)).toBe("start abend");
  expect(instance.getPosition()?.column).toBe(9);
  await editorShortcut("z");
  expect(instance.getValue()).toBe("start end");
  expect(unsavedContents(path)).toBe("start end");
  await screen.unmount();
  await act(() => save.resolve(AsyncResult.success(undefined)));
  expect(state.writeFile).toHaveBeenLastCalledWith(fileWrite(path, "start end"));
});

it("flushes pending text to each file when switching files and closing the panel", async () => {
  using _settings = setup();
  seedSourceFile("first.txt", "first");
  seedSourceFile("second.txt", "second");
  const firstSave = Promise.withResolvers<ReturnType<typeof AsyncResult.success>>();
  const secondSave = Promise.withResolvers<ReturnType<typeof AsyncResult.success>>();
  state.writeFile.mockReturnValueOnce(firstSave.promise).mockReturnValueOnce(secondSave.promise);
  using _saves = {
    [Symbol.dispose]() {
      firstSave.resolve(AsyncResult.success(undefined));
      secondSave.resolve(AsyncResult.success(undefined));
    },
  };
  await using screen = await render(sourcePanel("first.txt"));
  await expect.element(screen.getByRole("textbox", { name: "Editor content" })).toBeInTheDocument();
  expect(activeFileEditor()?.getValue()).toBe("first");
  activeFileEditor()!.focus();
  await userEvent.keyboard("a");
  await editorShortcut("s");
  await userEvent.keyboard("b");
  expect(unsavedContents("first.txt")).toBe("abfirst");
  expect(state.writeFile.mock.calls).toEqual([[fileWrite("first.txt", "afirst")]]);

  await screen.rerender(sourcePanel("second.txt"));
  expect(activeFileEditor()?.getValue()).toBe("second");
  activeFileEditor()!.focus();
  await userEvent.keyboard("c");
  await editorShortcut("s");
  await userEvent.keyboard("d");
  expect(unsavedContents("second.txt")).toBe("cdsecond");
  expect(state.writeFile.mock.calls).toEqual([
    [fileWrite("first.txt", "afirst")],
    [fileWrite("second.txt", "csecond")],
  ]);

  await screen.unmount();
  await act(() => {
    firstSave.resolve(AsyncResult.success(undefined));
    secondSave.resolve(AsyncResult.success(undefined));
  });
  expect(state.writeFile.mock.calls).toEqual([
    [fileWrite("first.txt", "afirst")],
    [fileWrite("second.txt", "csecond")],
    [fileWrite("first.txt", "abfirst")],
    [fileWrite("second.txt", "cdsecond")],
  ]);
  expect(unsavedContents("first.txt")).toBeUndefined();
  expect(unsavedContents("second.txt")).toBeUndefined();
});

describe("source file focus", () => {
  it("hands panel focus to the file's editor, which owns mod+f", async () => {
    using _settings = setup();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    using _style = { [Symbol.dispose]: () => style.remove() };
    const panel = () => (
      <div {...workspaceAreaProps("panel", 1, "Workspace panel")}>
        <div data-right-panel-surface-content>{filePreview("server.ts")}</div>
      </div>
    );
    const editorHasFocus = () => expect(activeFileEditor()?.hasTextFocus()).toBe(true);

    await using screen = await render(panel());
    const focus = createWorkspaceFocusController(document);
    using _focus = { [Symbol.dispose]: focus.dispose };
    expect(focus.focus("panel")).toBe(true);
    setFile({
      relativePath: "server.ts",
      contents: "const server = 1;\n",
      byteLength: 18,
      truncated: false,
    });
    await screen.rerender(panel());
    await vi.waitFor(editorHasFocus);
    await userEvent.keyboard("x");
    await userEvent.keyboard(
      isMacPlatform(navigator.platform) ? "{Meta>}s{/Meta}" : "{Control>}s{/Control}",
    );
    expect(state.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ contents: "xconst server = 1;\n" }),
      }),
    );
    await vi.waitFor(() => expect(activeFileEditor()?.getValue()).toContain("xconst server"));

    (deepActiveElement() as HTMLElement).blur();
    expect(focus.focus("panel", false)).toBe(true);
    await vi.waitFor(editorHasFocus);
    await userEvent.keyboard(
      isMacPlatform(navigator.platform) ? "{Meta>}f{/Meta}" : "{Control>}f{/Control}",
    );
    await vi.waitFor(() => expect(deepActiveElement()?.closest(".find-widget")).toBeTruthy());

    const findField = deepActiveElement() as HTMLTextAreaElement;
    await userEvent.keyboard("server");
    findField.blur();
    expect(focus.focus("panel", false)).toBe(true);
    await vi.waitFor(editorHasFocus);
    await userEvent.keyboard("ab");
    await vi.waitFor(() => expect(activeFileEditor()?.getValue()).toContain("xabconst server"));
    expect(findField.value).toBe("server");
    await vi.waitFor(() =>
      expect(state.writeFile).toHaveBeenLastCalledWith(
        expect.objectContaining({
          input: expect.objectContaining({ contents: "xabconst server = 1;\n" }),
        }),
      ),
    );
    editorHasFocus();
  });

  it("does not undo a reload from disk back over the reloaded file", async () => {
    using _settings = setup();
    seedSourceFile("server.ts", "const server = 1;\n");
    await using _screen = await render(sourcePanel("server.ts"));
    await vi.waitFor(() => expect(activeFileEditor()?.getValue()).toContain("server = 1"));
    await act(() => seedSourceFile("server.ts", "const server = 2;\n"));
    await vi.waitFor(() => expect(activeFileEditor()?.getValue()).toContain("server = 2"));

    activeFileEditor()!.focus();
    await editorShortcut("z");
    expect(unsavedContents("server.ts")).toBeUndefined();
    expect(activeFileEditor()?.getValue()).toContain("server = 2");
  });

  it("does not rewrite a file with mixed line endings reloaded from disk", async () => {
    using _settings = setup();
    seedSourceFile("server.ts", "const server = 1;\n");
    await using _screen = await render(sourcePanel("server.ts"));
    await vi.waitFor(() => expect(activeFileEditor()?.getValue()).toContain("server = 1"));
    await act(() => seedSourceFile("server.ts", "const server = 2;\r\nconst port = 3;\n"));
    await vi.waitFor(() => expect(activeFileEditor()?.getValue()).toContain("port = 3"));
    expect(getOptimisticProjectFileQueryData(environmentId, "/workspace", "server.ts")).toBeNull();
    expect(state.writeFile).not.toHaveBeenCalled();
  });
});

describe("source file scroll", () => {
  it("returns a file tab to where it was scrolled after another file was shown", async () => {
    using _settings = setup();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    using _style = { [Symbol.dispose]: () => style.remove() };
    const sourceFile = (relativePath: string, lines: number) => {
      const contents = Array.from({ length: lines }, (_, i) => `const line${i} = ${i};`).join("\n");
      setFile({ relativePath, contents, byteLength: contents.length, truncated: false });
      // The app mounts under StrictMode, whose remount must not wipe the saved offset.
      return (
        <StrictMode>
          <div style={{ height: 400, display: "flex", flexDirection: "column" }}>
            {filePreview(
              relativePath,
              null,
              relativePath === "a.ts" ? { line: 30, requestId: 1 } : null,
            )}
          </div>
        </StrictMode>
      );
    };
    await using screen = await render(sourceFile("a.ts", 2000));
    await vi.waitFor(() => expect(activeFileEditor()?.getScrollHeight()).toBeGreaterThan(5000));
    activeFileEditor()!.setPosition({ lineNumber: 250, column: 4 });
    activeFileEditor()!.setScrollTop(4200);

    await screen.rerender(sourceFile("b.ts", 1500));
    await vi.waitFor(() => expect(activeFileEditor()?.getScrollTop()).toBe(0));
    await screen.rerender(sourceFile("a.ts", 2000));

    await vi.waitFor(() => expect(activeFileEditor()?.getScrollTop()).toBe(4200));
    expect(activeFileEditor()?.getPosition()).toMatchObject({ lineNumber: 250, column: 4 });
  });

  it("centers a linked line in a scrolled read-only file, and again when the viewer is rebuilt", async () => {
    using _settings = setup();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    using _style = { [Symbol.dispose]: () => style.remove() };
    await preloadHighlighter({ themes: Object.values(DEFAULT_THEMES), langs: ["text"] });
    // Wrapped lines of differing lengths, so the viewer estimates heights until it measures them.
    const contents = Array.from(
      { length: 140 },
      (_, i) =>
        `Line ${i + 1}. ${"Notes that wrap across the preview. ".repeat(2 + ((i * 7) % 9))}`,
    ).join("\n");
    // A file outside the workspace is read-only, which CodeView renders.
    const hostFile = (reveal: { line: number; requestId: number } | null) => {
      const relativePath = "/outside/notes.txt";
      setFile({ relativePath, contents, byteLength: contents.length, truncated: false });
      return (
        <div style={{ height: 400, width: 500, display: "flex", flexDirection: "column" }}>
          {filePreview(relativePath, null, reveal)}
        </div>
      );
    };
    const scroller = () => document.querySelector<HTMLElement>(".file-preview-virtualizer");
    const row = (line: number) =>
      document.querySelector("diffs-container")?.shadowRoot?.querySelector(`[data-line="${line}"]`);
    const middle = (element: Element | null | undefined) => {
      const rect = element?.getBoundingClientRect();
      return rect ? (rect.top + rect.bottom) / 2 : Number.NaN;
    };
    const lineIsCentered = () =>
      expect(Math.abs(middle(row(82)) - middle(scroller()))).toBeLessThan(2);

    await using screen = await render(hostFile(null));
    await vi.waitFor(() => expect(scroller()?.scrollHeight).toBeGreaterThan(3000));
    scroller()!.scrollTop = 2500;
    // The viewer has moved its window of mounted rows to the new offset.
    await vi.waitFor(() => expect(row(1)).toBeNull());

    await screen.rerender(hostFile({ line: 82, requestId: 1 }));
    await vi.waitFor(lineIsCentered);

    // Starting the worker pool unmounts the viewer and mounts a new one.
    state.diffWorkersReady = false;
    await screen.rerender(hostFile({ line: 82, requestId: 1 }));
    await vi.waitFor(() => expect(scroller()).toBeNull());
    state.diffWorkersReady = true;
    await screen.rerender(hostFile({ line: 82, requestId: 1 }));
    await vi.waitFor(lineIsCentered);
  });

  it.each([
    {
      label: "keeps a downward drag from a scrolled position",
      startLine: 65,
      initialScrollLine: 65,
      direction: "down" as const,
      targetFirstVisible: 101,
      expectedIncludedLine: 121,
    },
    {
      label: "keeps a downward drag past the visible lines",
      startLine: 5,
      initialScrollLine: null,
      direction: "down" as const,
      targetFirstVisible: 101,
      expectedIncludedLine: 121,
    },
    {
      label: "keeps an upward drag past the visible lines",
      startLine: 385,
      initialScrollLine: 385,
      direction: "up" as const,
      targetFirstVisible: 201,
      expectedIncludedLine: 290,
    },
  ])(
    "$label",
    async ({
      label,
      startLine,
      initialScrollLine,
      direction,
      targetFirstVisible,
      expectedIncludedLine,
    }) => {
      using _settings = setup();
      localStorage.setItem("t3code.renderMarkdown", "false");
      const style = document.createElement("style");
      style.textContent = appCss;
      document.head.append(style);
      using _style = { [Symbol.dispose]: () => style.remove() };

      const lines = Array.from({ length: 400 }, (_, index) => `line ${index + 1} markdown content`);
      const contents = `${lines.join("\n")}\n`;
      setFile({
        relativePath: "notes.md",
        contents,
        byteLength: contents.length,
        truncated: false,
      });

      await using _screen = await render(
        <div style={{ width: 560, height: 400, display: "flex", flexDirection: "column" }}>
          {/* Each case gets its own thread so it does not resume the previous case's scroll. */}
          {filePreview("notes.md", null, null, { environmentId, threadId: ThreadId.make(label) })}
        </div>,
      );

      await vi.waitFor(() => expect(activeFileEditor()?.getScrollHeight()).toBeGreaterThan(5000));
      const instance = activeFileEditor()!;
      if (initialScrollLine !== null) {
        if (direction === "up") instance.setScrollTop(instance.getScrollHeight());
        else instance.revealLineNearTop(initialScrollLine);
      }
      const startPosition = () =>
        instance.getScrolledVisiblePosition({ lineNumber: startLine, column: 4 });
      const viewport = instance.getDomNode()!.getBoundingClientRect();
      await vi.waitFor(() => {
        const top = startPosition()?.top ?? -1;
        expect(top).toBeGreaterThanOrEqual(0);
        expect(top).toBeLessThan(viewport.height);
      });
      const nearEdgeY = direction === "down" ? viewport.bottom - 5 : viewport.top + 5;
      const outsideEdgeY = direction === "down" ? viewport.bottom + 60 : viewport.top - 60;
      const frame = window.frameElement?.getBoundingClientRect();
      const mouse = (type: "mousePressed" | "mouseMoved" | "mouseReleased", x: number, y: number) =>
        cdp().send("Input.dispatchMouseEvent", {
          type,
          x: x + (frame?.left ?? 0),
          y: y + (frame?.top ?? 0),
          button: "left",
          buttons: type === "mouseReleased" ? 0 : 1,
          clickCount: 1,
        });

      const position = startPosition()!;
      const x = viewport.left + position.left;
      await mouse("mousePressed", x, viewport.top + position.top + position.height / 2);
      await mouse("mouseMoved", x, nearEdgeY);
      await mouse("mouseMoved", x, outsideEdgeY);
      await vi.waitFor(() => {
        const firstVisible = instance.getVisibleRanges()[0]?.startLineNumber;
        if (direction === "down") {
          expect(firstVisible).toBeGreaterThanOrEqual(targetFirstVisible);
        } else {
          expect(firstVisible).toBeLessThanOrEqual(targetFirstVisible);
        }
        const selection = instance.getSelection()!;
        expect(instance.getModel()!.getValueInRange(selection)).toContain(
          `line ${expectedIncludedLine} markdown content`,
        );
      });
      await mouse("mouseReleased", x, outsideEdgeY);

      const selection = instance.getSelection()!;
      expect(selection.selectionStartLineNumber).toBe(startLine);
      const copied = instance.getModel()!.getValueInRange(selection);
      expect(copied).toContain(`line ${expectedIncludedLine} markdown content`);
    },
  );
});

describe("rendered Markdown task saves", () => {
  it("renders the whole file of a truncated read, read-only", async () => {
    using _settings = setup();
    state.assetUrl = {
      _tag: "Success",
      url: "/assets/tasks.md",
      expiresAt: Number.MAX_SAFE_INTEGER,
    };
    const realFetch = globalThis.fetch;
    using _fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) =>
        new URL(String(input), location.href).pathname === "/assets/tasks.md"
          ? Promise.resolve(
              new Response("- [ ] Keep the rest of this file\n\nPast the first megabyte\n"),
            )
          : realFetch(input, init),
      );
    await using screen = await render(markdownPreview(true));
    await expect.element(screen.getByText("Past the first megabyte")).toBeVisible();
    const checkbox = screen.container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox.disabled).toBe(true);
    await act(async () => checkbox.click());
    expect(getOptimisticProjectFileQueryData(environmentId, "/workspace", "tasks.md")).toBeNull();
    expect(state.writeFile).not.toHaveBeenCalled();
  });

  it("still toggles and saves tasks from a complete read", async () => {
    using _settings = setup();
    await using screen = await render(markdownPreview(false));
    // The virtualized list mounts its pieces after measuring the viewport.
    await expect.element(screen.getByRole("checkbox")).toBeInTheDocument();
    using _timers = fakeTimers();
    const checkbox = screen.container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox).not.toBeNull();
    expect(checkbox.disabled).toBe(false);
    await act(async () => checkbox.click());
    await vi.advanceTimersByTimeAsync(500);
    expect(state.writeFile).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: {
        cwd: "/workspace",
        relativePath: "tasks.md",
        contents: "- [x] Keep the rest of this file\n",
      },
    });
  });
});

describe("workspace document previews", () => {
  it("keeps an unchanged document loaded when another workspace change lands", async () => {
    using _settings = setup();
    await using screen = await render(documentPreview("mutation-1", "revision-1"));
    const preview = screen.getByTestId("office-preview");
    await expect.element(preview).toHaveTextContent("/assets/report.docx?mint=1");
    const loaded = preview.element();

    await screen.rerender(documentPreview("mutation-2", "revision-1"));

    expect(state.mintUrl, "an unchanged document re-minted its URL").toHaveBeenCalledOnce();
    expect(screen.container.contains(loaded), "an unchanged document was remounted").toBe(true);
  });

  it("loads the new bytes when the document itself changes", async () => {
    using _settings = setup();
    await using screen = await render(documentPreview("mutation-1", "revision-1"));
    const preview = screen.getByTestId("office-preview");
    await expect.element(preview).toHaveTextContent("/assets/report.docx?mint=1");

    await screen.rerender(documentPreview("mutation-2", "revision-2"));

    await expect.element(preview).toHaveTextContent("/assets/report.docx?mint=2");
  });
});

describe("open file in preview browser", () => {
  it("mints a fresh asset URL on every click so the browser cannot reuse cached bytes", async () => {
    using _settings = setup();
    setFile({
      relativePath: "page.html",
      contents: "<h1>page</h1>",
      byteLength: 13,
      truncated: false,
    });
    await using screen = await render(filePreview("page.html"));
    const button = screen.getByRole("button", { name: "Open file in preview browser" });

    await userEvent.click(button);
    await vi.waitFor(() => expect(state.openedBrowserUrls).toHaveLength(1));
    await userEvent.click(button);
    await vi.waitFor(() => expect(state.openedBrowserUrls).toHaveLength(2));

    expect(state.openedBrowserUrls[1], "the second click reused the first signed URL").not.toBe(
      state.openedBrowserUrls[0],
    );
  });
});

describe("workspace browser preview refresh", () => {
  it.each([
    {
      label: "reloads a rendered HTML preview on refresh when fileRevision advances",
      relativePath: "page.html",
      workspaceMutationId: null as string | null,
      withFileRevision: true,
    },
  ])("$label", async ({ relativePath, workspaceMutationId, withFileRevision }) => {
    using _settings = setup();
    using _native = vi.spyOn(navigator, "pdfViewerEnabled", "get").mockReturnValue(true);
    localStorage.setItem("t3code.fileExplorerOpen", "true");
    const isPdf = relativePath.endsWith(".pdf");
    const mediaType = isPdf ? "application/pdf" : "text/html";
    const v1Url = `data:${mediaType},v1`;
    const v2Url = `data:${mediaType},v2`;
    if (!isPdf) {
      setFile({
        relativePath,
        contents: "<h1>v1</h1>",
        byteLength: 11,
        truncated: false,
      });
    }
    const seenRevisions: Array<string | null | undefined> = [];
    state.assetUrlForRevision = (revision) => {
      seenRevisions.push(revision);
      const refreshed = revision !== workspaceMutationId;
      return {
        _tag: "Success",
        url: refreshed ? v2Url : v1Url,
        expiresAt: Number.MAX_SAFE_INTEGER,
        ...(withFileRevision ? { fileRevision: refreshed ? "rev-2" : "rev-1" } : {}),
      };
    };

    await using screen = await render(filePreview(relativePath, workspaceMutationId));
    const shownIframeSrc = () =>
      screen.container.querySelector('iframe:not([aria-hidden="true"])')?.getAttribute("src");
    await vi.waitFor(() => expect(shownIframeSrc()?.startsWith(v1Url)).toBe(true));

    await userEvent.click(screen.getByRole("button", { name: "Refresh workspace files" }));

    await vi.waitFor(() => expect(shownIframeSrc()?.startsWith(v2Url)).toBe(true));
    expect(seenRevisions.at(-1)).not.toBe(workspaceMutationId);
    if (isPdf) expect(state.fileRefresh).not.toHaveBeenCalled();
    else expect(state.fileRefresh).toHaveBeenCalledOnce();
  });
});

describe("rendered Markdown select all", () => {
  it("copies the whole chunked file with its own line endings", async () => {
    using _settings = setup();
    const contents = `first\r\r# ${"x\r\r# ".repeat(2_000)}end`;
    await using _screen = await render(
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        {markdownPreview(false, contents, "cr.md")}
      </div>,
    );
    const firstChunk = await vi.waitFor(() => {
      const first = document.querySelector("h1");
      expect(first).not.toBeNull();
      return first!;
    });
    await userEvent.click(firstChunk);
    await userEvent.keyboard(
      isMacPlatform(navigator.platform) ? "{Meta>}a{/Meta}" : "{Control>}a{/Control}",
    );
    let copied: string | undefined;
    const read = (event: ClipboardEvent) => {
      copied = event.clipboardData?.getData("text/plain");
    };
    window.addEventListener("copy", read);
    using _listener = { [Symbol.dispose]: () => window.removeEventListener("copy", read) };
    document.execCommand("copy");
    expect(copied).toBe(contents);
  });
});

describe("rendered Markdown relative images", () => {
  it.each([["2026-11-23T14:05/README.md", "/workspace/2026-11-23T14:05/diagram.png"]])(
    "resolves relative images in %s against its folder",
    async (relativePath, expectedPath) => {
      using _settings = setup();
      await using _screen = await render(
        markdownPreview(false, "![diagram](diagram.png)\n", relativePath),
      );
      await vi.waitFor(() => expect(state.assetResources).not.toHaveLength(0));
      expect(state.assetResources).toContainEqual(
        expect.objectContaining({ _tag: "media-file", path: expectedPath }),
      );
    },
  );
});
