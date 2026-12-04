import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from '../config.ts';

let _db: DatabaseSync | null = null;

function open(dbPath: string): DatabaseSync {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

/** Shared process-wide connection (node:sqlite is synchronous and safe for a single Node process). */
export function getDb(dbPath: string = CONFIG.DB_PATH): DatabaseSync {
  if (_db) return _db;
  _db = open(dbPath);
  return _db;
}

export function openFreshDb(dbPath: string): DatabaseSync {
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbPath + suffix)) fs.rmSync(dbPath + suffix, { force: true });
  }
  return open(dbPath);
}

/** Used by tests to point the singleton at a throwaway database. */
export function setDbForTests(db: DatabaseSync): void {
  _db = db;
}
