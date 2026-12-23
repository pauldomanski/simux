import type { JSX } from 'react';



export function WaitMark({ size = 12 }: { size?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
      data-wait-mark=""
    >
      <circle cx="6" cy="6" r="5" />
      <path d="M4.7 4.1v3.8M7.3 4.1v3.8" />
    </svg>
  );
}
