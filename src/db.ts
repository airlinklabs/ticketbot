/**
 * SQLite connection and migration helpers backed by Drizzle ORM.
 *
 * The bot uses better-sqlite3 directly because it is synchronous, fast, and
 * needs no separate database server. `createDatabase` owns the raw connection
 * lifecycle, while `runMigrations` applies checked-in SQL files from `drizzle/`
 * before the bot starts serving interactions.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.js";

/** Drizzle database handle typed with the app's full schema. */
export type AppDatabase = BetterSQLite3Database<typeof schema>;

/**
 * Bundle returned by `createDatabase`: the Drizzle query interface, the raw
 * better-sqlite3 handle (useful for pragmas/tests), and a Promise-based close
 * method matching shutdown code in `src/index.ts`.
 */
export interface DatabaseConnection {
  db: AppDatabase;
  sqlite: Database.Database;
  close(): Promise<void>;
}

/**
 * Opens (or creates) the SQLite database at `databasePath`.
 *
 * - `:memory:` is supported for unit tests and skips directory creation/WAL.
 * - File-backed databases get WAL mode for better read/write concurrency.
 * - Parent directories are created automatically so a fresh data directory
 *   works on first startup.
 */
export function createDatabase(databasePath: string): DatabaseConnection {
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(databasePath), { recursive: true });
  }

  const sqlite = new Database(databasePath);

  // WAL allows readers and a writer to coexist; it is not applicable to memory DBs.
  if (databasePath !== ":memory:") {
    sqlite.pragma("journal_mode = WAL");
  }

  // Passing the schema enables typed relational queries across the app.
  const db = drizzle(sqlite, { schema });

  return {
    db,
    sqlite,
    close: async () => {
      sqlite.close();
    },
  };
}

/**
 * Resolves the `drizzle/` migration folder relative to this source file.
 *
 * Works both when running `src/` via tsx and when running compiled `dist/`
 * output because both sit one directory below the project root.
 */
export function getMigrationsFolder(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "drizzle");
}

/**
 * Applies every pending SQL migration in order. Drizzle tracks already-applied
 * migrations in its own journal table, so this is safe to call on every boot.
 */
export async function runMigrations(
  db: AppDatabase,
  migrationsFolder: string = getMigrationsFolder(),
): Promise<void> {
  migrate(db, { migrationsFolder });
}
