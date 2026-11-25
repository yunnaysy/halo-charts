type FsDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FsEl = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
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
