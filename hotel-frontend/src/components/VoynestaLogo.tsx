import { useId } from 'react';

interface VoynestaLogoProps {
  size?: number;
  className?: string;
}

/** Inline brand mark: works without a public image path or network request. */
export default function VoynestaLogo({
  size = 40,
  className = '',
}: VoynestaLogoProps) {
  const gradientId = `voynesta-${useId().replaceAll(':', '')}`;

  return (
    <svg
      className={`voynesta-mark ${className}`.trim()}
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      focusable="false"
      style={{
        width: size,
        height: 'auto',
        aspectRatio: '1 / 1',
        maxWidth: '100%',
        flexShrink: 0,
      }}
    >
      <defs>
        <linearGradient
          id={gradientId}
          x1="18"
          y1="17"
          x2="53"
          y2="47"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#06B6D4" />
          <stop offset="1" stopColor="#059F93" />
        </linearGradient>
      </defs>
      <path
        d="M5 15c11-3 19 1 26 10l8 9-9 11-9-14C16 23 12 20 5 15Z"
        fill="#2563EB"
      />
      <path
        d="m13 24 16 25c2 4 7 4 10 0L60 12c-10 1-18 7-24 17l-5 9-7-9c-3-4-7-5-11-5Z"
        fill={`url(#${gradientId})`}
      />
      <path d="m30 38 6-9 4 6-7 13-3-10Z" fill="#0E7490" />
      <path d="m39 23 7-8 8-2-8 11-7-1Z" fill="#67E8F9" />
    </svg>
  );
}