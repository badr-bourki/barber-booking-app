// نسخ احتياطي لقاعدة المواعيد، محليًا أو من Turso.
//
// محليًا/Docker (ملف SQLite):
//   node scripts/backup.mjs [مسار-القاعدة] [مجلد-النسخ]
//   DATABASE_PATH=/data/barber.db npm run backup
//   ينتج ملف .db متسقًا عبر VACUUM INTO أثناء عمل الخدمة، ويتحقق من سلامته.
//
// من Turso (إنتاج Vercel):
//   TURSO_DATABASE_URL=libsql://… TURSO_AUTH_TOKEN=… npm run backup
//   ينتج ملف .sql منطقيًا (المخطط + كل الصفوف) يمكن استرجاعه في قاعدة
//   libSQL/SQLite فارغة. لا تضع التوكن في الكود أو Git؛ مرّره من البيئة فقط.
//   بديل إضافي: نسخ Turso المدمجة/نقاط الاسترجاع من لوحة Turso أو CLI
//   (turso db shell <db> .dump) — راجع README.
import { createClient } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[3] ?? process.env.BACKUP_DIR ?? './backups';
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
fs.mkdirSync(outDir, { recursive: true });

const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
const databaseUrl = process.env.DATABASE_URL?.trim();
const remoteUrl = [tursoUrl, databaseUrl].find(
  (u) => u && /^(libsql|https?|wss?):\/\//.test(u),
);

const sqlLiteral = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
};

async function backupRemote(url) {
  const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  try {
    const schema = await client.execute(
      `SELECT type, name, sql FROM sqlite_master
       WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
       ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name`,
    );
    const lines = [
      `-- نسخة احتياطية منطقية لصالون الرجال من Turso — ${new Date().toISOString()}`,
      'PRAGMA foreign_keys = OFF;',
      'BEGIN TRANSACTION;',
    ];
    let appointments = 0;
    for (const row of schema.rows) {
      if (row.type === 'table') {
        lines.push(`${row.sql};`);
        const data = await client.execute(`SELECT * FROM "${row.name}"`);
        for (const r of data.rows) {
          const cols = data.columns.map((c) => `"${c}"`).join(', ');
          const vals = data.columns.map((c) => sqlLiteral(r[c])).join(', ');
          lines.push(`INSERT INTO "${row.name}" (${cols}) VALUES (${vals});`);
          if (row.name === 'appointments') appointments++;
        }
      }
    }
    for (const row of schema.rows) {
      if (row.type !== 'table') lines.push(`${row.sql};`);
    }
    lines.push('COMMIT;', 'PRAGMA foreign_keys = ON;', '');
    const outPath = path.resolve(outDir, `barber-backup-${stamp}.sql`);
    fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
    console.log(`تم النسخ الاحتياطي من Turso: ${outPath} (المواعيد المحفوظة: ${appointments})`);
  } finally {
    client.close();
  }
}

async function backupLocalFile() {
  const dbPath = process.argv[2] ?? process.env.DATABASE_PATH ?? './data/barber.db';
  if (!fs.existsSync(dbPath)) {
    console.error(`خطأ: قاعدة البيانات غير موجودة: ${dbPath}`);
    process.exit(1);
  }
  const outPath = path.resolve(outDir, `barber-backup-${stamp}.db`);
  const db = createClient({ url: `file:${path.resolve(dbPath)}` });
  try {
    // VACUUM INTO لا يقبل باراميترات؛ نهرب علامات الاقتباس المفردة في المسار
    await db.execute(`VACUUM INTO '${outPath.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
  const copy = createClient({ url: `file:${outPath}` });
  try {
    const check = await copy.execute('PRAGMA integrity_check');
    const result = Object.values(check.rows[0])[0];
    if (result !== 'ok') {
      console.error(`خطأ: فحص سلامة النسخة فشل: ${result}`);
      process.exit(1);
    }
    const count = await copy.execute('SELECT COUNT(*) AS c FROM appointments');
    console.log(`تم النسخ الاحتياطي: ${outPath} (المواعيد المحفوظة: ${count.rows[0].c})`);
  } finally {
    copy.close();
  }
}

if (remoteUrl && !process.argv[2]) {
  await backupRemote(remoteUrl);
} else {
  await backupLocalFile();
}
