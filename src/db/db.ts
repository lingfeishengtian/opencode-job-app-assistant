import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export function defaultDbPath(): string {
  return process.env.AUTOJOB_DB ?? join(process.cwd(), "data", "autojob.db");
}

/** Open (and create if needed) the AutoJobApper database, applying the schema. */
export function openDb(path?: string): DatabaseSync {
  const dbPath = path ?? defaultDbPath();
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(readFileSync(join(here, "schema.sql"), "utf8"));
  // Migration: skip_reason added after initial schema
  try {
    db.exec("ALTER TABLE jobs ADD COLUMN skip_reason TEXT");
  } catch {
    /* column already exists */
  }
  // Migration: form_qa added after initial schema (form questions/answers per application)
  try {
    db.exec("ALTER TABLE applications ADD COLUMN form_qa TEXT");
  } catch {
    /* column already exists */
  }
  return db;
}