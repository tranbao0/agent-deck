import type { APIRoute } from "astro";

import { GITHUB_REPOSITORY_URL } from "../lib/site";
import { SITE_NAME, SITE_TAGLINE } from "../lib/seo";

// https://llmstxt.org: a plain index that describes this repository and its links.
export const GET: APIRoute = () => {
  const body = `# ${SITE_NAME}

> ${SITE_TAGLINE}. ${SITE_NAME} is a free, MIT-licensed unofficial fork based on the T3 Code source code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. It runs Claude Code, Codex, Grok Build, Muse Code, OpenCode, Antigravity, and other coding agents from one desktop, web, and mobile app.

Source code and releases are published at ${GITHUB_REPOSITORY_URL}. For official T3 Code releases and apps, visit https://github.com/pingdotgg/t3code.

## Project links

- [Source code](${GITHUB_REPOSITORY_URL}): the MIT-licensed repository
- [Releases](${GITHUB_REPOSITORY_URL}/releases): release builds and changelogs
- [Documentation](${GITHUB_REPOSITORY_URL}/tree/main/docs/user): user guides in this repository

## Policies

- [License](${GITHUB_REPOSITORY_URL}/blob/main/LICENSE)
- [Trademark policy](${GITHUB_REPOSITORY_URL}/blob/main/TRADEMARK.md)
- [Security policy](${GITHUB_REPOSITORY_URL}/blob/main/SECURITY.md)
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
