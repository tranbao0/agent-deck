const DEFAULT_REPOSITORY_BASE_URL = "https://github.com/tranbao0/agent-deck";

function resolveRepositoryBaseUrl(override: string | undefined): URL {
  try {
    const url = new URL(override?.trim() || DEFAULT_REPOSITORY_BASE_URL);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return new URL(DEFAULT_REPOSITORY_BASE_URL);
    }

    url.search = "";
    url.hash = "";
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/`;
    return url;
  } catch {
    return new URL(DEFAULT_REPOSITORY_BASE_URL);
  }
}

const REPOSITORY_BASE_URL = resolveRepositoryBaseUrl(process.env.EXPO_PUBLIC_MARKETING_SITE_URL);

function repositoryDocumentUrl(path: string): string {
  return new URL(path, REPOSITORY_BASE_URL).toString();
}

const LICENSE_URL = repositoryDocumentUrl("blob/main/LICENSE");
const TRADEMARK_URL = repositoryDocumentUrl("blob/main/TRADEMARK.md");
const SECURITY_POLICY_URL = repositoryDocumentUrl("blob/main/SECURITY.md");
export const LEGAL_URL = `${DEFAULT_REPOSITORY_BASE_URL}#license-and-trademarks`;

const ALLOWED_LEGAL_DOCUMENT_URLS = [
  DEFAULT_REPOSITORY_BASE_URL,
  LEGAL_URL,
  LICENSE_URL,
  TRADEMARK_URL,
  SECURITY_POLICY_URL,
] as const;

function webDocumentIdentity(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;

    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.origin}${pathname}`;
  } catch {
    return null;
  }
}

const ALLOWED_LEGAL_DOCUMENT_IDENTITIES = new Set(
  ALLOWED_LEGAL_DOCUMENT_URLS.map(webDocumentIdentity).filter(
    (value): value is string => value !== null,
  ),
);

export function isLegalDocumentUrl(value: string): boolean {
  const identity = webDocumentIdentity(value);
  return identity !== null && ALLOWED_LEGAL_DOCUMENT_IDENTITIES.has(identity);
}
