/**
 * Formats an ISO/YYYY-MM-DD (or timestamp-prefixed) date string into DD-MM-YYYY.
 */
export function formatDateDDMMYYYY(dateVal?: string | null): string {
  if (!dateVal) return "";
  const trimmed = String(dateVal).trim();
  const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymdMatch) {
    return `${ymdMatch[3]}-${ymdMatch[2]}-${ymdMatch[1]}`;
  }
  return trimmed;
}

/**
 * Returns local calendar date in YYYY-MM-DD format for storage and filtering.
 */
export function getTodayDateISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}
