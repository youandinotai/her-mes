type IconProps = { size?: number; className?: string };

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

export function OrbitIcon({ size = 24, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="12" r="3" />
      <ellipse cx="12" cy="12" rx="9.5" ry="4.4" transform="rotate(-24 12 12)" />
      <circle cx="19.4" cy="6.6" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function HeartIcon({ size = 24, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 20.2S4 15.6 4 9.7A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 8 2.7c0 5.9-8 10.5-8 10.5Z" />
      <path d="M8.5 10.2h2l1-2 1.4 4 1.1-2h1.5" />
    </svg>
  );
}

export function BookIcon({ size = 24, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5Z" />
      <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5" />
      <path d="M8 7h8M8 10.5h5" />
    </svg>
  );
}

export function CubeIcon({ size = 24, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 3 20.5 7.6v8.8L12 21 3.5 16.4V7.6Z" />
      <path d="M12 12 20.5 7.6M12 12 3.5 7.6M12 12v9" />
    </svg>
  );
}

export function ServerIcon({ size = 24, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3.5" y="4" width="17" height="6.5" rx="1.8" />
      <rect x="3.5" y="13.5" width="17" height="6.5" rx="1.8" />
      <path d="M7 7.2h.01M7 16.7h.01M11 7.2h6M11 16.7h6" />
    </svg>
  );
}

export function SlidersIcon({ size = 24, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </svg>
  );
}

export function SendIcon({ size = 20, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4.5 11.5 20 4l-7 16-2.4-6.6Z" />
    </svg>
  );
}

export function StopIcon({ size = 18, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function PlusIcon({ size = 18, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function TrashIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4 7h16M9 7V4.8h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />
    </svg>
  );
}

export function UploadIcon({ size = 17, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5M4.5 15v4.5h15V15" />
    </svg>
  );
}

export function DownloadIcon({ size = 17, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 4v11m0 0 4-4m-4 4-4-4M4.5 19.5h15" />
    </svg>
  );
}

export function CheckIcon({ size = 15, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="m5 12.5 4.5 4.5L19 6.5" />
    </svg>
  );
}

export function XIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export function LockIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </svg>
  );
}

export function SparkIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.5l-1.9-5.7L4.5 11 10.1 9Z" />
    </svg>
  );
}

export function BrainIcon({ size = 24, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M9.5 4.5A3 3 0 0 0 6.7 8.4 3 3 0 0 0 5 11.2a3 3 0 0 0 1.5 2.6 3 3 0 0 0 2.6 4.2c.8 0 1.4-.3 1.9-.8V5.5a1.9 1.9 0 0 0-1.5-1Z" />
      <path d="M14.5 4.5a3 3 0 0 1 2.8 3.9 3 3 0 0 1 1.7 2.8 3 3 0 0 1-1.5 2.6 3 3 0 0 1-2.6 4.2c-.8 0-1.4-.3-1.9-.8V5.5a1.9 1.9 0 0 1 1.5-1Z" />
      <path d="M9.5 4.5c.9 0 1.6.4 2 .9.5-.5 1.2-.9 2-.9M8 10h2M14 10h2M9.5 15H11M13 15h1.5" />
    </svg>
  );
}

export function RefreshIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M20 11a8 8 0 1 0-2.3 6M20 5.5V11h-5.5" />
    </svg>
  );
}

export function BackdropIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <path d="M3.5 15.5 8.5 11l4 3.2 3-2.2 5 4.2" />
      <circle cx="15.8" cy="9.3" r="1.3" />
    </svg>
  );
}

export function MonitorIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3" y="4.5" width="18" height="12.5" rx="2.2" />
      <path d="M9 20.5h6M12 17v3.5" />
      <path d="m10.5 8.5 4 2.5-4 2.5Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function PlayIcon({ size = 15, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M8 5.2 18.5 12 8 18.8Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ContextIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M7 3.5h7l4 4v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z" />
      <path d="M14 3.5v4h4M8.5 12h7M8.5 15.5h4.5" />
    </svg>
  );
}
