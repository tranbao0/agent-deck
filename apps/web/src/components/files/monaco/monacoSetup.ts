import "monaco-editor/features/register.all";
import "monaco-editor/editor/contrib/caretOperations/browser/caretOperations";
import "monaco-editor/editor/contrib/dropOrPasteInto/browser/copyPasteContribution";
import "monaco-editor/languages/definitions/register.all";

import { languages } from "monaco-editor/editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";

const JSON_LANGUAGE_CONFIGURATION: languages.LanguageConfiguration = {
  wordPattern: /(-?\d*\.\d\w*)|([^[\]{}:"\s,]+)/g,
  comments: {
    lineComment: "//",
    blockComment: ["/*", "*/"],
  },
  brackets: [
    ["{", "}"],
    ["[", "]"],
  ],
  autoClosingPairs: [
    { open: "{", close: "}", notIn: ["string"] },
    { open: "[", close: "]", notIn: ["string"] },
    { open: '"', close: '"', notIn: ["string"] },
  ],
};

const JSON_MONARCH_LANGUAGE: languages.IMonarchLanguage = {
  defaultToken: "",
  tokenPostfix: ".json",
  tokenizer: {
    root: [
      { include: "@whitespace" },
      [/"(?:\\.|[^"\\])*"(?=\s*:)/, "string.key"],
      [/"(?:\\.|[^"\\])*"/, "string.value"],
      [/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/, "number"],
      [/\b(?:true|false|null)\b/, "keyword"],
      [/[{}]/, "delimiter.bracket"],
      [/[[\]]/, "delimiter.array"],
      [/:/, "delimiter.colon"],
      [/,/, "delimiter.comma"],
    ],
    whitespace: [
      [/[ \t\r\n]+/, ""],
      [/\/\*/, "comment.block", "@comment"],
      [/\/\/.*$/, "comment.line"],
    ],
    comment: [
      [/[^/*]+/, "comment.block"],
      [/\*\//, "comment.block", "@pop"],
      [/[/*]/, "comment.block"],
    ],
  },
};

let initialized = false;

export function ensureMonacoSetup(): void {
  if (initialized) return;
  initialized = true;
  self.MonacoEnvironment = {
    getWorker: () => new EditorWorker(),
  };
  languages.register({
    id: "json",
    extensions: [".json", ".jsonc", ".jsonl"],
    aliases: ["JSON", "json"],
    mimetypes: ["application/json"],
  });
  languages.setLanguageConfiguration("json", JSON_LANGUAGE_CONFIGURATION);
  languages.setMonarchTokensProvider("json", JSON_MONARCH_LANGUAGE);
}
