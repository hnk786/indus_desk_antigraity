import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { resolveManagedDbPath, type ManagedDbKey } from './maintenanceService.ts';

interface PendingJob {
  resolve: (rows: Array<Record<string, unknown>>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const POOL_SIZE = Math.max(1, Math.min(4, Number(process.env.DB_READ_WORKERS || 2)));
const WORKER_SCRIPT = path.resolve(process.cwd(), 'server', 'db', 'readPoolWorker.ts');

let workers: Worker[] = [];
let nextWorkerIdx = 0;
let nextJobId = 1;
const pending = new Map<number, PendingJob>();

function canUseWorkers(): boolean {
  if (process.env.NODE_TEST_CONTEXT) return false;
  if (process.env.DB_READ_POOL_INLINE === 'true') return false;
  return fs.existsSync(WORKER_SCRIPT);
}

function spawnWorker(): Worker {
  const w = new Worker(WORKER_SCRIPT, {
    execArgv: ['--experimental-strip-types'],
  });
  w.on('message', (msg: { id: number; ok: boolean; rows?: Array<Record<string, unknown>>; error?: string }) => {
    const job = pending.get(msg.id);
    if (!job) return;
    pending.delete(msg.id);
    clearTimeout(job.timer);
    if (msg.ok) job.resolve(msg.rows ?? []);
    else job.reject(new Error(msg.error || 'Worker query failed'));
  });
  w.on('error', () => {
    const idx = workers.indexOf(w);
    if (idx !== -1) workers[idx] = spawnWorker();
  });
  w.unref();
  return w;
}

function ensurePool(): Worker[] {
  if (workers.length === 0) {
    for (let i = 0; i < POOL_SIZE; i += 1) {
      workers.push(spawnWorker());
    }
  }
  return workers;
}

function runInlineRead(
  dbPath: string,
  sql: string,
  params: Array<string | number | null>,
): Array<Record<string, unknown>> {
  if (!fs.existsSync(dbPath)) return [];
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec('PRAGMA query_only = ON;');
    return db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  } finally {
    db.close();
  }
}

/**
 * Executes a read-only SQL query off the main Express event loop via worker threads
 * with a strict timeout cap (defaults to 3s) so heavy client queries never stall WebSockets or Auto-Pilot.
 */
export async function runReadOnlyQuery<T = Record<string, unknown>>(params: {
  dbKey: ManagedDbKey;
  sql: string;
  values?: Array<string | number | null>;
  timeoutMs?: number;
  customDbPath?: string;
}): Promise<T[]> {
  const trimmed = params.sql.trim();
  if (!/^(SELECT|WITH|PRAGMA)\b/i.test(trimmed)) {
    throw new Error('Read pool only allows SELECT / WITH / PRAGMA queries.');
  }
  const dbPath = params.customDbPath ?? resolveManagedDbPath(params.dbKey);
  if (!fs.existsSync(dbPath)) {
    return [];
  }
  const values = params.values ?? [];
  const timeoutMs = Math.max(200, Math.min(10_000, params.timeoutMs ?? 3000));

  if (!canUseWorkers()) {
    return runInlineRead(dbPath, trimmed, values) as T[];
  }

  const pool = ensurePool();
  const worker = pool[nextWorkerIdx % pool.length];
  nextWorkerIdx += 1;
  const id = nextJobId++;

  return new Promise<T[]>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Query timed out after ${timeoutMs}ms on ${params.dbKey}.`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (rows) => resolve(rows as T[]),
      reject,
      timer,
    });
    try {
      worker.postMessage({ id, dbPath, sql: trimmed, params: values });
    } catch (err) {
      pending.delete(id);
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export async function shutdownReadPool(): Promise<void> {
  const toStop = workers;
  workers = [];
  await Promise.all(toStop.map((w) => w.terminate().catch(() => 0)));
}
