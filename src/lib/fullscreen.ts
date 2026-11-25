type FsDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FsEl = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type OrientationLock = ScreenOrientation & {
  lock?: (orientation: string) => Promise<void>;
};

export function getFullscreenElement(): Element | null {
  const d = document as FsDoc;
  return document.fullscreenElement ?? d.webkitFullscreenElement ?? null;
}

export function canRequestFullscreen(el: HTMLElement | null): boolean {
  if (!el) return false;
  const node = el as FsEl;
  return typeof el.requestFullscreen === "function" || typeof node.webkitRequestFullscreen === "function";
}

export async function requestAppFullscreen(el: HTMLElement): Promise<boolean> {
  const node = el as FsEl;
  try {
    if (typeof el.requestFullscreen === "function") {
      await el.requestFullscreen();
      return true;
    }
    if (typeof node.webkitRequestFullscreen === "function") {
      await node.webkitRequestFullscreen();
      return true;
    }
  } catch {
    /* permission denied or unsupported on this element */
  }
  return false;
}

export async function exitAppFullscreen(): Promise<void> {
  const d = document as FsDoc;
  if (!getFullscreenElement()) return;
  try {
    if (typeof document.exitFullscreen === "function") await document.exitFullscreen();
    else await d.webkitExitFullscreen?.();
  } catch {
    /* already exited */
  }
}

export function subscribeFullscreen(onChange: () => void): () => void {
  document.addEventListener("fullscreenchange", onChange);
  document.addEventListener("webkitfullscreenchange", onChange);
  return () => {
    document.removeEventListener("fullscreenchange", onChange);
    document.removeEventListener("webkitfullscreenchange", onChange);
  };
}

/** Visible viewport height, including Android/iOS chrome changes. */
export function setAppHeightVar(): void {
  const h = window.visualViewport?.height ?? window.innerHeight;
  document.documentElement.style.setProperty("--app-height", `${Math.round(h)}px`);
}

export function subscribeViewport(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  window.addEventListener("orientationchange", onChange);
  const vv = window.visualViewport;
  vv?.addEventListener("resize", onChange);
  vv?.addEventListener("scroll", onChange);
  return () => {
    window.removeEventListener("resize", onChange);
    window.removeEventListener("orientationchange", onChange);
    vv?.removeEventListener("resize", onChange);
    vv?.removeEventListener("scroll", onChange);
  };
}

export async function tryLockLandscape(): Promise<void> {
  try {
    await (screen.orientation as OrientationLock).lock?.("landscape");
  } catch {
    /* only allowed in some fullscreen / installed contexts */
  }
}

export function tryUnlockOrientation(): void {
  try {
    screen.orientation?.unlock?.();
  } catch {
    /* ignore */
  }
}
