/** Exact supplied artwork, framed around the mark without changing its pixels. */
export const brandLogoUrl = "/brand/thesis-logo.svg";

/** Called only by browser export actions; importing this module is SSR-safe. */
export function loadBrandLogo(): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timer = setTimeout(() => {
      image.onload = image.onerror = null;
      reject(new Error("The THESIS logo could not load. Please retry the card download."));
    }, 8000);
    image.onload = () => {
      clearTimeout(timer);
      resolve(image);
    };
    image.onerror = () => {
      clearTimeout(timer);
      reject(new Error("The THESIS logo could not load. Please retry the card download."));
    };
    image.src = brandLogoUrl;
  });
}
