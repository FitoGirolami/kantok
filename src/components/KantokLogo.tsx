interface KantokLogoProps {
  size?: number;
}

export function KantokLogo({ size = 34 }: KantokLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="16" fill="#1C1D20" />
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="14.5"
        stroke="#FFB343"
        strokeOpacity="0.35"
        strokeWidth="1.5"
      />
      <rect x="16" y="14" width="7.5" height="36" rx="3.75" fill="#F5F6F8" />
      <path
        d="M27.5 31.5L43.5 15.5C45 14 47.4 14 48.9 15.5C50.4 17 50.4 19.4 48.9 20.9L34.5 35.3"
        stroke="#FFB343"
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M31.5 31.5L47.5 47.5"
        stroke="#FFB343"
        strokeWidth="6.5"
        strokeLinecap="round"
      />
      <path
        d="M47 26.5C49.5 29.5 49.5 34.5 47 37.5"
        stroke="#F5F6F8"
        strokeOpacity="0.7"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}
