import { expect, it } from "vite-plus/test";
import { monacoLanguage } from "./monacoLanguage";

it.each([
  ["src/main.TSX", "typescript"],
  ["src/main.jsx", "javascript"],
  ["settings.jsonc", "json"],
  ["style.scss", "scss"],
  ["docs/readme.md", "markdown"],
  ["src/main.luau", "lua"],
  ["build/Dockerfile.dev", "dockerfile"],
  [".bashrc", "shell"],
  ["notes.unknown", "plaintext"],
])("uses the language for %s", (path, language) => {
  expect(monacoLanguage(path)).toBe(language);
});
