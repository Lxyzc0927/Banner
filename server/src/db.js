'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { config } = require('./config');

const MYSQL_SCHEMA_PATH = path.join(__dirname, '..', 'sql', 'schema_mysql.sql');
const DRIVER = 'mysql';

const mysqlConfig = {
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.name,
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  dateStrings: true,
};

let pool = null;

function getPool() {
  if (!pool) {
    const mysql = require('mysql2/promise');
    pool = mysql.createPool(mysqlConfig);
  }
  return pool;
}

async function initializeDatabase() {
  if (!mysqlConfig.database) throw new Error('DB_NAME is required for MySQL');
  if (!mysqlConfig.password) throw new Error('DB_PASSWORD is required for MySQL');
  const mysql = require('mysql2/promise');
  const connection = await mysql.createConnection({ ...mysqlConfig, multipleStatements: true });
  try {
    await connection.query(fs.readFileSync(MYSQL_SCHEMA_PATH, 'utf8'));
    const [columns] = await connection.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND column_name = 'permissions'",
    );
    if (!columns.length) await connection.query('ALTER TABLE admin_user ADD COLUMN permissions TEXT NULL AFTER role');
    await connection.query("INSERT INTO app_meta(`key`, `value`) VALUES ('schema_version', '1') ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)");
  } finally {
    await connection.end();
  }
  return getPool();
}

async function closePool() {
  if (pool) {
    try { await pool.end(); } catch {}
    pool = null;
  }
}

async function query(sql, params = []) {
  const [rows] = await getPool().query(toMySqlSql(sql), params);
  return rows;
}

async function queryOne(sql, params = []) {
  const [rows] = await getPool().query(toMySqlSql(sql), params);
  return rows[0] || null;
}

async function execute(sql, params = []) {
  const [result] = await getPool().execute(toMySqlSql(sql), params);
  return { affectedRows: result.affectedRows, insertId: result.insertId, changedRows: result.changedRows };
}

async function transactionAsync(dbOrFn, maybeFn) {
  const fn = typeof dbOrFn === 'function' ? dbOrFn : maybeFn;
  const explicitDb = typeof dbOrFn === 'function' ? null : dbOrFn;
  if (explicitDb?.__transaction) return fn(explicitDb);
  if (explicitDb?.__dialect === 'sqlite') return explicitDb.transaction(fn);
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const api = {
      query: async (sql, params = []) => { const [rows] = await connection.query(toMySqlSql(sql), params); return rows; },
      queryOne: async (sql, params = []) => { const [rows] = await connection.query(toMySqlSql(sql), params); return rows[0] || null; },
      execute: async (sql, params = []) => { const [result] = await connection.execute(toMySqlSql(sql), params); return { affectedRows: result.affectedRows, insertId: result.insertId, changedRows: result.changedRows }; },
    };
    const result = await fn({ ...makeHandle(api), __transaction: true });
    await connection.commit();
    return result;
  } catch (error) {
    try { await connection.rollback(); } catch {}
    throw error;
  } finally {
    connection.release();
  }
}

async function getMetaAsync(key, db = null) {
  const row = db
    ? await db.prepare('SELECT `value` AS v FROM app_meta WHERE `key` = ?').get(key)
    : await queryOne('SELECT `value` AS v FROM app_meta WHERE `key` = ?', [key]);
  return row ? row.v : null;
}

async function setMetaAsync(key, value) {
  await execute('INSERT INTO app_meta(`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)', [key, String(value)]);
}

async function pingDb() {
  const rows = await query('SELECT 1 AS ok');
  return rows[0];
}

function toMySqlSql(sql) {
  return sql.replace(/ON CONFLICT\s*\(\s*user_id\s*,\s*bike_id\s*\)\s*DO NOTHING/i, 'ON DUPLICATE KEY UPDATE id = id');
}

function makeHandle(exec) {
  return {
    __isDbHandle: true,
    __dialect: 'mysql',
    prepare(sql) {
      return {
        all: (...params) => exec.query(toMySqlSql(sql), params),
        get: (...params) => exec.queryOne(toMySqlSql(sql), params),
        run: (...params) => exec.execute(toMySqlSql(sql), params).then((result) => ({
          changes: result.affectedRows,
          lastInsertRowid: result.insertId,
          insertId: result.insertId,
        })),
      };
    },
    exec: (sql) => exec.execute(toMySqlSql(sql), []),
    tx: (fn) => transactionAsync(fn),
  };
}

function createDbHandle() {
  return makeHandle({ query, queryOne, execute });
}

module.exports = {
  MYSQL_SCHEMA_PATH,
  DRIVER,
  mysqlConfig,
  getPool,
  closePool,
  initializeDatabase,
  transactionAsync,
  getMetaAsync,
  setMetaAsync,
  query,
  queryOne,
  execute,
  pingDb,
  createDbHandle,
};
