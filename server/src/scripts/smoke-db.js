'use strict';
const mode = 'mysql';
const db = require('../db');
(async () => {
  await db.initializeDatabase();
  const rows = await db.query('SELECT COUNT(*) AS c FROM bike');
  console.log('[' + mode + '] bike count =', rows[0].c);
  const one = await db.queryOne('SELECT id, name FROM bike WHERE id = ?', [1]);
  console.log('[' + mode + '] bike#1 =', one && one.name);
  const v = await db.getMetaAsync('schema_version');
  console.log('[' + mode + '] schema_version =', v);
  await db.closePool();
  process.exit(0);
})().catch((e) => { console.error('[' + mode + '] FAILED:', e.message); process.exit(1); });
