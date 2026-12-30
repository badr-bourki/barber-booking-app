import { createClient, type Client, type InValue, type Transaction } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';

/**
 * طبقة قاعدة البيانات عبر libSQL (@libsql/client):
 * - على Vercel: قاعدة Turso سحابية (libsql://…) لأن دوال serverless بلا قرص دائم،
 *   فملف SQLite المحلي هناك مؤقت وستضيع المواعيد.
 * - محليًا وعلى Docker/Railway/VPS: ملف file: على قرص دائم، بنفس SQL تمامًا.
 */
export type Db = Client;
/** منفّذ SQL: العميل نفسه أو معاملة جارية (نفس واجهة execute). */
export type Executor = Pick<Client, 'execute'> | Transaction;

export interface DbConfig {
  url: string;
  authToken?: string;
  /** true إذا كانت القاعدة بعيدة (Turso) لا ملفًا محليًا. */
  remote: boolean;
}

const REMOTE_SCHEMES = ['libsql://', 'https://', 'http://', 'wss://', 'ws://'];
export const isRemoteUrl = (url: string) => REMOTE_SCHEMES.some((s) => url.startsWith(s));

/**
 * حلّ إعداد القاعدة من البيئة، بالأولوية:
 * 1. TURSO_DATABASE_URL (+ TURSO_AUTH_TOKEN) — تكامل Turso على Vercel يضبطهما بهذين الاسمين.
 * 2. DATABASE_URL — يقبل libsql://… أو file:./data/barber.db.
 * 3. DATABASE_PATH — مسار ملف (Docker/Railway: /data/barber.db).
 * 4. الافتراضي المحلي file:./data/barber.db.
 */
export function resolveDbConfig(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const tursoUrl = env.TURSO_DATABASE_URL?.trim();
  if (tursoUrl) {
    return { url: tursoUrl, authToken: env.TURSO_AUTH_TOKEN?.trim() || undefined, remote: isRemoteUrl(tursoUrl) };
  }
  const databaseUrl = env.DATABASE_URL?.trim();
  if (databaseUrl) {
    return {
      url: databaseUrl,
      authToken: env.TURSO_AUTH_TOKEN?.trim() || undefined,
      remote: isRemoteUrl(databaseUrl),
    };
  }
  const dbPath = env.DATABASE_PATH?.trim() || './data/barber.db';
  return { url: dbPath === ':memory:' ? ':memory:' : `file:${dbPath}`, remote: false };
}

const isPlaceholder = (v: string) => /change|example|placeholder|your[-_]/i.test(v);

/**
 * مشاكل إعداد الإنتاج (قائمة عربية فارغة = سليم).
 * على Vercel (غير بيئة التطوير المحلية) نرفض العمل دون Turso حتى لا تُحفظ
 * المواعيد في ملف مؤقت يختفي مع كل cold start.
 */
export function productionEnvProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  const isProduction = env.NODE_ENV === 'production';
  const onVercel = env.VERCEL === '1' || env.VERCEL === 'true';
  const vercelEnv = env.VERCEL_ENV; // production | preview | development
  const vercelHosted = onVercel && vercelEnv !== 'development';

  if (vercelHosted) {
    const cfg = resolveDbConfig(env);
    if (!cfg.remote) {
      problems.push(
        'على Vercel يلزم قاعدة Turso سحابية: اضبط TURSO_DATABASE_URL (يبدأ بـ libsql://) في متغيرات بيئة مشروع Vercel، لأن قرص دوال serverless مؤقت وستضيع المواعيد بملف محلي',
      );
    }
    if (!env.TURSO_AUTH_TOKEN?.trim()) {
      problems.push('TURSO_AUTH_TOKEN مفقود: أنشئ token لقاعدة Turso واضبطه في متغيرات بيئة مشروع Vercel (لا ترسله في المحادثة)');
    }
  }

  if (isProduction || vercelHosted) {
    const adminPassword = env.ADMIN_PASSWORD ?? '';
    const sessionSecret = env.SESSION_SECRET ?? '';
    if (!adminPassword || adminPassword.length < 12 || isPlaceholder(adminPassword)) {
      problems.push('ADMIN_PASSWORD يجب أن يكون كلمة مرور قوية من 12 حرفًا على الأقل');
    }
    if (!sessionSecret || sessionSecret.length < 32 || isPlaceholder(sessionSecret)) {
      problems.push('SESSION_SECRET يجب أن يكون سلسلة عشوائية من 32 حرفًا على الأقل (ولّدها بـ: openssl rand -hex 32)');
    }
  }
  return problems;
}

// ---------- مساعدات استعلام غير متزامنة ----------

type Row = Record<string, unknown>;

function normalizeRow(row: Row): Row {
  // libSQL قد يعيد الأعداد الصحيحة الكبيرة bigint؛ نحوّلها لأعداد عادية للـ JSON
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[k] = typeof v === 'bigint' ? Number(v) : v;
  return out;
}

export async function all<T = Row>(db: Executor, sql: string, args: InValue[] = []): Promise<T[]> {
  const rs = await db.execute({ sql, args });
  return rs.rows.map((r) => normalizeRow(r as unknown as Row)) as T[];
}

export async function one<T = Row>(
  db: Executor,
  sql: string,
  args: InValue[] = [],
): Promise<T | undefined> {
  const rows = await all<T>(db, sql, args);
  return rows[0];
}

export async function run(
  db: Executor,
  sql: string,
  args: InValue[] = [],
): Promise<{ changes: number; lastInsertRowid: number }> {
  const rs = await db.execute({ sql, args });
  return { changes: rs.rowsAffected, lastInsertRowid: Number(rs.lastInsertRowid ?? 0) };
}

export const isBusyError = (err: unknown): boolean =>
  err instanceof Error && /busy|locked|SQLITE_BUSY/i.test(err.message);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * معاملة كتابة مع إعادة محاولة عند ازدحام الكتّاب (SQLITE_BUSY).
 * على Turso توجد كاتبة واحدة في كل لحظة؛ المعاملة المتزامنة تنتظر أو تفشل
 * بسرعة حسب المهلة، فإعادة المحاولة تجعل الخاسر يرى الحجز الفائز ويرفضه
 * بفحص التداخل بدل خطأ خادم.
 */
export async function writeTransaction<T>(
  db: Db,
  fn: (tx: Transaction) => Promise<T>,
  attempts = 12,
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let tx: Transaction | undefined;
    try {
      tx = await db.transaction('write');
      const result = await fn(tx);
      await tx.commit();
      return result;
    } catch (err) {
      lastErr = err;
      if (tx && !tx.closed) {
        try {
          await tx.rollback();
        } catch {
          /* المعاملة أُغلقت أصلًا */
        }
      }
      if (!isBusyError(err) || attempt === attempts - 1) throw err;
      await sleep(40 + attempt * 40 + Math.floor(Math.random() * 40));
    } finally {
      tx?.close();
    }
  }
  throw lastErr;
}

// ---------- فتح القاعدة والتهيئة ----------

export async function openDb(config: DbConfig = resolveDbConfig()): Promise<Db> {
  if (!config.remote && config.url.startsWith('file:')) {
    const filePath = config.url.slice('file:'.length);
    if (filePath && filePath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
    }
  }
  const db = createClient({ url: config.url, authToken: config.authToken });
  await initDb(db, config.remote);
  return db;
}

async function initDb(db: Db, remote: boolean): Promise<void> {
  if (!remote) {
    // ملف محلي: WAL ومهلة ازدحام حتى لا يفشل حجز متزامن فورًا.
    // على Turso هذه الـ PRAGMA غير لازمة (الخادم يديرها) وقد تُرفض.
    await db.executeMultiple(
      'PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;',
    );
  }
  // المخطط والبذرة داخل معاملة كتابة واحدة: آمن مع cold starts متزامنة،
  // فالثانية تنتظر ثم ترى البيانات موجودة فلا تكرر شيئًا.
  await writeTransaction(db, async (tx) => {
    await migrate(tx);
    await seed(tx);
  });
}

async function migrate(tx: Transaction): Promise<void> {
  await tx.executeMultiple(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      shop_name TEXT NOT NULL DEFAULT 'صالون الرجال',
      phone TEXT NOT NULL DEFAULT '',
      whatsapp TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS barbers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      price_mad INTEGER NOT NULL,
      duration_min INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0
    );
    -- day_of_week: 0=الأحد ... 6=السبت. الأوقات بالدقائق من منتصف الليل (بتوقيت Africa/Casablanca)
    CREATE TABLE IF NOT EXISTS working_hours (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      barber_id INTEGER NOT NULL REFERENCES barbers(id) ON DELETE CASCADE,
      day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
      is_open INTEGER NOT NULL DEFAULT 1,
      start_min INTEGER NOT NULL DEFAULT 600,
      end_min INTEGER NOT NULL DEFAULT 1200,
      break_start_min INTEGER,
      break_end_min INTEGER,
      UNIQUE (barber_id, day_of_week)
    );
    -- barber_id NULL = إغلاق للمحل كله
    CREATE TABLE IF NOT EXISTS time_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      barber_id INTEGER REFERENCES barbers(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      start_min INTEGER NOT NULL,
      end_min INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      cancel_token_hash TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      barber_id INTEGER NOT NULL REFERENCES barbers(id),
      service_id INTEGER NOT NULL REFERENCES services(id),
      date TEXT NOT NULL,
      start_min INTEGER NOT NULL,
      end_min INTEGER NOT NULL,
      price_mad INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed'
        CHECK (status IN ('confirmed','cancelled','completed','no_show')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_appt_barber_date ON appointments (barber_id, date, status);
    CREATE INDEX IF NOT EXISTS idx_blocks_date ON time_blocks (date);
  `);
}

async function seed(tx: Transaction): Promise<void> {
  await run(
    tx,
    `INSERT OR IGNORE INTO settings (id, shop_name, phone, whatsapp, address, city)
     VALUES (1, 'صالون الرجال', '0706467047', '0706467047', 'دار 16، أولاد أحمد 3، دار بوعزة، النواصر، الدار البيضاء', 'الدار البيضاء')`,
  );

  const barberCount = (await one<{ c: number }>(tx, 'SELECT COUNT(*) AS c FROM barbers'))?.c ?? 0;
  if (barberCount === 0) {
    // 10:00–20:00، استراحة 14:00–15:00، الأحد عطلة أسبوعية — كلها قابلة للتعديل من /admin
    for (const [i, name] of ['يوسف', 'مجيد'].entries()) {
      const { lastInsertRowid: id } = await run(tx, 'INSERT INTO barbers (name, sort) VALUES (?, ?)', [name, i]);
      for (let day = 0; day <= 6; day++) {
        await run(
          tx,
          `INSERT INTO working_hours (barber_id, day_of_week, is_open, start_min, end_min, break_start_min, break_end_min)
           VALUES (?, ?, ?, 600, 1200, 840, 900)`,
          [id, day, day === 0 ? 0 : 1],
        );
      }
    }
  }

  const serviceCount = (await one<{ c: number }>(tx, 'SELECT COUNT(*) AS c FROM services'))?.c ?? 0;
  if (serviceCount === 0) {
    // كل خدمة بين 30 و40 دقيقة؛ الأسعار والمدد قابلة للتعديل من /admin
    const services: Array<[string, number, number]> = [
      ['قص شعر', 20, 30],
      ['تشذيب لحية', 20, 30],
      ['قص شعر + لحية', 50, 40],
      ['حلاقة أطفال', 25, 30],
      ['قص وتصفيف', 60, 40],
    ];
    for (const [i, [name, price, dur]] of services.entries()) {
      await run(tx, 'INSERT INTO services (name, price_mad, duration_min, sort) VALUES (?, ?, ?, ?)', [
        name,
        price,
        dur,
        i,
      ]);
    }
  }
}
