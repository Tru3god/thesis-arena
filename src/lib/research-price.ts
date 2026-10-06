export function displayAtomic(amount: string, decimals = 6) {
  const value = BigInt(amount);
  const scale = 10n ** BigInt(decimals);
  return `${value / scale}.${(value % scale).toString().padStart(decimals, "0")}`.replace(
    /\.?0+$/,
    "",
  );
}
export function priceAtomic(price: string) {
  if (!/^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$/.test(price))
    throw new Error("Enter a positive USDC price with up to six decimal places.");
  const [whole, fraction = ""] = price.split(".");
  const value = BigInt(whole!) * 1000000n + BigInt(fraction.padEnd(6, "0"));
  if (value <= 0n || value > 9007199254740991n)
    throw new Error("Price is outside the supported range.");
  return value.toString();
}
