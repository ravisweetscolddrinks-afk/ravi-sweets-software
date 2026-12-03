/**
 * Appends lightweight ImageKit CDN resize/format parameters to ik.imagekit.io URLs
 * so product grids and thumbnails don't download & decode multi-megabyte originals.
 */
export function getOptimizedImageUrl(url?: string | null, width: number = 240): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (!trimmed.includes("ik.imagekit.io")) return trimmed;
  if (trimmed.includes("tr=")) return trimmed;
  const separator = trimmed.includes("?") ? "&" : "?";
  return `${trimmed}${separator}tr=w-${width},h-${width},c-at_max,q-75,f-auto`;
}
