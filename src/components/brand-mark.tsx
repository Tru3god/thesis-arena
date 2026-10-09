import { brandLogoUrl } from "@/lib/brand";

export function BrandMark() {
  return (
    <img
      className="brand-mark"
      src={brandLogoUrl}
      alt=""
      aria-hidden="true"
      width={36}
      height={36}
    />
  );
}
