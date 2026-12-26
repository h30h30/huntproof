export function Logo({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="9" fill="#FFD208" />
      <path
        d="M18 7L27 10.5V17.4C27 22.9 23.15 27.6 18 29.2C12.85 27.6 9 22.9 9 17.4V10.5L18 7Z"
        fill="#0A0A0A"
      />
      <circle cx="18" cy="17.8" r="4.1" stroke="#FFD208" strokeWidth="1.9" />
      <line x1="18" y1="11.4" x2="18" y2="13.7" stroke="#FFD208" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="18" y1="21.9" x2="18" y2="24.2" stroke="#FFD208" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="11.6" y1="17.8" x2="13.9" y2="17.8" stroke="#FFD208" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="22.1" y1="17.8" x2="24.4" y2="17.8" stroke="#FFD208" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="18" cy="17.8" r="1.4" fill="#FFD208" />
    </svg>
  );
}
