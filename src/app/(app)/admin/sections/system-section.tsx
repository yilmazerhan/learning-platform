"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { RefreshCw } from "lucide-react";
import { ErrorState } from "@/components/app/error-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ApiError, getJson } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { SystemMetricsDto } from "@/modules/administration";

/** How often the numbers are read, and how many readings the small charts keep. */
const REFRESH_MS = 5_000;
const HISTORY = 60;

type Level = "normal" | "high" | "critical";
const levelOf = (percent: number): Level =>
  percent >= 90 ? "critical" : percent >= 75 ? "high" : "normal";

const BAR: Record<Level, string> = {
  normal:
    "[&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary",
  high: "[&::-webkit-progress-value]:bg-amber-500 [&::-moz-progress-bar]:bg-amber-500",
  critical:
    "[&::-webkit-progress-value]:bg-destructive [&::-moz-progress-bar]:bg-destructive",
};

/** A bar with its number beside it; the level is also written out, colour alone says too little. */
function Meter({
  label,
  percent,
  detail,
}: {
  label: string;
  percent: number;
  detail?: string;
}) {
  const t = useTranslations("adminSystem");
  const level = levelOf(percent);
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="flex items-center gap-2">
          {level !== "normal" && (
            <Badge variant={level === "critical" ? "destructive" : "outline"}>
              {t(`level.${level}`)}
            </Badge>
          )}
          <span className="tabular-nums">%{percent}</span>
        </span>
      </div>
      <progress
        aria-label={label}
        value={percent}
        max={100}
        className={cn(
          "[&::-webkit-progress-bar]:bg-muted h-2 w-full appearance-none overflow-hidden rounded-full [&::-moz-progress-bar]:rounded-full [&::-webkit-progress-value]:rounded-full",
          BAR[level],
        )}
      />
      {detail && <p className="text-muted-foreground text-xs">{detail}</p>}
    </div>
  );
}

/** The last readings as a line; the numbers above carry the exact values. */
function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const step = 100 / (HISTORY - 1);
  const offset = (HISTORY - values.length) * step;
  const points = values
    .map(
      (v, i) =>
        `${(offset + i * step).toFixed(1)},${(30 - (v / 100) * 28 - 1).toFixed(1)}`,
    )
    .join(" ");
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      className="text-primary h-10 w-full"
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function SystemSection() {
  const t = useTranslations("adminSystem");
  const format = useFormatter();
  const [metrics, setMetrics] = useState<SystemMetricsDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [memoryHistory, setMemoryHistory] = useState<number[]>([]);
  const [paused, setPaused] = useState(false);
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (busy.current) return; // a slow reading is not stacked under the next one
    busy.current = true;
    try {
      const next = await getJson<SystemMetricsDto>("/api/v1/admin/system");
      setMetrics(next);
      setError(null);
      setCpuHistory((h) => [...h, next.cpu.usedPercent].slice(-HISTORY));
      setMemoryHistory((h) => [...h, next.memory.usedPercent].slice(-HISTORY));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("loadError"));
    } finally {
      busy.current = false;
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [paused, load]);

  const bytes = (n: number) => {
    const units = ["B", "KB", "MB", "GB", "TB"];
    let value = n;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return `${format.number(value, { maximumFractionDigits: unit < 2 ? 0 : 1 })} ${units[unit]}`;
  };
  const span = (seconds: number) =>
    t("duration", {
      days: Math.floor(seconds / 86_400),
      hours: Math.floor((seconds % 86_400) / 3_600),
      minutes: Math.floor((seconds % 3_600) / 60),
    });

  if (error && !metrics) return <ErrorState message={error} onRetry={load} />;
  if (!metrics)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{t("title")}</h2>
          <p className="text-muted-foreground text-sm">
            {t("updated", {
              time: format.dateTime(new Date(metrics.sampledAt), {
                timeStyle: "medium",
              }),
              seconds: REFRESH_MS / 1000,
            })}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPaused((p) => !p)}
            aria-pressed={paused}
          >
            {paused ? t("resume") : t("pause")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw aria-hidden /> {t("refresh")}
          </Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("cpu")}</CardTitle>
            <CardDescription>
              {t("cpuCores", { count: metrics.cpu.cores })}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Meter label={t("cpuUsed")} percent={metrics.cpu.usedPercent} />
            <Sparkline values={cpuHistory} label={t("cpuHistory")} />
            <p className="text-muted-foreground text-xs">
              {t("loadAverage", {
                one: format.number(metrics.cpu.loadAverage[0]),
                five: format.number(metrics.cpu.loadAverage[1]),
                fifteen: format.number(metrics.cpu.loadAverage[2]),
              })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("memory")}</CardTitle>
            <CardDescription>
              {t("memoryTotal", { size: bytes(metrics.memory.totalBytes) })}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Meter
              label={t("memoryUsed")}
              percent={metrics.memory.usedPercent}
              detail={t("memoryDetail", {
                used: bytes(metrics.memory.usedBytes),
                available: bytes(metrics.memory.availableBytes),
              })}
            />
            <Sparkline values={memoryHistory} label={t("memoryHistory")} />
            {metrics.memory.swapTotalBytes > 0 && (
              <Meter
                label={t("swap")}
                percent={
                  (metrics.memory.swapUsedBytes /
                    metrics.memory.swapTotalBytes) *
                  100
                }
                detail={t("swapDetail", {
                  used: bytes(metrics.memory.swapUsedBytes),
                  total: bytes(metrics.memory.swapTotalBytes),
                })}
              />
            )}
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>{t("disk")}</CardTitle>
            <CardDescription>{t("diskHint")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            {metrics.disks.length === 0 && (
              <p className="text-muted-foreground text-sm">{t("noDisk")}</p>
            )}
            {metrics.disks.map((disk) => (
              <Meter
                key={disk.kind}
                label={t(`diskKind.${disk.kind}`)}
                percent={disk.usedPercent}
                detail={
                  t("diskDetail", {
                    used: bytes(disk.usedBytes),
                    free: bytes(disk.freeBytes),
                    total: bytes(disk.totalBytes),
                  }) + (disk.sharedVolume ? ` ${t("sharedVolume")}` : "")
                }
              />
            ))}
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>{t("application")}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">{t("database")}</dt>
                <dd className="font-medium tabular-nums">
                  {metrics.database
                    ? bytes(metrics.database.sizeBytes)
                    : t("unavailable")}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("processMemory")}</dt>
                <dd className="font-medium tabular-nums">
                  {bytes(metrics.process.rssBytes)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("processUptime")}</dt>
                <dd className="font-medium">
                  {span(metrics.process.uptimeSeconds)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("hostUptime")}</dt>
                <dd className="font-medium">
                  {span(metrics.hostUptimeSeconds)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("nodeVersion")}</dt>
                <dd className="font-medium">{metrics.process.nodeVersion}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
