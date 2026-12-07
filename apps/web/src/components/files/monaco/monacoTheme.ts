import { editor } from "monaco-editor/editor";

const themeNames = { light: "t3-file-light", dark: "t3-file-dark" };
let initialized = false;

export function setMonacoTheme(theme: keyof typeof themeNames): void {
  if (!initialized) {
    for (const variant of ["light", "dark"] as const) {
      const dark = variant === "dark";
      editor.defineTheme(themeNames[variant], {
        base: dark ? "vs-dark" : "vs",
        inherit: true,
        rules: dark
          ? [
              { token: "invalid", foreground: "F77979" },
              { token: "variable.predefined", foreground: "849FD2" },
              { token: "constant", foreground: "65A5DA" },
              { token: "comment", foreground: "86A977" },
              { token: "regexp", foreground: "CC8CB2" },
              { token: "annotation", foreground: "D88989" },
              { token: "delimiter.html", foreground: "A0A0A0" },
              { token: "delimiter.xml", foreground: "A0A0A0" },
              { token: "tag", foreground: "65A5DA" },
              { token: "tag.id.pug", foreground: "849FD2" },
              { token: "tag.class.pug", foreground: "849FD2" },
              { token: "meta.scss", foreground: "AC9E7B" },
              { token: "metatag", foreground: "E38387" },
              { token: "metatag.html", foreground: "65A5DA" },
              { token: "metatag.xml", foreground: "65A5DA" },
              { token: "string.sql", foreground: "FF7272" },
              { token: "keyword", foreground: "65A5DA" },
              { token: "keyword.flow", foreground: "C78BC3" },
              { token: "keyword.flow.scss", foreground: "65A5DA" },
              { token: "operator.scss", foreground: "A0A0A0" },
              { token: "operator.sql", foreground: "94A1AE" },
              { token: "operator.swift", foreground: "A0A0A0" },
              { token: "predefined.sql", foreground: "FF52FF" },
            ]
          : [
              { token: "invalid", foreground: "B82C2C" },
              { token: "variable.predefined", foreground: "4560A3" },
              { token: "constant", foreground: "C90000" },
              { token: "comment", foreground: "007400" },
              { token: "number", foreground: "08724A" },
              { token: "annotation", foreground: "636363" },
              { token: "type", foreground: "006F70" },
              { token: "tag.id.pug", foreground: "406495" },
              { token: "tag.class.pug", foreground: "406495" },
              { token: "metatag", foreground: "CA0000" },
              { token: "metatag.html", foreground: "636363" },
              { token: "metatag.xml", foreground: "636363" },
              { token: "metatag.content.html", foreground: "C90000" },
              { token: "attribute.name", foreground: "C90000" },
              { token: "attribute.value.number", foreground: "08724A" },
              { token: "attribute.value.unit", foreground: "08724A" },
              { token: "string.sql", foreground: "C90000" },
              { token: "keyword.flow", foreground: "A400CE" },
              { token: "operator.scss", foreground: "636363" },
              { token: "operator.sql", foreground: "586470" },
              { token: "operator.swift", foreground: "636363" },
              { token: "predefined.sql", foreground: "B000B0" },
            ],
        colors: {
          "editor.background": dark ? "#18181b" : "#ffffff",
          "editorGutter.background": dark ? "#18181b" : "#ffffff",
          "editorBracketHighlight.foreground2": dark ? "#DD7AD9" : "#277127",
          ...(dark ? { "editorBracketHighlight.foreground3": "#25A5FF" } : {}),
          "editorBracketHighlight.unexpectedBracket.foreground": dark ? "#FF7373" : "#C41515",
          "editor.foreground": dark ? "#fafafa" : "#18181b",
          "editorLineNumber.foreground": dark ? "#a1a1aa" : "#71717a",
          "editor.selectionBackground": dark ? "#3f5270" : "#c9dfff",
          "editorOverviewRuler.wordHighlightForeground": "#00000000",
          "editorOverviewRuler.wordHighlightStrongForeground": "#00000000",
          "editorOverviewRuler.wordHighlightTextForeground": "#00000000",
          "editorOverviewRuler.selectionHighlightForeground": "#00000000",
        },
      });
    }
    initialized = true;
  }
  editor.setTheme(themeNames[theme]);
}
