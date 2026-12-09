import { z } from "zod";
import { downloadJobId, downloadJobStatus } from "@/lib/download-job";

const STORAGE_KEY = "zenny.downloader.history.v1";

// Soft budget so the history never crowds out the rest of the site's storage.
// Browsers allow about 5 MB per origin; localStorage stores UTF-16, so each character costs 2 bytes.
const MAX_HISTORY_BYTES = 512 * 1024;

const historyEntrySchema = z.object({
  id: downloadJobId,
  sourceUrl: z.string().url().max(2048),
  status: downloadJobStatus,
  downloadUrl: z.string().url().max(2048).optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export type HistoryEntry = z.infer<typeof historyEntrySchema>;

function byNewestFirst(a: HistoryEntry, b: HistoryEntry) {
  return b.createdAt - a.createdAt;
}

function isQuotaError(error: unknown) {
  return error instanceof DOMException && (
    error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED" || error.code === 22
  );
}

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => historyEntrySchema.safeParse(item))
      .flatMap((result) => (result.success ? [result.data] : []))
      .sort(byNewestFirst);
  } catch {
    return [];
  }
}

/**
 * Saves the history, newest first, dropping the oldest entries until it fits
 * both the soft budget and the browser's real storage quota.
 * Returns the entries that were actually kept.
 */
export function saveHistory(entries: HistoryEntry[]): HistoryEntry[] {
  const kept = [...entries].sort(byNewestFirst);

  while (kept.length > 0 && JSON.stringify(kept).length * 2 > MAX_HISTORY_BYTES) {
    kept.pop();
  }

  while (true) {
    try {
      if (kept.length === 0) {
        window.localStorage.removeItem(STORAGE_KEY);
      } else {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
      }
      return kept;
    } catch (error) {
      // Storage is full (or blocked): drop the oldest entry and try again.
      if (!isQuotaError(error) || kept.length === 0) return kept;
      kept.pop();
    }
  }
}

export function upsertEntry(entries: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  return [entry, ...entries.filter((item) => item.id !== entry.id)];
}

export function subscribeToHistory(onChange: (entries: HistoryEntry[]) => void) {
  function handleStorage(event: StorageEvent) {
    if (event.key === STORAGE_KEY || event.key === null) onChange(loadHistory());
  }
  window.addEventListener("storage", handleStorage);
  return () => window.removeEventListener("storage", handleStorage);
}
