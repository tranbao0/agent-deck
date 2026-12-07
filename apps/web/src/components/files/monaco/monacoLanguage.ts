const languagesByExtension = new Map(
  Object.entries({
    c: "c",
    h: "c",
    cpp: "cpp",
    hpp: "cpp",
    cs: "csharp",
    css: "css",
    scss: "scss",
    less: "less",
    dockerfile: "dockerfile",
    go: "go",
    graphql: "graphql",
    html: "html",
    htm: "html",
    java: "java",
    js: "javascript",
    jsx: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    json: "json",
    jsonc: "json",
    jsonl: "json",
    kt: "kotlin",
    lua: "lua",
    luau: "lua",
    md: "markdown",
    markdown: "markdown",
    mdx: "mdx",
    php: "php",
    ps1: "powershell",
    py: "python",
    rb: "ruby",
    rs: "rust",
    sh: "shell",
    bash: "shell",
    zsh: "shell",
    sql: "sql",
    swift: "swift",
    ts: "typescript",
    tsx: "typescript",
    mts: "typescript",
    cts: "typescript",
    xml: "xml",
    svg: "xml",
    yaml: "yaml",
    yml: "yaml",
    ini: "ini",
    toml: "ini",
  }),
);

const languagesByName = new Map(
  Object.entries({
    ".bashrc": "shell",
    ".bash_profile": "shell",
    ".zshrc": "shell",
    ".profile": "shell",
    ".editorconfig": "ini",
    ".npmrc": "ini",
    ".prettierrc": "json",
  }),
);

export function monacoLanguage(path: string): string {
  const name = path.split(/[/\\]/).at(-1)?.toLowerCase() ?? "";
  if (/^(?:dockerfile|containerfile)(?:\.|$)/.test(name)) return "dockerfile";
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  return languagesByName.get(name) ?? languagesByExtension.get(extension) ?? "plaintext";
}
