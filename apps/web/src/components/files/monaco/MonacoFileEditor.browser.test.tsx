import { editor } from "monaco-editor/editor";
import { changeFileSaveSession } from "../fileSaveSessions";
import { DEFAULT_CLIENT_SETTINGS, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../../test/render";
import MonacoFileEditor, { type MonacoFileEditorProps } from "./MonacoFileEditor";
import { ensureMonacoSetup } from "./monacoSetup";
import { useComposerDraftStore } from "~/composerDraftStore";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  persistClientSettingsPatch,
} from "~/hooks/useSettings";
import { DEFAULT_CODE_FONT_STACK } from "~/appearanceFonts";
import { isMacPlatform } from "~/lib/utils";
import {
  applyThemePalette,
  getStandardThemeColors,
  installCustomTheme,
  removeCustomTheme,
  type ThemeDefinition,
} from "~/themePalette";
import monacoOverridesCss from "./monacoOverrides.css?raw";
import "~/index.css";

vi.mock(import("../fileSaveSessions"), () => ({
  useFileSaveSession: vi.fn(),
  changeFileSaveSession: vi.fn(),
  flushFileSaveSession: vi.fn(),
}));

function editorProps(): MonacoFileEditorProps {
  const environmentId = EnvironmentId.make("source-editor-test");
  return {
    environmentId,
    cwd: "/workspace",
    relativePath: "source.txt",
    composerDraftTarget: { environmentId, threadId: ThreadId.make("source-editor") },
    contents: Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join("\n"),
    resolvedTheme: "light",
    revealLine: 70,
    revealRequestId: 1,
    wordWrap: true,
    viewStates: new Map(),
    onPendingChange: vi.fn(),
    onEditorChange: vi.fn(),
  };
}

function surface(options: MonacoFileEditorProps) {
  return (
    <div style={{ width: 650, height: 350, display: "flex" }}>
      <MonacoFileEditor key={options.relativePath} {...options} />
    </div>
  );
}

it("uses app theme colors for the editor chrome in light and dark mode", async () => {
  const root = document.documentElement;
  const originalClass = root.className;
  using _appearance = {
    [Symbol.dispose]: () => {
      root.className = originalClass;
    },
  };

  for (const theme of ["light", "dark"] as const) {
    root.classList.toggle("light", theme === "light");
    root.classList.toggle("dark", theme === "dark");
    const contents = Array.from({ length: 12 }, (_, index) =>
      [`  config.set("key${index + 1}", value);`, "  config.save();", ""].join("\n"),
    ).join("\n");
    await using screen = await render(
      surface({ ...editorProps(), contents, resolvedTheme: theme, revealLine: null }),
    );
    const element = screen.container.querySelector<HTMLElement>(".monaco-editor")!;
    const chrome = element.closest("[data-monaco-file-surface]")!;
    const styles = getComputedStyle(element);
    const color = (name: string) =>
      styles
        .getPropertyValue(name)
        .trim()
        .replace(/\s+/g, " ")
        .replace(/\( | \)/g, (match) => match.trim());
    const foreground = color("--foreground");
    const expectedColors = {
      "--vscode-editor-lineHighlightBorder": `color-mix(in oklab, ${foreground} 10%, transparent)`,
      "--vscode-scrollbarSlider-background": `color-mix(in oklab, ${foreground} 16%, transparent)`,
    };
    const names = Object.keys(expectedColors);
    const readColors = () => Object.fromEntries(names.map((name) => [name, color(name)]));
    const surfaceValue = chrome.getAttribute("data-monaco-file-surface")!;
    chrome.removeAttribute("data-monaco-file-surface");
    const defaults = readColors();
    chrome.setAttribute("data-monaco-file-surface", surfaceValue);

    const actualColors = readColors();
    expect.soft(actualColors, theme).toEqual(expectedColors);
    for (const name of names) {
      expect.soft(actualColors[name], `${theme} ${name}`).not.toBe(defaults[name]);
    }

    const instance = editor.getEditors()[0]!;
    const ruler = element.querySelector<HTMLCanvasElement>(".decorationsOverviewRuler")!;
    const context = ruler.getContext("2d")!;
    const readRuler = () => {
      instance.render(true);
      return context.getImageData(0, 0, ruler.width, ruler.height).data;
    };
    const rulerChanged = (baseline: Uint8ClampedArray) =>
      readRuler().some((channel, index) => channel !== baseline[index]);

    instance.focus();
    const initialCursor = readRuler();
    instance.setPosition({ lineNumber: 2, column: 1 });
    expect(rulerChanged(initialCursor), `${theme} cursor mark`).toBe(true);
    const cursorOnly = readRuler();
    instance.setPosition({ lineNumber: 2, column: 5 });
    await vi.waitFor(() =>
      expect(element.querySelectorAll(".wordHighlightText").length).toBeGreaterThan(1),
    );
    expect.soft(rulerChanged(cursorOnly), `${theme} word occurrences`).toBe(false);

    instance.trigger("keyboard", "editor.actions.findWithArgs", { searchString: "save" });
    await vi.waitFor(() =>
      expect(element.querySelectorAll(".findMatch").length).toBeGreaterThan(1),
    );
    instance.setPosition({ lineNumber: 2, column: 5 });
    expect(rulerChanged(cursorOnly), `${theme} find matches`).toBe(true);
  }
});

function colorDistance(first: Uint8ClampedArray, second: Uint8ClampedArray) {
  return Math.hypot(first[0]! - second[0]!, first[1]! - second[1]!, first[2]! - second[2]!);
}

async function capturePixels(element: HTMLElement) {
  const bounds = element.getBoundingClientRect();
  const base64 = await page.screenshot({ element, save: false, scale: "css" });
  const image = new Image();
  image.src = `data:image/png;base64,${base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  return (x: number, y: number) =>
    context.getImageData(Math.floor(x - bounds.left), Math.floor(y - bounds.top), 1, 1).data;
}

function compositeColor(background: ImageData["data"], color: string) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d")!;
  context.putImageData(new ImageData(background, 1, 1), 0, 0);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  return context.getImageData(0, 0, 1, 1).data;
}

function luminance(color: Uint8ClampedArray) {
  const [red, green, blue] = Array.from(color.slice(0, 3), (byte) => {
    const channel = byte / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

function contrast(first: Uint8ClampedArray, second: Uint8ClampedArray) {
  const a = luminance(first) + 0.05;
  const b = luminance(second) + 0.05;
  return Math.max(a, b) / Math.min(a, b);
}

interface TokenThemeRule {
  readonly _mainRule: { readonly _foreground: number };
  readonly _children: ReadonlyMap<string, TokenThemeRule>;
}

interface ResolvedTokenTheme {
  readonly _root: TokenThemeRule;
  getColorMap(): ReadonlyArray<{ toString(): string } | undefined>;
}

function syntaxForegrounds(instance: editor.ICodeEditor) {
  // The color map also contains backgrounds and superseded colors. Read the resolved rules.
  const { _themeService } = instance as editor.ICodeEditor & {
    _themeService: { getColorTheme(): { tokenTheme: ResolvedTokenTheme } };
  };
  const { tokenTheme } = _themeService.getColorTheme();
  const colors = tokenTheme.getColorMap();
  const foregrounds = new Set<string>();
  const visit = (rule: TokenThemeRule) => {
    foregrounds.add(colors[rule._mainRule._foreground]!.toString());
    rule._children.forEach(visit);
  };
  visit(tokenTheme._root);

  for (const sheet of document.querySelectorAll<HTMLStyleElement>("style.monaco-colors")) {
    for (const rule of sheet.sheet!.cssRules) {
      if (
        rule instanceof CSSStyleRule &&
        /^\.monaco-editor \.(?:bracket-highlighting-\d+|unexpected-closing-bracket)$/.test(
          rule.selectorText,
        )
      ) {
        foregrounds.add(rule.style.color);
      }
    }
  }
  return foregrounds;
}

async function assertEditorHighlightRules(element: HTMLElement, label: string) {
  const chrome = element.closest("[data-monaco-file-surface]")!;
  const styles = getComputedStyle(element);
  const color = (name: string) => styles.getPropertyValue(name).trim();
  const clear = new Uint8ClampedArray(4);
  const background = compositeColor(clear, color("--vscode-editor-background"));
  const foregrounds = syntaxForegrounds(editor.getEditors()[0]!);
  foregrounds.add(color("--vscode-editor-foreground"));
  expect(foregrounds.size).toBeGreaterThan(1);
  const checkContrast = (name: string, fill: ImageData["data"]) => {
    const failures = [...foregrounds].flatMap((foreground) => {
      const ratio = contrast(compositeColor(fill, foreground), fill);
      return ratio < 3 ? [`${foreground}: ${ratio.toFixed(2)}:1`] : [];
    });
    expect.soft(failures, `${label} ${name} requires 3:1 contrast`).toEqual([]);
  };

  const isFill = (name: string) =>
    /^--vscode-editor-(?!background$).*Background$/.test(name) ||
    /^--vscode-editor(?:BracketMatch|UnicodeHighlight|Error|Warning|Info)-background$/.test(name);
  const isBorder = (name: string) =>
    /^--vscode-editor-.*Border$/.test(name) ||
    /^--vscode-editor(?:BracketMatch|UnicodeHighlight)-border$/.test(name);
  const decorations = Array.from(styles).filter((name) => isFill(name) || isBorder(name));
  expect(decorations).toContain("--vscode-editor-rangeHighlightBackground");
  expect(decorations).toContain("--vscode-editor-lineHighlightBackground");
  expect(decorations).toContain("--vscode-editor-findMatchBackground");
  expect(decorations).toContain("--vscode-editor-findMatchBorder");
  const surfaceValue = chrome.getAttribute("data-monaco-file-surface")!;
  chrome.removeAttribute("data-monaco-file-surface");
  const defaults = new Map(decorations.map((name) => [name, color(name)]));
  chrome.setAttribute("data-monaco-file-surface", surfaceValue);

  const decoration = (name: string) => color(`--vscode-editor-${name}`);
  const occurrences = new Set([
    "wordHighlight",
    "wordHighlightStrong",
    "wordHighlightText",
    "selectionHighlight",
  ]);
  const highlightRoles = [
    ["selection", "inactiveSelection"],
    [...occurrences],
    ["findMatch"],
    ["findMatchHighlight"],
    ["lineHighlight"],
  ];
  const fills = new Map(
    highlightRoles
      .flat()
      .map((name) => [name, compositeColor(background, decoration(`${name}Background`))]),
  );
  for (const [index, role] of highlightRoles.entries()) {
    const otherRoles = highlightRoles.slice(index + 1).flat();
    for (const first of role) {
      for (const second of otherRoles) {
        expect
          .soft(
            colorDistance(fills.get(first)!, fills.get(second)!),
            `${label} ${first} vs ${second} RGB distance`,
          )
          .toBeGreaterThan(40);
      }
    }
  }
  for (const name of decorations) {
    const tint = color(name);
    const pixel = compositeColor(clear, tint);
    const stock = defaults.get(name);
    const occurrence = name.match(/^--vscode-editor-(.+)Background$/)?.[1];
    if (stock && !(occurrence && occurrences.has(occurrence) && pixel[3] === 0)) {
      expect
        .soft(pixel, `${label} ${name} uses a stock color (${stock})`)
        .not.toEqual(compositeColor(clear, stock));
    }
    const alpha = pixel[3]!;
    expect.soft(alpha, `${label} ${name} opacity`).toBeLessThan(255);
    if (!isFill(name)) continue;
    if (occurrence && occurrences.has(occurrence) && alpha === 0) {
      const border = compositeColor(background, decoration(`${occurrence}Border`));
      expect
        .soft(colorDistance(border, background), `${label} ${occurrence} border visibility`)
        .toBeGreaterThan(35);
      continue;
    }
    if (name === "--vscode-editor-rangeHighlightBackground") {
      expect.soft(alpha, `${label} duplicate full-line range highlight`).toBe(0);
      continue;
    }
    const fill = compositeColor(background, tint);
    expect.soft(colorDistance(fill, background), `${label} ${name} visibility`).toBeGreaterThan(35);
    checkContrast(name, fill);
  }

  const revealedLine = await vi.waitFor(() => {
    const line = element.querySelector(".file-editor-revealed-line");
    expect(line).toBeTruthy();
    return line!;
  });
  const revealFill = compositeColor(background, getComputedStyle(revealedLine).backgroundColor);
  expect
    .soft(colorDistance(revealFill, background), `${label} revealed line visibility`)
    .toBeGreaterThan(35);
  checkContrast("revealed line", revealFill);

  for (const base of ["selection", "inactiveSelection", "lineHighlight"]) {
    const underlay = compositeColor(background, decoration(`${base}Background`));
    for (const match of ["findMatch", "findMatchHighlight", "wordHighlightText"]) {
      checkContrast(
        `${base} under ${match}`,
        compositeColor(underlay, decoration(`${match}Background`)),
      );
    }
  }
  const currentMatch = compositeColor(background, decoration("findMatchBackground"));
  const otherMatch = compositeColor(background, decoration("findMatchHighlightBackground"));
  expect
    .soft(colorDistance(otherMatch, background), `${label} current vs other find match prominence`)
    .toBeLessThan(colorDistance(currentMatch, background));
  const border = compositeColor(background, decoration("findMatchBorder"));
  expect
    .soft(contrast(border, background), `${label} current find border`)
    .toBeGreaterThanOrEqual(3);
  return {
    currentMatch,
    currentMatchTint: compositeColor(clear, decoration("findMatchBackground")),
  };
}

function customHighlightTheme(): ThemeDefinition {
  return {
    id: "monaco-custom-palette",
    label: "Monaco Custom Palette",
    appearance: "light",
    colors: {
      ...getStandardThemeColors("light"),
      canvas: "#ffffff",
      text: "#141418",
      accent: "#6d28d9",
      messageAction: "#6d28d9",
      warning: "#00c2d1",
    },
    variants: {
      dark: {
        ...getStandardThemeColors("dark"),
        canvas: "#050508",
        text: "#f8fafc",
        accent: "#7c3aed",
        messageAction: "#7c3aed",
        warning: "#00c2d1",
      },
    },
  };
}

it("derives every Monaco override color from semantic theme tokens", () => {
  const rawPaletteVariables = monacoOverridesCss.match(/--color-[a-z-]+-\d+\b/gi) ?? [];
  expect(rawPaletteVariables).toEqual([]);
});

it.each(["light", "dark"] as const)(
  "keeps every syntax color readable on editor highlights in %s mode",
  async (theme) => {
    const root = document.documentElement;
    const originalClass = root.className;
    using _appearance = {
      [Symbol.dispose]: () => {
        root.className = originalClass;
      },
    };
    root.classList.toggle("light", theme === "light");
    root.classList.toggle("dark", theme === "dark");
    await using screen = await render(
      surface({
        ...editorProps(),
        relativePath: "palette.ts",
        contents: 'import { value } from "./value";',
        resolvedTheme: theme,
        revealLine: 1,
      }),
    );
    const element = screen.container.querySelector<HTMLElement>(".monaco-editor")!;
    await assertEditorHighlightRules(element, theme);
  },
);

it.each(["light", "dark"] as const)(
  "keeps editor highlights readable and theme-aware under a custom palette in %s mode",
  async (theme) => {
    const root = document.documentElement;
    const originalClass = root.className;
    const customTheme = customHighlightTheme();
    removeCustomTheme(customTheme.id);
    using _appearance = {
      [Symbol.dispose]: () => {
        applyThemePalette("system", "light");
        removeCustomTheme(customTheme.id);
        root.className = originalClass;
      },
    };
    root.classList.toggle("light", theme === "light");
    root.classList.toggle("dark", theme === "dark");
    applyThemePalette("system", theme);
    await using screen = await render(
      surface({
        ...editorProps(),
        relativePath: "palette.ts",
        contents: 'import { value } from "./value";',
        resolvedTheme: theme,
        revealLine: 1,
      }),
    );
    const element = screen.container.querySelector<HTMLElement>(".monaco-editor")!;
    const styles = getComputedStyle(element);
    const clear = new Uint8ClampedArray(4);
    const defaultWarning = styles.getPropertyValue("--warning").trim();
    const defaultFindMatchTint = compositeColor(
      clear,
      styles.getPropertyValue("--vscode-editor-findMatchBackground").trim(),
    );

    installCustomTheme(customTheme);
    applyThemePalette(customTheme.id, theme);

    expect(styles.getPropertyValue("--warning").trim()).not.toBe(defaultWarning);
    const { currentMatchTint } = await assertEditorHighlightRules(element, `${theme} custom`);
    expect(
      colorDistance(currentMatchTint, defaultFindMatchTint),
      `${theme} current find match changes when --warning changes`,
    ).toBeGreaterThan(40);
  },
);

it.each(["light", "dark"] as const)(
  "keeps the selection and find matches visible in %s mode",
  async (theme) => {
    const root = document.documentElement;
    const originalClass = root.className;
    using _appearance = {
      [Symbol.dispose]: () => {
        root.className = originalClass;
      },
    };
    root.classList.toggle("light", theme === "light");
    root.classList.toggle("dark", theme === "dark");
    const contents = Array.from(
      { length: 12 },
      (_, index) => `import { value } from "./file${index + 1}";`,
    ).join("\n");
    await using screen = await render(
      surface({
        ...editorProps(),
        relativePath: "imports.ts",
        contents,
        resolvedTheme: theme,
        revealLine: null,
      }),
    );
    const element = screen.container.querySelector<HTMLElement>(".monaco-editor")!;
    const line = await vi.waitFor(() => {
      const secondLine = element.querySelectorAll(".view-line")[1];
      expect(secondLine).toBeTruthy();
      return secondLine!;
    });
    await userEvent.dblClick(line, { position: { x: 24, y: 9 } });
    const { selection, occurrence } = await vi.waitFor(() => {
      const selection = element.querySelector(".selected-text")!;
      expect(selection).toBeTruthy();
      const bounds = selection.getBoundingClientRect();
      const occurrence = [...element.querySelectorAll(".selectionHighlight")].find(
        (item) => item.getBoundingClientRect().top > bounds.top,
      );
      expect(occurrence).toBeTruthy();
      return { selection, occurrence: occurrence! };
    });
    expect(editor.getEditors()[0]!.getSelection()).toMatchObject({ startColumn: 1, endColumn: 7 });
    const bounds = selection.getBoundingClientRect();
    const occurrenceBounds = occurrence.getBoundingClientRect();
    const x = bounds.left + 4;
    // Sample below the glyphs and inside the decoration border.
    const y = bounds.bottom - 3;
    const selectionPixels = await capturePixels(element);
    const selectedPixel = selectionPixels(x, y);
    const occurrenceX = occurrenceBounds.left + 4;
    const occurrenceY = occurrenceBounds.bottom - 3;
    expect
      .soft(
        colorDistance(selectedPixel, selectionPixels(occurrenceX, occurrenceY)),
        "selected word RGB distance from another occurrence",
      )
      .toBeGreaterThan(40);
    expect
      .soft(
        colorDistance(
          selectionPixels(occurrenceX, occurrenceBounds.top),
          selectionPixels(occurrenceBounds.right + 250, occurrenceBounds.top),
        ),
        "occurrence outline RGB distance from the editor background",
      )
      .toBeGreaterThan(35);

    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    await userEvent.keyboard(`{${modifier}>}f{/${modifier}}`);
    const findInput = element.querySelector<HTMLTextAreaElement>(
      ".find-widget .find-part textarea",
    )!;
    expect(findInput).toBeTruthy();
    await userEvent.fill(findInput, "import");
    await userEvent.keyboard("{Enter}");
    const match = await vi.waitFor(() => {
      const matches = element.querySelectorAll(".findMatch:not(.currentFindMatch)");
      expect(matches.length).toBeGreaterThan(4);
      return matches[4]!;
    });
    const currentMatch = await vi.waitFor(() => {
      const current = element.querySelector<HTMLElement>(".currentFindMatch");
      expect(current).toBeTruthy();
      return current!;
    });
    const transparentPixel = new Uint8ClampedArray(4);
    const matchColor = getComputedStyle(match).backgroundColor;
    expect
      .soft(compositeColor(transparentPixel, matchColor)[3], "find match alpha")
      .toBeLessThan(255);
    const matchBounds = match.getBoundingClientRect();
    const matchPixels = await capturePixels(element);
    const matchY = matchBounds.bottom - 3;
    const currentBounds = currentMatch.getBoundingClientRect();
    const currentStyle = getComputedStyle(currentMatch);
    expect(currentStyle.borderTopStyle).toBe("solid");
    expect(currentStyle.borderTopWidth).toBe("2px");
    expect(getComputedStyle(match).borderTopWidth).toBe("0px");
    const currentY = currentBounds.top + 1;
    expect
      .soft(
        colorDistance(
          matchPixels(currentBounds.left + 4, currentY),
          matchPixels(matchBounds.left + 4, matchY),
        ),
        "current find match RGB distance from another match",
      )
      .toBeGreaterThan(60);
    expect
      .soft(
        colorDistance(
          matchPixels(matchBounds.left + 4, matchY),
          matchPixels(matchBounds.right + 250, matchY),
        ),
        "find match RGB distance from the editor background",
      )
      .toBeGreaterThan(35);
  },
);

it("reveals a linked line and adds a gutter comment to the prompt", async () => {
  const props = editorProps();
  await using screen = await render(surface(props));
  await vi.waitFor(() => {
    expect(screen.container.querySelector(".file-editor-revealed-line")).toBeTruthy();
  });
  const line = [...screen.container.querySelectorAll(".line-numbers")].find(
    (element) => element.textContent === "70",
  );
  expect(line).toBeTruthy();
  const instance = editor.getEditors()[0]!;
  await userEvent.click(line!);
  await userEvent.fill(screen.getByRole("textbox", { name: "Comment on lines L70" }), "Check this");
  await userEvent.click(screen.getByRole("button", { name: "Comment", exact: true }));
  expect(
    useComposerDraftStore.getState().getComposerDraft(props.composerDraftTarget)?.reviewComments,
  ).toEqual([expect.objectContaining({ startIndex: 69, endIndex: 69, text: "Check this" })]);
  expect(instance.getOption(editor.EditorOption.wordWrap)).toBe("on");
  await screen.rerender(
    surface({ ...props, wordWrap: false, contents: `Added line\n${props.contents}` }),
  );
  expect(instance.getOption(editor.EditorOption.wordWrap)).toBe("off");
  expect(instance.getModel()?.getLineContent(1)).toBe("Added line");
  expect(changeFileSaveSession).not.toHaveBeenCalled();
  expect(
    useComposerDraftStore.getState().getComposerDraft(props.composerDraftTarget)?.reviewComments,
  ).toEqual([expect.objectContaining({ startIndex: 70, endIndex: 70, diff: "line 70" })]);
});

it("uses the code font settings and updates the same editor when they change", async () => {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    fontFamilyCode: "Courier New",
    fontSizeCode: 16,
  });
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  await using _screen = await render(surface(editorProps()));
  const instance = editor.getEditors()[0]!;
  expect(instance.getOption(editor.EditorOption.fontInfo)).toMatchObject({
    fontFamily: `"Courier New", ${DEFAULT_CODE_FONT_STACK}`,
    fontSize: 16,
  });

  await act(() =>
    persistClientSettingsPatch({ fontFamilyCode: "Consolas", fontSizeCode: 12 }, async () => {}),
  );
  expect(editor.getEditors()[0]).toBe(instance);
  expect(instance.getOption(editor.EditorOption.fontInfo)).toMatchObject({
    fontFamily: `Consolas, ${DEFAULT_CODE_FONT_STACK}`,
    fontSize: 12,
  });
});

it("keeps a comment draft when a different line number is clicked", async () => {
  await using screen = await render(surface({ ...editorProps(), revealLine: null }));
  const lineNumber = (line: number) =>
    [...screen.container.querySelectorAll(".line-numbers")].find(
      (element) => element.textContent === String(line),
    );
  await vi.waitFor(() => expect(lineNumber(2)).toBeTruthy());
  await userEvent.click(lineNumber(2)!);
  const draft = screen.getByRole("textbox", { name: "Comment on lines L2" });
  await userEvent.fill(draft, "Keep this text");
  editor.getEditors()[0]!.revealLineInCenter(4, editor.ScrollType.Immediate);
  await vi.waitFor(() => expect(lineNumber(4)).toBeTruthy());
  await userEvent.click(lineNumber(4)!);
  expect((draft.query() as HTMLTextAreaElement | null)?.value).toBe("Keep this text");
  expect(screen.getByRole("textbox", { name: "Comment on lines L4" }).query()).toBeNull();
});

it("highlights TypeScript, CSS, HTML, and JSON without spawning language workers", async () => {
  const cases = [
    { relativePath: "sample.ts", contents: 'export const label = "hello";\n' },
    { relativePath: "sample.css", contents: ".card { color: #ff0000; }\n" },
    { relativePath: "sample.html", contents: '<div class="card">Hello</div>\n' },
    { relativePath: "sample.json", contents: '{"enabled": true, "count": 42}\n' },
  ] as const;

  ensureMonacoSetup();
  const getWorkerSpy = vi.spyOn(self.MonacoEnvironment!, "getWorker");
  using _restore = { [Symbol.dispose]: () => getWorkerSpy.mockRestore() };

  const baseProps = { ...editorProps(), revealLine: null };
  await using screen = await render(surface({ ...baseProps, ...cases[0] }));

  const distinctTokenClasses = () => {
    const classes = new Set<string>();
    for (const span of screen.container.querySelectorAll(".view-lines span")) {
      for (const tokenClass of span.classList) {
        if (/^mtk\d+$/.test(tokenClass)) classes.add(tokenClass);
      }
    }
    return classes;
  };

  for (const [index, sample] of cases.entries()) {
    if (index > 0) {
      await screen.rerender(surface({ ...baseProps, ...sample }));
    }
    await vi.waitFor(
      () => {
        editor.getEditors()[0]?.render(true);
        expect(
          distinctTokenClasses().size,
          `${sample.relativePath} tokens: ${[...distinctTokenClasses()].join(", ")}`,
        ).toBeGreaterThanOrEqual(2);
      },
      { timeout: 5000 },
    );
  }

  const workerLabels = getWorkerSpy.mock.calls.map(([, label]) => label);
  expect(
    workerLabels.filter((label) =>
      ["typescript", "javascript", "css", "html", "json"].includes(label),
    ),
  ).toEqual([]);
});

it("keeps word autocomplete, hover, go to line, command palette, and embedded Markdown languages", async () => {
  const contents = [
    "constellation_alpha = 1",
    "constel",
    'marker = "\u200b"',
    "line_four = 4",
    "line_five = 5",
    "line_six = 6",
  ].join("\n");

  await using screen = await render(
    surface({
      ...editorProps(),
      relativePath: "sample.py",
      contents,
      revealLine: null,
    }),
  );
  const element = screen.container.querySelector<HTMLElement>(".monaco-editor")!;
  const instance = editor.getEditors()[0]!;
  instance.focus();

  instance.setPosition({ lineNumber: 2, column: 8 });
  instance.trigger("keyboard", "editor.action.triggerSuggest", {});
  await vi.waitFor(
    () => {
      const suggest = element.querySelector<HTMLElement>(".suggest-widget");
      expect(suggest?.classList.contains("visible")).toBe(true);
      expect(suggest?.textContent).toContain("constellation_alpha");
    },
    { timeout: 5000 },
  );
  await userEvent.keyboard("{Escape}");

  await vi.waitFor(() => expect(element.querySelector(".unicode-highlight")).toBeTruthy(), {
    timeout: 5000,
  });
  instance.setPosition({ lineNumber: 3, column: 11 });
  instance.trigger("keyboard", "editor.action.showHover", {});
  await vi.waitFor(
    () => {
      const hover = element.querySelector<HTMLElement>(".monaco-hover");
      expect(hover?.textContent).toMatch(/invisible|U\+200B/i);
    },
    { timeout: 5000 },
  );
  await userEvent.keyboard("{Escape}");

  instance.trigger("keyboard", "editor.action.gotoLine", {});
  const quickInput = await vi.waitFor(() => {
    const input = document.querySelector<HTMLInputElement>(".quick-input-widget input");
    expect(input).toBeTruthy();
    return input!;
  });
  await userEvent.fill(quickInput, ":5");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(instance.getPosition()?.lineNumber).toBe(5));

  instance.trigger("keyboard", "editor.action.quickCommand", {});
  await vi.waitFor(() => {
    const widget = document.querySelector<HTMLElement>(".quick-input-widget");
    expect(widget && widget.style.display !== "none").toBe(true);
  });
  await userEvent.keyboard("{Escape}");

  await screen.rerender(
    surface({
      ...editorProps(),
      relativePath: "notes.md",
      contents: "```elixir\ndefmodule Demo do\n  def run, do: :ok\nend\n```\n",
      revealLine: null,
    }),
  );
  await vi.waitFor(
    () => {
      editor.getEditors()[0]?.render(true);
      const elixirLine = [...screen.container.querySelectorAll(".view-line")].find((line) =>
        line.textContent?.includes("defmodule"),
      );
      const tokenClasses = new Set<string>();
      for (const span of elixirLine?.querySelectorAll("span") ?? []) {
        for (const tokenClass of span.classList) {
          if (/^mtk\d+$/.test(tokenClass)) tokenClasses.add(tokenClass);
        }
      }
      expect(tokenClasses.size).toBeGreaterThanOrEqual(2);
    },
    { timeout: 5000 },
  );
});
