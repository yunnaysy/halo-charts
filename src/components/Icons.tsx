import type { SVGProps } from "react";

const base = (p: SVGProps<SVGSVGElement>) => ({
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  ...p,
});

export const IconSearch = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
);
export const IconCursor = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M12 3v6M12 15v6M3 12h6M15 12h6" /></svg>
);
export const IconHLine = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M3 12h18" /><circle cx="12" cy="12" r="2" fill="currentColor" /></svg>
);
export const IconTrend = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M5 19 19 5" /><circle cx="5" cy="19" r="2" /><circle cx="19" cy="5" r="2" /></svg>
);
export const IconBell = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></svg>
);
export const IconTrash = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg>
);
export const IconSun = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
);
export const IconMoon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
);
export const IconFx = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M3 17c2 0 3-2 4-5s2-6 4-6M5 10h6" /><path d="m14 10 6 7M20 10l-6 7" /></svg>
);
export const IconCompare = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M3 17l5-5 4 3 9-9" /><path d="M3 20h18" /></svg>
);
export const IconList = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
);
export const IconPlus = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M12 5v14M5 12h14" /></svg>
);
export const IconX = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M18 6 6 18M6 6l12 12" /></svg>
);
export const IconChevron = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="m6 9 6 6 6-6" /></svg>
);
export const IconMaximize = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M15 5v14M11 9l-3 3 3 3M8 12h5" />
  </svg>
);
export const IconRestore = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M15 5v14M17 9l3 3-3 3" />
  </svg>
);
export const IconFullscreen = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" /></svg>
);
export const IconFullscreenExit = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M3 8h5V3M21 8h-5V3M3 16h5v5M21 16h-5v5" /></svg>
);
export const Logo = (p: SVGProps<SVGSVGElement>) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" {...p}>
    <rect x="3" y="9" width="4" height="9" rx="1.5" fill="currentColor" opacity=".35" />
    <rect x="10" y="4" width="4" height="16" rx="1.5" fill="currentColor" />
    <rect x="17" y="7" width="4" height="8" rx="1.5" fill="currentColor" opacity=".6" />
  </svg>
);
export const IconRay = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><circle cx="6" cy="18" r="2" fill="currentColor" /><path d="M6 18 20 4" /></svg>
);
export const IconFib = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="M4 20 20 4" />
    <path d="M5 16h14M5 12h14M5 8h14" opacity=".65" />
  </svg>
);
export const IconLong = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M6 16V8l4 4M6 8h8" /><rect x="4" y="17" width="16" height="3" rx="0.5" opacity=".35" /></svg>
);
export const IconShort = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M18 8v8l-4-4M18 16H10" /><rect x="4" y="4" width="16" height="3" rx="0.5" opacity=".35" /></svg>
);
export const IconChannel = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M4 18 16 6M8 20 20 8" /></svg>
);
export const IconRect = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><rect x="5" y="6" width="14" height="12" rx="1.5" /></svg>
);
export const IconArrowTool = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M5 19 17 7M17 7h-5M17 7v5" /></svg>
);
export const IconText = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M5 7h14M12 7v12M8 19h8" /></svg>
);
export const IconMeasure = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M6 18 18 6M8 16l-2 2 2 2M16 8l2-2 2 2" /></svg>
);
export const IconBrush = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M5 19c2-2 3-3 6-3 2 0 3 1 4 2 1-3 3-7 6-10-3 0-7 2-10 5" /></svg>
);
export const IconFibExt = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M4 18 14 6" /><path d="M4 14h16M4 10h16M4 6h16" opacity=".6" /></svg>
);
export const IconMagnet = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M7 13V8a5 5 0 0 1 10 0v5M7 13h3v5H7zM14 13h3v5h-3z" /></svg>
);
export const IconUndo = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M9 7 5 11l4 4M5 11h9a5 5 0 1 1 0 10h-2" /></svg>
);
export const IconRedo = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="m15 7 4 4-4 4M19 11H10a5 5 0 1 0 0 10h2" /></svg>
);
export const IconCamera = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M4 8h4l1.5-2h5L16 8h4v11H4z" /><circle cx="12" cy="13" r="3" /></svg>
);
export const IconPlay = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="m8 5 12 7-12 7z" fill="currentColor" stroke="none" /></svg>
);
export const IconPause = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M8 5h3v14H8zM13 5h3v14h-3z" fill="currentColor" stroke="none" /></svg>
);
export const IconLayout = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><rect x="3" y="4" width="8" height="16" rx="1" /><rect x="13" y="4" width="8" height="16" rx="1" /></svg>
);
export const IconLock = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><rect x="5" y="11" width="14" height="10" rx="1.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
);
export const IconEye = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="2.5" /></svg>
);

export const IconMarkets = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><rect x="3" y="3" width="7.5" height="7.5" rx="2" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="2" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="2" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" /></svg>
);
export const IconChartNav = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M3 20h18" /><path d="m5 15 4-5 4 3 6-8" /></svg>
);
export const IconStar = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9 6.8 19.7l1-5.9L3.5 9.7l5.9-.8L12 3.5Z" /></svg>
);
export const IconStarFill = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base({ fill: "currentColor", ...p })}><path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9 6.8 19.7l1-5.9L3.5 9.7l5.9-.8L12 3.5Z" /></svg>
);
export const IconTrendUp = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="m3 17 6-6 4 4 8-8" /><path d="M15 7h6v6" /></svg>
);
export const IconArrowUp = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="m6 14 6-6 6 6" /></svg>
);
export const IconArrowDown = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="m6 10 6 6 6-6" /></svg>
);
export const IconSidebar = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M15 4v16" /></svg>
);

export const IconPortfolio = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <rect x="3" y="8" width="18" height="12" rx="2.5" />
    <path d="M8 8V6.2A3.2 3.2 0 0 1 11.2 3h1.6A3.2 3.2 0 0 1 16 6.2V8" />
    <path d="M3 13h18" />
  </svg>
);
