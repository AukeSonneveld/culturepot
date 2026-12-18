export function PotLogo({ size = 30, strokeWidth = 2.2 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="#FF5F3F"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 13h22l-2 11a4 4 0 0 1-4 3H11a4 4 0 0 1-4-3z" />
      <path d="M3 13h26" />
      <path d="M12 8c0-2 2-2 2-4M18 8c0-2 2-2 2-4" />
    </svg>
  );
}
