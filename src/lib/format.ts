export function pricePrecision(p: number): number {
  if (!isFinite(p) || p <= 0) return 2;
  if (p >= 10) return 2;
  if (p >= 1) return 4;
  if (p >= 0.01) return 5;
  if (p >= 0.0001) return 7;
  return 8;
}

export function fmtPrice(p: number | undefined, precision?: number): string {
  if (p === undefined || !isFinite(p)) return "—";
  const d = precision ?? pricePrecision(Math.abs(p));
  return p.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtCompact(n: number | undefined): string {
  if (n === undefined || !isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return (n / 1e3).toFixed(2) + "K";
  return n.toFixed(a < 10 ? 4 : 2);
}

export function fmtPct(n: number | undefined): string {
  if (n === undefined || !isFinite(n)) return "—";
  return (n >= 0 ? "+" : "") + n.toFixed(2) + "%";
}
