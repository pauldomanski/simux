

import { useId } from 'react';
import plate from '../avatar/Plate.module.css';

export function HqMark({ size }: { size: number }): JSX.Element {
  const id = `hq-g-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  return (
    <span
      className={plate.plate}
      style={{ display: 'block', width: size, height: size, borderRadius: Math.round(size * 0.26) }}
      data-hq-mark=""
      aria-hidden="true"
    >
      <svg className={plate.img} viewBox="0 0 18 18" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="3" x2="0" y2="15">
            <stop offset="0" stopColor="#FF8F4A" />
            <stop offset="0.55" stopColor="#FF5A55" />
            <stop offset="1" stopColor="#E0338C" />
          </linearGradient>
        </defs>
        <rect width="18" height="18" fill="#151210" />
        <circle cx="9" cy="9" r="5.25" fill="none" stroke={`url(#${id})`} strokeWidth="1.5" />
        <circle cx="9" cy="9" r="2.5" fill="none" stroke={`url(#${id})`} strokeWidth="1.5" />
        <circle cx="9" cy="9" r="1" fill="#C87555" />
      </svg>
    </span>
  );
}
