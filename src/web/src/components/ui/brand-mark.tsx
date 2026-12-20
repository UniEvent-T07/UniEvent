import { useId } from "react";

export function BrandMark({ size = 34 }: { size?: number }) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className="ue-brand-svg"
    >
      <defs>
        <linearGradient
          id={gradId}
          x1="0"
          y1="0"
          x2="36"
          y2="36"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#13293D" />
          <stop offset="58%" stopColor="#0F766E" />
          <stop offset="100%" stopColor="#14B8A6" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="10" fill={`url(#${gradId})`} />
      {/* Subtle ticket notch silhouette */}
      <circle cx="0" cy="18" r="2.75" fill="#FFFFFF" fillOpacity="0.22" />
      <circle cx="36" cy="18" r="2.75" fill="#FFFFFF" fillOpacity="0.22" />
      {/* Crisp geometric U monogram */}
      <path
        d="M11.75 11.25V18.8C11.75 22.36 14.55 25 18 25C21.45 25 24.25 22.36 24.25 18.8V11.25"
        stroke="#FFFFFF"
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="24.25" cy="11.25" r="2.1" fill="#5EEAD4" />
    </svg>
  );
}
