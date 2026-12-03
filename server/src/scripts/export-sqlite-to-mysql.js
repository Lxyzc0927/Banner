'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SERVER_DIR = path.join(__dirname, '..', '..');
const dbFile = path.join(SERVER_DIR, 'data', 'app.db');
// 导出包含私有数据，默认写入 Git 已忽略的运行目录。
const outFile = path.join(SERVER_DIR, 'data', 'data_mysql.sql');

const TABLES = ['app_meta','admin_user','c_user','activity','signup','visit_event','ai_insight','audit_log','banner','news','bike','bike_image','favorite','chat_log'];

function esc(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Uint8Array) return "X'" + Buffer.from(v).toString('hex') + "'";
  const s = String(v)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\0/g, '');
  return "'" + s + "'";
}

const db = new DatabaseSync(dbFile, { readOnly: true });
const lines = ['SET NAMES utf8mb4;', 'SET FOREIGN_KEY_CHECKS = 0;', ''];
const counts = {};
for (const t of TABLES) {
  let rows;
  try {
    rows = db.prepare('SELECT * FROM ' + t).all();
  } catch (e) {
    console.log('跳过 ' + t + ': ' + e.message);
    continue;
  }
  counts[t] = rows.length;
  lines.push('-- ' + t + ': ' + rows.length + ' 行');
  lines.push('TRUNCATE TABLE `' + t + '`;');
  if (rows.length) {
    const cols = Object.keys(rows[0]);
    const colSql = cols.map((c) => '`' + c + '`').join(', ');
    for (const r of rows) {
      const vals = cols.map((c) => esc(r[c])).join(', ');
      lines.push('INSERT INTO `' + t + '` (' + colSql + ') VALUES (' + vals + ');');
    }
  }
  lines.push('');
}
lines.push('SET FOREIGN_KEY_CHECKS = 1;');
fs.writeFileSync(outFile, lines.join('\n'), 'utf8');
console.log(JSON.stringify(counts, null, 2));
console.log('已生成 ' + outFile);
db.close();
