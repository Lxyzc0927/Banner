'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { config } = require('./config');

const SCHEMA_PATH = path.join(__dirname, '..', 'sql', 'schema.sql');
const TASK3_SCHEMA_PATH = path.join(__dirname, '..', 'sql', 'schema_task3.sql');

// 'sqlite' | 'mysql'，由环境变量 DB_DRIVER 决定，默认 sqlite（保持旧行为）
const DRIVER = (process.env.DB_DRIVER || 'sqlite').toLowerCase();

const mysqlConfig = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'banner',
  password: process.env.DB_PASSWORD || 'Banner@2026Db',
  database: process.env.DB_NAME || 'banner',
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  dateStrings: true,
};

let singleton = null;
let pool = null;

function ensureDir(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
}

function ensureAdminPermissionsColumn(db) {
  const columns = db.prepare('PRAGMA table_info(admin_user)').all();
  if (!columns.some((column) => column.name === 'permissions')) {
    db.exec('ALTER TABLE admin_user ADD COLUMN permissions TEXT;');
  }
}

function openDatabase(file = config.dbPath, { migrate = true } = {}) {
  const { DatabaseSync } = require('node:sqlite');
  ensureDir(file);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (file !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }
  if (migrate) {
    db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
    if (fs.existsSync(TASK3_SCHEMA_PATH)) db.exec(fs.readFileSync(TASK3_SCHEMA_PATH, 'utf8'));
    ensureAdminPermissionsColumn(db);
  }
  return db;
}

function getDb() {
  if (!singleton) singleton = openDatabase();
  return singleton;
}

function closeDb() {
  if (singleton) {
    try { singleton.close(); } catch {}
    singleton = null;
  }
}

function transaction(db, fn, { immediate = true } = {}) {
  db.exec(immediate ? 'BEGIN IMMEDIATE;' : 'BEGIN;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

function resetDatabase(file = config.dbPath) {
  closeDb();
  const resolved = path.resolve(file);
  const allowedRoots = [path.resolve(config.serverDir, 'data'), path.resolve(__dirname, '..', 'tests', '.tmp')];
  if (resolved !== ':memory:' && !allowedRoots.some((root) => resolved.startsWith(root))) {
    throw new Error('拒绝删除非数据目录文件: ' + resolved);
  }
  for (const suffix of ['', '-wal', '-shm']) {
    const target = resolved + suffix;
    if (fs.existsSync(target)) {
      try { fs.rmSync(target, { force: true }); } catch (error) {
        if (error.code === 'EPERM' || error.code === 'EBUSY') {
          throw new Error('数据库正在被占用，无法重置：' + target);
        }
        throw error;
      }
    }
  }
  return openDatabase(resolved);
}

function getMeta(key, db = getDb()) {
  const row = db.prepare('SELECT `value` FROM app_meta WHERE `key` = ?').get(key);
  return row ? row.value : null;
}

function setMeta(key, value, db = getDb()) {
  db.prepare('INSERT INTO app_meta(`key`, `value`) VALUES (?, ?) ON CONFLICT(`key`) DO UPDATE SET `value` = excluded.`value`').run(key, String(value));
}

// ==================== 新增：双驱动异步 API ====================

function getPool() {
  if (!pool) {
    const mysql = require('mysql2/promise');
    pool = mysql.createPool(mysqlConfig);
  }
  return pool;
}

async function closePool() {
  if (pool) {
    try { await pool.end(); } catch {}
    pool = null;
  }
}

async function query(sql, params = []) {
  if (DRIVER === 'mysql') {
    const [rows] = await getPool().query(sql, params);
    return rows;
  }
  return getDb().prepare(sql).all(...params);
}

async function queryOne(sql, params = []) {
  if (DRIVER === 'mysql') {
    const [rows] = await getPool().query(sql, params);
    return rows.length ? rows[0] : null;
  }
  const row = getDb().prepare(sql).get(...params);
  return row === undefined ? null : row;
}

async function execute(sql, params = []) {
  if (DRIVER === 'mysql') {
    const [r] = await getPool().execute(sql, params);
    return { affectedRows: r.affectedRows, insertId: r.insertId, changedRows: r.changedRows };
  }
  const r = getDb().prepare(sql).run(...params);
  return { affectedRows: r.changes, insertId: Number(r.lastInsertRowid), changedRows: r.changes };
}

async function transactionAsync(dbOrFn, maybeFn) {
  const fn = typeof dbOrFn === 'function' ? dbOrFn : maybeFn;
  let explicitDb = typeof dbOrFn === 'function' ? null : dbOrFn;
  if (explicitDb && explicitDb.__isDbHandle) explicitDb = null;
  if (DRIVER === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      const api = {
        query: async (sql, p = []) => { const [rows] = await conn.query(sql, p); return rows; },
        queryOne: async (sql, p = []) => { const [rows] = await conn.query(sql, p); return rows.length ? rows[0] : null; },
        execute: async (sql, p = []) => { const [r] = await conn.execute(sql, p); return { affectedRows: r.affectedRows, insertId: r.insertId }; },
      };
      const result = await fn(makeHandle(api));
      await conn.commit();
      return result;
    } catch (error) {
      try { await conn.rollback(); } catch {}
      throw error;
    } finally {
      conn.release();
    }
  }
  const db = explicitDb || getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const api = {
      query: async (sql, p = []) => db.prepare(sql).all(...p),
      queryOne: async (sql, p = []) => { const row = db.prepare(sql).get(...p); return row === undefined ? null : row; },
      execute: async (sql, p = []) => { const r = db.prepare(sql).run(...p); return { affectedRows: r.changes, insertId: Number(r.lastInsertRowid) }; },
    };
    const result = await fn(makeHandle(api));
    db.exec('COMMIT;');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

async function getMetaAsync(key) {
  const row = await queryOne('SELECT `value` AS v FROM app_meta WHERE `key` = ?', [key]);
  return row ? row.v : null;
}

async function setMetaAsync(key, value) {
  if (DRIVER === 'mysql') {
    await execute('INSERT INTO app_meta(`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)', [key, String(value)]);
  } else {
    await execute('INSERT INTO app_meta(`key`, `value`) VALUES (?, ?) ON CONFLICT(`key`) DO UPDATE SET `value` = excluded.`value`', [key, String(value)]);
  }
}

async function pingDb() {
  const rows = await query('SELECT 1 AS ok');
  return rows[0];
}

function makeHandle(exec) {
  return {
    __isDbHandle: true,
    prepare(sql) {
      return {
        all: (...p) => exec.query(sql, p),
        get: (...p) => exec.queryOne(sql, p),
        run: (...p) => exec.execute(sql, p).then((r) => ({ changes: r.affectedRows, lastInsertRowid: r.insertId, insertId: r.insertId })),
      };
    },
    exec: (sql) => exec.execute(sql, []),
    tx: (fn) => transactionAsync(fn),
  };
}
function createDbHandle() {
  return makeHandle({ query, queryOne, execute });
}

module.exports = {
  SCHEMA_PATH,
  TASK3_SCHEMA_PATH,
  DRIVER,
  mysqlConfig,
  openDatabase,
  getDb,
  getPool,
  closePool,
  closeDb,
  transaction,
  transactionAsync,
  resetDatabase,
  getMeta,
  setMeta,
  getMetaAsync,
  setMetaAsync,
  query,
  queryOne,
  execute,
  pingDb,
  createDbHandle,
};
