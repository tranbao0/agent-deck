import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
      <rect x="2" y="3" width="8.5" height="18" rx="2.2" />
      <rect x="13" y="3" width="9" height="8" rx="2.2" opacity="0.72" />
      <rect x="13" y="13" width="9" height="8" rx="2.2" opacity="0.35" />
    </svg>
  );
}
