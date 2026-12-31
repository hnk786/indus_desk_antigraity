import type { DatabaseSync } from 'node:sqlite';

export interface MigrationStep {
  version: number;
  name: string;
  sql: string;
}

/**
 * Deterministic versioned SQLite schema migration runner.
 * Replaces ad-hoc ensureColumn() scatter with an auditable `schema_migrations` table.
 */
export function applyMigrations(
  db: DatabaseSync,
  dbName: string,
  steps: MigrationStep[],
): { applied: string[]; currentVersion: number } {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at_iso TEXT NOT NULL
    );
  `);

  const rows = db
    .prepare(`SELECT version FROM schema_migrations ORDER BY version ASC`)
    .all() as Array<{ version: number }>;
  const done = new Set(rows.map((r) => Number(r.version)));

  const applied: string[] = [];
  const sorted = [...steps].sort((a, b) => a.version - b.version);

  for (const step of sorted) {
    if (done.has(step.version)) continue;
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(step.sql);
      db.prepare(
        `INSERT INTO schema_migrations (version, name, applied_at_iso) VALUES (?, ?, ?)`,
      ).run(step.version, step.name, new Date().toISOString());
      db.exec('COMMIT;');
      applied.push(`${dbName}:v${step.version}:${step.name}`);
      done.add(step.version);
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore rollback failure
      }
      throw new Error(
        `Migration failed for ${dbName} v${step.version} (${step.name}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  const currentVersion = done.size > 0 ? Math.max(...Array.from(done)) : 0;
  return { applied, currentVersion };
}
