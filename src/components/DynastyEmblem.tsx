import React from 'react';

interface DynastyEmblemProps {
  size?: number;
  animated?: boolean;
  className?: string;
}

/**
 * Original Cloud Dynasty architectural emblem:
 * Outer celestial orbit + sovereign diamond axis + dual infinity horizon arcs + zenith star.
 */
export function DynastyEmblem({
  size = 28,
  animated = false,
  className = '',
}: DynastyEmblemProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Cloud Dynasty emblem"
      className={className}
    >
      {/* Celestial outer arc ring */}
      <g className={animated ? 'cd-orbit-slow' : undefined}>
        <circle
          cx="32"
          cy="32"
          r="27"
          stroke="#AAB7C8"
          strokeOpacity="0.45"
          strokeWidth="1"
          strokeDasharray="6 6"
        />
        <circle cx="32" cy="5" r="1.6" fill="#C8A96B" />
      </g>

      {/* Sovereign diamond frame */}
      <path
        d="M32 9L52 32L32 55L12 32L32 9Z"
        stroke="#D9E0E8"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />

      {/* Inner horizon infinity arcs */}
      <path
        d="M17 32C22 25.5 27 25.5 32 32C37 38.5 42 38.5 47 32"
        stroke="#C8A96B"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M17 32C22 38.5 27 38.5 32 32C37 25.5 42 25.5 47 32"
        stroke="#315D91"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeOpacity="0.9"
      />

      {/* Zenith axis & sovereign core */}
      <line x1="32" y1="15" x2="32" y2="49" stroke="#AAB7C8" strokeOpacity="0.35" strokeWidth="1" />
      <circle cx="32" cy="32" r="2.6" fill="#F4F3EF" />
      <circle cx="32" cy="19.5" r="1.4" fill="#C8A96B" />
    </svg>
  );
}
