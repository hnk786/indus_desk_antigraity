import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parentPort } from 'node:worker_threads';

interface ReadTask {
  id: number;
  dbPath: string;
  sql: string;
  params: Array<string | number | null>;
}

const handles = new Map<string, DatabaseSync>();

function getHandle(dbPath: string): DatabaseSync {
  const existing = handles.get(dbPath);
  if (existing) return existing;
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database file not found: ${dbPath}`);
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA query_only = ON;');
  try {
    db.exec('PRAGMA mmap_size = 268435456;');
  } catch {
    // ignore on platforms without mmap support
  }
  handles.set(dbPath, db);
  return db;
}

parentPort?.on('message', (task: ReadTask) => {
  try {
    const db = getHandle(task.dbPath);
    const stmt = db.prepare(task.sql);
    const rows = stmt.all(...task.params);
    parentPort?.postMessage({ id: task.id, ok: true, rows });
  } catch (err) {
    parentPort?.postMessage({
      id: task.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
