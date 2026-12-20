"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Download, History, RotateCcw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { DownloadJob, DownloadJobStatus } from "@/lib/download-job";
import {
  loadHistory,
  saveHistory,
  subscribeToHistory,
  upsertEntry,
  type HistoryEntry,
} from "@/lib/download-history";
import { pickMessage, type DownloadStage } from "@/lib/download-messages";
import { cn } from "@/lib/utils";

// The worker forgets finished jobs after 30 minutes.
const JOB_LIFETIME_MS = 30 * 60 * 1000;
const MESSAGE_ROTATION_MS = 4000;
const PROGRESS_TICK_MS = 500;
const HISTORY_PAGE_SIZE = 20;

const ACTIVE_STATUSES: ReadonlySet<DownloadJobStatus> = new Set(["queued", "downloading", "uploading"]);

function isActive(job: DownloadJob | null) {
  return !!job && ACTIVE_STATUSES.has(job.status);
}

// Each stage owns a slice of the bar. Real download progress fills its slice;
// stages without progress data creep slowly toward their cap so the bar never looks stuck.
const stageRange: Record<Exclude<DownloadStage, "complete" | "failed" | "cancelled">, [number, number]> = {
  sending: [2, 5],
  queued: [5, 12],
  downloading: [12, 88],
  uploading: [88, 98],
};

function stageFloor(stage: DownloadStage, progress?: number) {
  if (stage === "downloading" && progress !== undefined) {
    const [start, end] = stageRange.downloading;
    return start + (progress / 100) * (end - start - 4);
  }
  return stage in stageRange ? stageRange[stage as keyof typeof stageRange][0] : 0;
}

// Plain-language stage names for screen readers; the playful lines rotate too often to announce.
const stageLabel: Record<DownloadStage, string> = {
  sending: "Sending link",
  queued: "Waiting for a download slot",
  downloading: "Downloading video",
  uploading: "Uploading video",
  complete: "Download ready",
  failed: "Download failed",
  cancelled: "Download stopped",
};

const relativeTime = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

function timeAgo(timestamp: number, now: number) {
  const seconds = Math.round((timestamp - now) / 1000);
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return relativeTime.format(Math.round(seconds / size), unit);
  }
  return "just now";
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

type EntryState = "ready" | "failed" | "stopped" | "working" | "expired";

function entryState(entry: HistoryEntry, now: number): EntryState {
  if (entry.status === "complete") return "ready";
  if (entry.status === "failed") return "failed";
  if (entry.status === "cancelled") return "stopped";
  return now - entry.updatedAt > JOB_LIFETIME_MS ? "expired" : "working";
}

const entryBadge: Record<EntryState, { label: string; className: string }> = {
  ready: { label: "Ready", className: "border-emerald-300 bg-emerald-50 text-emerald-800" },
  failed: { label: "Failed", className: "border-rose-300 bg-rose-50 text-rose-800" },
  stopped: { label: "Stopped", className: "border-amber-300 bg-amber-50 text-amber-800" },
  working: { label: "In progress", className: "border-violet-300 bg-violet-100 text-violet-800" },
  expired: { label: "Expired", className: "border-slate-300 bg-slate-50 text-slate-600" },
};

export function DownloadSection() {
  const [url, setUrl] = useState("");
  const [job, setJob] = useState<DownloadJob | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [percent, setPercent] = useState(0);
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [visibleCount, setVisibleCount] = useState(HISTORY_PAGE_SIZE);

  const pendingId = isActive(job) ? job?.id : undefined;
  const stage: DownloadStage | null = submitting ? "sending" : job?.status ?? null;
  const floor = stage ? stageFloor(stage, job?.progress) : 0;

  const recordJob = useCallback((nextJob: DownloadJob, sourceUrl?: string) => {
    setHistory((previous) => {
      const existing = previous.find((entry) => entry.id === nextJob.id);
      const source = sourceUrl ?? existing?.sourceUrl;
      if (!source) return previous;
      const downloadUrl = nextJob.downloadUrl ?? existing?.downloadUrl;
      if (existing && existing.status === nextJob.status && existing.downloadUrl === downloadUrl) return previous;

      const timestamp = Date.now();
      return saveHistory(upsertEntry(previous, {
        id: nextJob.id,
        sourceUrl: source,
        status: nextJob.status,
        downloadUrl,
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
      }));
    });
  }, []);

  // Load the saved history, keep it in sync with other tabs, and pick up a job
  // that was still running when the page was closed.
  useEffect(() => {
    const saved = loadHistory();
    setHistory(saved);
    const latest = saved[0];
    if (latest && ACTIVE_STATUSES.has(latest.status) && Date.now() - latest.updatedAt < JOB_LIFETIME_MS) {
      setJob({ id: latest.id, status: latest.status });
    }
    return subscribeToHistory(setHistory);
  }, []);

  // Refresh the "5 minutes ago" labels.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!pendingId || paused) return;

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;

    async function checkStatus() {
      try {
        const response = await fetch(`/api/download?id=${pendingId}`, { signal: controller.signal });
        if (response.status === 404) {
          setJob(null);
          setError("This download request has expired. Submit the link again.");
          return;
        }
        if (!response.ok) throw new Error("Status unavailable");
        const nextJob: DownloadJob = await response.json();
        if (controller.signal.aborted) return;
        failures = 0;
        setError("");
        setJob(nextJob);
        recordJob(nextJob);
        if (!isActive(nextJob)) return;
      } catch {
        if (controller.signal.aborted) return;
        failures += 1;
        if (failures >= 3) {
          setError("Couldn't check the status. Your download may still be running.");
          setPaused(true);
          return;
        }
      }
      timer = setTimeout(checkStatus, 3000);
    }

    timer = setTimeout(checkStatus, 1500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [pendingId, paused, recordJob]);

  // Move the progress bar: jump to the stage's floor, then creep toward its cap.
  useEffect(() => {
    if (!stage) return;
    if (stage === "complete") {
      setPercent(100);
      return;
    }
    if (stage === "failed" || stage === "cancelled") return;

    const cap = stageRange[stage][1];
    setPercent((value) => Math.max(value, floor));
    const timer = setInterval(() => {
      setPercent((value) => {
        const base = Math.max(value, floor);
        return base + (cap - base) * 0.04;
      });
    }, PROGRESS_TICK_MS);
    return () => clearInterval(timer);
  }, [stage, floor]);

  // Pick a fresh playful line for each stage and keep rotating it while the stage lasts.
  useEffect(() => {
    if (!stage) {
      setMessage("");
      return;
    }
    setMessage((previous) => pickMessage(stage, previous));
    if (stage !== "sending" && !ACTIVE_STATUSES.has(stage)) return;
    const timer = setInterval(() => setMessage((previous) => pickMessage(stage, previous)), MESSAGE_ROTATION_MS);
    return () => clearInterval(timer);
  }, [stage]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || pendingId) return;

    const sourceUrl = url.trim();
    setSubmitting(true);
    setError("");
    setJob(null);
    setPercent(0);
    try {
      const response = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: sourceUrl }),
      });
      if (response.ok) {
        const created: DownloadJob = await response.json();
        setPaused(false);
        setJob(created);
        recordJob(created, sourceUrl);
      } else if (response.status === 400) {
        setError("This link isn't supported or couldn't be processed. Check the supported hosts and try another link.");
      } else if (response.status === 429) {
        setError("The downloader is busy. Try again in a minute.");
      } else {
        setError("The downloader is unavailable right now. Try again later.");
      }
    } catch {
      setError("Couldn't reach the downloader. Try again later.");
    } finally {
      setSubmitting(false);
    }
  }

  function removeEntry(id: string) {
    setHistory((previous) => saveHistory(previous.filter((entry) => entry.id !== id)));
  }

  function clearHistory() {
    if (window.confirm("Clear all saved download links from this browser?")) setHistory(saveHistory([]));
  }

  const statusError = error || (job?.status === "failed" && job.errorCode === "facebook_video_unavailable"
    ? "The downloader couldn't read this video from Facebook. Check whether it plays in a private browser window without signing in."
    : "");
  const showProgress = !!stage && !statusError;
  const ended = stage === "failed" || stage === "cancelled";
  const rounded = Math.round(percent);
  const [messageLine, messageKaomoji] = message.split("  ");
  const visibleHistory = history.slice(0, visibleCount);
  const hiddenCount = history.length - visibleHistory.length;

  return (
    <div className="space-y-6">
      <Card className="border-4 border-violet-300 bg-violet-50 p-6 pixel-shadow">
        <h2 className="pixelated-font mb-4 flex items-center gap-2 font-bold text-violet-900">
          <Download aria-hidden="true" className="size-4 shrink-0" />
          Video Downloader
        </h2>
        <form className="space-y-3" onSubmit={handleSubmit}>
          <div className="space-y-1.5">
            <label htmlFor="video-download-url" className="block text-sm font-medium text-violet-950">Video or post URL</label>
            <Input
              id="video-download-url"
              type="url"
              inputMode="url"
              autoComplete="off"
              placeholder="Paste a link from a supported host"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              maxLength={2048}
              required
              disabled={submitting || !!pendingId}
              className="border-violet-300 bg-white focus-visible:ring-violet-600"
            />
          </div>
          <Button type="submit" disabled={submitting || !!pendingId} className="w-full bg-violet-700 text-white hover:bg-violet-800">
            {submitting ? "Sending link…" : "Get download link"}
          </Button>
        </form>

        <p role="status" className="sr-only">
          {statusError || (stage ? `${stageLabel[stage]}${stage === "complete" ? "" : `, ${rounded}%`}` : "")}
        </p>

        {showProgress && (
          <div className="mt-4 space-y-1.5">
            <div className="flex items-end justify-between gap-3 text-sm text-violet-950">
              <p aria-hidden="true" className="min-h-[1.25rem] leading-snug">
                {messageLine}{messageKaomoji && <> <span className="whitespace-nowrap">{messageKaomoji}</span></>}
              </p>
              <span aria-hidden="true" className="pixelated-font shrink-0 text-xs tabular-nums text-violet-700">{rounded}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Download progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={rounded}
              className="h-4 overflow-hidden rounded-sm border-2 border-violet-300 bg-white"
            >
              <div
                className={cn(
                  "h-full transition-[width] duration-500 ease-out",
                  ended
                    ? "bg-rose-300"
                    : "bg-gradient-to-r from-pink-400 via-fuchsia-400 to-violet-500",
                  !ended && stage !== "complete" && "download-progress-stripes",
                )}
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>
        )}

        {statusError && <p className="mt-3 text-sm text-violet-950">{statusError}</p>}
        {paused && pendingId && (
          <Button variant="outline" className="mt-2" onClick={() => { setPaused(false); setError(""); }}>
            Check status again
          </Button>
        )}
        {job?.status === "complete" && job.downloadUrl && (
          <Button asChild className="mt-3 w-full bg-violet-700 text-white hover:bg-violet-800">
            <a href={job.downloadUrl} target="_blank" rel="noopener noreferrer">
              <Download aria-hidden="true" /> Download video
            </a>
          </Button>
        )}
      </Card>

      <Card className="border-4 border-pink-300 bg-white/90 p-5 pixel-shadow sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="pixelated-font flex items-center gap-2 font-bold text-purple-900">
            <History aria-hidden="true" className="size-4 shrink-0" />
            Recent links
          </h2>
          {history.length > 0 && (
            <Button variant="ghost" size="sm" onClick={clearHistory} className="text-purple-700 hover:bg-pink-100">
              <Trash2 aria-hidden="true" /> Clear all
            </Button>
          )}
        </div>
        <p className="mt-1 text-xs text-purple-700">
          Saved only in this browser. When space runs low, the oldest links are removed first.
        </p>

        {history.length === 0 ? (
          <p className="mt-4 rounded-md border-2 border-dashed border-pink-200 p-4 text-center text-sm text-purple-700">
            No downloads yet. Your links will hang out here.
          </p>
        ) : (
          <ul className="mt-4 max-h-[28rem] space-y-2 overflow-y-auto pr-1">
            {visibleHistory.map((entry) => {
              const state = entryState(entry, now);
              const badge = entryBadge[state];
              return (
                <li key={entry.id} className="rounded-md border-2 border-pink-200 bg-white p-3">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-purple-900">{hostOf(entry.sourceUrl)}</span>
                        <span className={cn("rounded border px-1.5 py-0.5 text-[11px] font-medium", badge.className)}>
                          {badge.label}
                        </span>
                        <span className="text-xs text-purple-500">{timeAgo(entry.createdAt, now)}</span>
                      </div>
                      <a
                        href={entry.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-0.5 block truncate text-xs text-purple-600 underline-offset-2 hover:underline"
                        title={entry.sourceUrl}
                      >
                        {entry.sourceUrl}
                      </a>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 shrink-0 text-purple-500 hover:bg-pink-100"
                      aria-label={`Remove ${hostOf(entry.sourceUrl)} link from history`}
                      onClick={() => removeEntry(entry.id)}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {state === "ready" && entry.downloadUrl && (
                      <Button asChild size="sm" className="bg-violet-700 text-white hover:bg-violet-800">
                        <a href={entry.downloadUrl} target="_blank" rel="noopener noreferrer">
                          <Download aria-hidden="true" /> Download
                        </a>
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="border-pink-300 text-purple-800 hover:bg-pink-50"
                      disabled={submitting || !!pendingId}
                      onClick={() => {
                        setUrl(entry.sourceUrl);
                        document.getElementById("video-download-url")?.focus();
                      }}
                    >
                      <RotateCcw aria-hidden="true" /> Use again
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {hiddenCount > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3 w-full border-pink-300 text-purple-800 hover:bg-pink-50"
            onClick={() => setVisibleCount((count) => count + HISTORY_PAGE_SIZE)}
          >
            Show more ({hiddenCount.toLocaleString("en-US")} older)
          </Button>
        )}
      </Card>
    </div>
  );
}
