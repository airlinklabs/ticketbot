import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.js";

export type AppDatabase = BetterSQLite3Database<typeof schema>;

export interface DatabaseConnection {
  db: AppDatabase;
  sqlite: Database.Database;
  close(): Promise<void>;
}

export function createDatabase(databasePath: string): DatabaseConnection {
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  const sqlite = new Database(databasePath);
  if (databasePath !== ":memory:") {
    sqlite.pragma("journal_mode = WAL");
  }
  const db = drizzle(sqlite, { schema });
  return {
    db,
    sqlite,
    close: async () => {
      sqlite.close();
    },
  };
}

export function getMigrationsFolder(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "drizzle");
}

export async function runMigrations(
  db: AppDatabase,
  migrationsFolder: string = getMigrationsFolder(),
): Promise<void> {
  migrate(db, { migrationsFolder });
}
