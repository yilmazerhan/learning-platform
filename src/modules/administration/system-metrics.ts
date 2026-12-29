/**
 * A snapshot of how loaded the machine is: CPU, memory, disks, the database.
 * Everything is read locally (node:os, /proc, statfs, one SQL query); no
 * agent and no outside service. Paths are never part of the answer.
 */
import os from "node:os";
import { readFile, stat, statfs } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { prisma } from "@/server/db";
import { config } from "@/server/config";

export interface DiskDto {
  /** `storage`: where uploads and videos live; `application`: where the program runs. */
  kind: "storage" | "application";
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usedPercent: number;
  /** True when both kinds live on the same volume (then they report the same numbers). */
  sharedVolume: boolean;
}

export interface SystemMetricsDto {
  sampledAt: string;
  cpu: {
    cores: number;
    usedPercent: number;
    loadAverage: [number, number, number];
  };
  memory: {
    totalBytes: number;
    usedBytes: number;
    availableBytes: number;
    usedPercent: number;
    swapTotalBytes: number;
    swapUsedBytes: number;
  };
  disks: DiskDto[];
  database: { sizeBytes: number } | null;
  process: {
    rssBytes: number;
    heapUsedBytes: number;
    uptimeSeconds: number;
    nodeVersion: string;
  };
  hostUptimeSeconds: number;
}

/** CPU is a rate, so it is measured over a short window. */
const CPU_SAMPLE_MS = 250;

function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const { times } of os.cpus()) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const percent = (part: number, whole: number) =>
  whole > 0 ? round1(Math.min(100, Math.max(0, (part / whole) * 100))) : 0;

async function readCpu(): Promise<SystemMetricsDto["cpu"]> {
  const before = cpuTimes();
  await sleep(CPU_SAMPLE_MS);
  const after = cpuTimes();
  const total = after.total - before.total;
  const idle = after.idle - before.idle;
  const [one, five, fifteen] = os.loadavg();
  return {
    cores: os.cpus().length,
    usedPercent: total > 0 ? percent(total - idle, total) : 0,
    loadAverage: [round1(one), round1(five), round1(fifteen)],
  };
}

/** `MemAvailable` counts reclaimable cache as free, which `os.freemem()` does not. */
async function readMemory(): Promise<SystemMetricsDto["memory"]> {
  let totalBytes = os.totalmem();
  let availableBytes = os.freemem();
  let swapTotalBytes = 0;
  let swapFreeBytes = 0;
  try {
    const meminfo = await readFile("/proc/meminfo", "utf8");
    const kib = (key: string) => {
      const match = new RegExp(`^${key}:\\s+(\\d+) kB`, "m").exec(meminfo);
      return match ? Number(match[1]) * 1024 : null;
    };
    totalBytes = kib("MemTotal") ?? totalBytes;
    availableBytes = kib("MemAvailable") ?? availableBytes;
    swapTotalBytes = kib("SwapTotal") ?? 0;
    swapFreeBytes = kib("SwapFree") ?? 0;
  } catch {
    // Not Linux: the node:os numbers stand.
  }
  const usedBytes = Math.max(0, totalBytes - availableBytes);
  return {
    totalBytes,
    usedBytes,
    availableBytes,
    usedPercent: percent(usedBytes, totalBytes),
    swapTotalBytes,
    swapUsedBytes: Math.max(0, swapTotalBytes - swapFreeBytes),
  };
}

async function readDisk(
  kind: DiskDto["kind"],
  directory: string,
): Promise<{ disk: DiskDto; device: number } | null> {
  try {
    const [fs, info] = await Promise.all([statfs(directory), stat(directory)]);
    const totalBytes = fs.blocks * fs.bsize;
    const freeBytes = fs.bavail * fs.bsize;
    const usedBytes = Math.max(0, totalBytes - fs.bfree * fs.bsize);
    return {
      device: info.dev,
      disk: {
        kind,
        totalBytes,
        freeBytes,
        usedBytes,
        // Share of what a normal process may use, as `df` reports it.
        usedPercent: percent(usedBytes, usedBytes + freeBytes),
        sharedVolume: false,
      },
    };
  } catch {
    return null; // the directory does not exist (yet)
  }
}

async function readDatabaseSize(): Promise<{ sizeBytes: number } | null> {
  try {
    const rows = await prisma.$queryRaw<
      { size: bigint }[]
    >`SELECT pg_database_size(current_database()) AS size`;
    return { sizeBytes: Number(rows[0].size) };
  } catch {
    return null;
  }
}

export async function getSystemMetrics(): Promise<SystemMetricsDto> {
  const [cpu, memory, storage, application, database] = await Promise.all([
    readCpu(),
    readMemory(),
    readDisk("storage", config.STORAGE_PATH),
    readDisk("application", process.cwd()),
    readDatabaseSize(),
  ]);
  const found = [storage, application].filter(
    (d): d is NonNullable<typeof d> => d !== null,
  );
  const shared = found.length === 2 && found[0].device === found[1].device;
  const usage = process.memoryUsage();
  return {
    sampledAt: new Date().toISOString(),
    cpu,
    memory,
    disks: found.map(({ disk }) => ({ ...disk, sharedVolume: shared })),
    database,
    process: {
      rssBytes: usage.rss,
      heapUsedBytes: usage.heapUsed,
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
    },
    hostUptimeSeconds: Math.round(os.uptime()),
  };
}
