'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const serverDir = path.resolve(__dirname, '..');
let transactionTail = Promise.resolve();

function openDatabase(file = ':memory:') {
  const database = new DatabaseSync(file);
  database.exec('PRAGMA foreign_keys = ON;');
  database.exec('PRAGMA busy_timeout = 5000;');
  database.exec(fs.readFileSync(path.join(serverDir, 'sql', 'schema.sql'), 'utf8'));
  const task3Schema = path.join(serverDir, 'sql', 'schema_task3.sql');
  if (fs.existsSync(task3Schema)) database.exec(fs.readFileSync(task3Schema, 'utf8'));
  const columns = database.prepare('PRAGMA table_info(admin_user)').all();
  if (!columns.some((column) => column.name === 'permissions')) {
    database.exec('ALTER TABLE admin_user ADD COLUMN permissions TEXT;');
  }
  return database;
}

// 只在内存测试中转换生产查询的日期分组和带前缀标识。
function toSqliteSql(sql) {
  return sql
    .replace(/DATE_FORMAT\(DATE_ADD\(STR_TO_DATE\(REPLACE\(LEFT\(created_at, 19\), 'T', ' '\), '%Y-%m-%d %H:%i:%s'\), INTERVAL (-?\d+) HOUR\), '%Y-%m-%d'\)/g,
      (_, offset) => "strftime('%Y-%m-%d', created_at, '" + offset + " hours')")
    .replace(/CONCAT\(('[uv]:'), (user_id|visitor_id)\)/g, '($1 || $2)');
}

function createAsyncDbHandle(database) {
  const handle = {
    __isDbHandle: true,
    __dialect: 'sqlite',
    prepare(sql) {
      return {
        all: (...params) => Promise.resolve(database.prepare(toSqliteSql(sql)).all(...params)),
        get: (...params) => Promise.resolve(database.prepare(toSqliteSql(sql)).get(...params)),
        run: (...params) => {
          const result = database.prepare(toSqliteSql(sql)).run(...params);
          const insertId = Number(result.lastInsertRowid);
          return Promise.resolve({ changes: result.changes, lastInsertRowid: insertId, insertId });
        },
      };
    },
    exec: (sql) => database.exec(sql),
    async transaction(fn) {
      let release;
      const previous = transactionTail;
      transactionTail = new Promise((resolve) => { release = resolve; });
      await previous;
      database.exec('BEGIN IMMEDIATE;');
      try {
        const result = await fn({ ...handle, __transaction: true });
        database.exec('COMMIT;');
        return result;
      } catch (error) {
        try { database.exec('ROLLBACK;'); } catch {}
        throw error;
      } finally {
        release();
      }
    },
  };
  return handle;
}

module.exports = { openDatabase, createAsyncDbHandle };
