export const marketRefresh = {
  staleTime: 60_000,
  refetchInterval: 60_000,
  refetchIntervalInBackground: false,
  retry: false,
} as const;
export function usd(value: number | null) {
  if (value !== null && value !== 0 && Math.abs(value) < 1e-8) return `$${value.toPrecision(4)}`;
  return value === null
    ? "—"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: value !== 0 && Math.abs(value) < 1 ? 8 : 2,
      }).format(value);
}
