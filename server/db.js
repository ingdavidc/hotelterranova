import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { hashPassword } from './security.js';
import {
  HttpError,
  checkPassword,
  checkRole,
  cleanText,
  normalizeUsername,
} from './validation.js';

export function defaultDbPath() {
  const dataHome = process.platform === 'win32'
    ? process.env.LOCALAPPDATA || resolve(homedir(), 'AppData', 'Local')
    : process.env.XDG_DATA_HOME || resolve(homedir(), '.local', 'share');
  return process.env.TERRANOVA_DB_PATH
    || resolve(dataHome, 'Terranova', 'terranova.sqlite');
}

export function openDb(path = defaultDbPath()) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      job_title TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('admin','reception','housekeeping')),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
      must_change INTEGER NOT NULL DEFAULT 0 CHECK (must_change IN (0,1)),
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS password_recovery (
      staff_id INTEGER PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
      requested_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES staff(id),
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0,1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (ends_at > starts_at)
    );
    CREATE INDEX IF NOT EXISTS shifts_employee ON shifts(employee_id, starts_at);
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      actor_id INTEGER,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      target_name TEXT
    );
  `);
  return db;
}

/** Inserta una cuenta. Recibe `passwordHash` ya calculado (scrypt). */
export function insertStaff(db, { name, username, jobTitle = '', role, passwordHash, mustChange = true }) {
  const now = new Date().toISOString();
  try {
    const result = db
      .prepare(
        `INSERT INTO staff (name, username, job_title, role, active, must_change, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(name, username, jobTitle, role, mustChange ? 1 : 0, passwordHash, now, now);
    return Number(result.lastInsertRowid);
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) throw new HttpError(409, 'Ese usuario ya existe.');
    throw error;
  }
}

/** Crea el primer administrador solo si no hay ninguna cuenta. */
export function createFirstAdmin(db, { username, name, password }) {
  const clean = {
    username: normalizeUsername(username),
    name: cleanText(name, 'El nombre', { min: 2, max: 80 }),
    password: checkPassword(password),
  };
  const passwordHash = hashPassword(clean.password);
  db.exec('BEGIN IMMEDIATE');
  try {
    const { total } = db.prepare('SELECT COUNT(*) AS total FROM staff').get();
    if (total > 0) throw new Error('La base ya tiene usuarios; no se crea otro administrador inicial.');
    const id = insertStaff(db, {
      name: clean.name,
      username: clean.username,
      jobTitle: 'Administración',
      role: checkRole('admin'),
      passwordHash,
      mustChange: false,
    });
    db.prepare('INSERT INTO audit (at, actor_id, actor_name, action, target_name) VALUES (?, ?, ?, ?, ?)')
      .run(new Date().toISOString(), id, 'Sistema', 'staff.bootstrap', clean.name);
    db.exec('COMMIT');
    return id;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ya cerrado */ }
    throw error;
  }
}
