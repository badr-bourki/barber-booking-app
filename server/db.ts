import { createClient, type Client, type InValue, type Transaction } from '@libsql/client';
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';

/**
 * طبقة قاعدة البيانات:
 * - على Vercel: Supabase/PostgreSQL عبر DATABASE_URL (postgresql://…)،
 *   لأن دوال serverless بلا قرص دائم فملف SQLite المحلي هناك مؤقت.
 * - محليًا وعلى Docker/Railway/VPS: ملف libSQL/SQLite على قرص دائم،
 *   أو Turso إن ضُبطت متغيراته. نفس SQL في app.ts، والترجمة هنا.
 */

// COUNT(*) في PostgreSQL يعود int8؛ نحوّله لعدد عادي للـ JSON
pg.types.setTypeParser(20, (v: string) => Number.parseInt(v, 10));

export interface ExecuteResult {
  rows: Record<string, unknown>[];
  rowsAffected: number;
  lastInsertRowid: number;
}

export interface Executor {
  execute(input: string | { sql: string; args?: unknown[] }): Promise<ExecuteResult>;
}

export interface Tx extends Executor {
  commit(): Promise<void>;
  rollback(): Promise<void>;
  close(): void;
  closed: boolean;
}

export interface Db extends Executor {
  transaction(mode: 'write'): Promise<Tx>;
  executeMultiple(sql: string): Promise<void>;
  kind: 'postgres' | 'libsql';
}

export interface DbConfig {
  url: string;
  authToken?: string;
  remote: boolean;
  kind: 'postgres' | 'libsql';
}

const REMOTE_SCHEMES = ['libsql://', 'https://', 'http://', 'wss://', 'ws://'];
export const isRemoteUrl = (url: string) => REMOTE_SCHEMES.some((s) => url.startsWith(s));
export const isPostgresUrl = (url: string) => url.startsWith('postgres://') || url.startsWith('postgresql://');

/**
 * حلّ إعداد القاعدة من البيئة، بالأولوية:
 * 1. DATABASE_URL بصيغة postgresql:// — Supabase (Transaction pooler).
 * 2. POSTGRES_URL — تكامل Supabase على Vercel يضبطه بهذا الاسم.
 * 3. TURSO_DATABASE_URL (+ TURSO_AUTH_TOKEN).
 * 4. DATABASE_URL بصيغة libsql:// أو file:.
 * 5. DATABASE_PATH أو الافتراضي المحلي file:./data/barber.db.
 */
export function resolveDbConfig(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (databaseUrl && isPostgresUrl(databaseUrl)) {
    return { url: databaseUrl, remote: true, kind: 'postgres' };
  }
  const postgresUrl = env.POSTGRES_URL?.trim() || env.SUPABASE_DATABASE_URL?.trim();
  if (postgresUrl && isPostgresUrl(postgresUrl)) {
    return { url: postgresUrl, remote: true, kind: 'postgres' };
  }
  const tursoUrl = env.TURSO_DATABASE_URL?.trim();
  if (tursoUrl) {
    return { url: tursoUrl, authToken: env.TURSO_AUTH_TOKEN?.trim() || undefined, remote: isRemoteUrl(tursoUrl), kind: 'libsql' };
  }
  if (databaseUrl) {
    return { url: databaseUrl, authToken: env.TURSO_AUTH_TOKEN?.trim() || undefined, remote: isRemoteUrl(databaseUrl), kind: 'libsql' };
  }
  const dbPath = env.DATABASE_PATH?.trim() || './data/barber.db';
  return { url: dbPath === ':memory:' ? ':memory:' : `file:${dbPath}`, remote: false, kind: 'libsql' };
}

const isPlaceholder = (v: string) => /change|example|placeholder|your[-_]/i.test(v);

export function productionEnvProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  const isProduction = env.NODE_ENV === 'production';
  const onVercel = env.VERCEL === '1' || env.VERCEL === 'true';
  const vercelEnv = env.VERCEL_ENV;
  const vercelHosted = onVercel && vercelEnv !== 'development';

  if (vercelHosted) {
    const cfg = resolveDbConfig(env);
    if (!cfg.remote) {
      problems.push(
        'على Vercel يلزم قاعدة Supabase سحابية: اضبط DATABASE_URL (يبدأ بـ postgresql://، من Supabase ثم Connect ثم Transaction pooler) في متغيرات بيئة مشروع Vercel، لأن قرص دوال serverless مؤقت وستضيع المواعيد بملف محلي',
      );
    } else if (cfg.kind === 'libsql' && !env.TURSO_AUTH_TOKEN?.trim()) {
      problems.push('TURSO_AUTH_TOKEN مفقود لقاعدة Turso المضبوطة في متغيرات بيئة Vercel (لا ترسله في المحادثة)');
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

// ---------- ترجمة SQL إلى PostgreSQL ----------

/** يحوّل SQL بأسلوب SQLite (?) إلى PostgreSQL ($1…) مع RETURNING id للإدخالات. */
export function toPostgresSql(sql: string): string {
  let out = sql.trim();
  const insertOrIgnore = /^INSERT\s+OR\s+IGNORE\s+INTO/i.test(out);
  if (insertOrIgnore) out = out.replace(/^INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');
  let n = 0;
  out = out.replace(/\?/g, () => `$${++n}`);
  if (/^INSERT\s+INTO/i.test(out) && !/RETURNING/i.test(out)) {
    out = `${out.replace(/;$/, '')}${insertOrIgnore ? ' ON CONFLICT DO NOTHING' : ''} RETURNING id`;
  }
  return out;
}

// ---------- مساعدات استعلام ----------

type Row = Record<string, unknown>;

function normalizeRow(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[k] = typeof v === 'bigint' ? Number(v) : v;
  return out;
}

export async function all<T = Row>(db: Executor, sql: string, args: InValue[] = []): Promise<T[]> {
  const rs = await db.execute({ sql, args: args as unknown[] });
  return rs.rows.map((r) => normalizeRow(r)) as T[];
}

export async function one<T = Row>(db: Executor, sql: string, args: InValue[] = []): Promise<T | undefined> {
  const rows = await all<T>(db, sql, args);
  return rows[0];
}

export async function run(
  db: Executor,
  sql: string,
  args: InValue[] = [],
): Promise<{ changes: number; lastInsertRowid: number }> {
  const rs = await db.execute({ sql, args: args as unknown[] });
  return { changes: rs.rowsAffected, lastInsertRowid: Number(rs.lastInsertRowid ?? 0) };
}

export const isBusyError = (err: unknown): boolean =>
  err instanceof Error &&
  /busy|locked|SQLITE_BUSY|deadlock|serialization|could not serialize|40001|40P01/i.test(
    `${err.message} ${(err as { code?: string }).code ?? ''}`,
  );

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * معاملة كتابة مع إعادة محاولة عند الازدحام.
 * على PostgreSQL نأخذ قفلًا استشاريًا داخل المعاملة فيتسلسل الكتّاب،
 * فلا يمرّ حجزان متداخلان معًا ويرى الخاسر الحجز الفائز فيرفضه فحص التداخل.
 */
export async function writeTransaction<T>(db: Db, fn: (tx: Tx) => Promise<T>, attempts = 12): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let tx: Tx | undefined;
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

// ---------- تنفيذ libSQL ----------

function wrapLibsql(client: Client): Db {
  const exec = async (
    target: Pick<Client, 'execute'> | Transaction,
    input: string | { sql: string; args?: unknown[] },
  ): Promise<ExecuteResult> => {
    const rs =
      typeof input === 'string'
        ? await target.execute(input)
        : await target.execute({ sql: input.sql, args: (input.args ?? []) as InValue[] });
    return {
      rows: rs.rows as unknown as Record<string, unknown>[],
      rowsAffected: rs.rowsAffected,
      lastInsertRowid: Number(rs.lastInsertRowid ?? 0),
    };
  };
  return {
    kind: 'libsql',
    execute: (input) => exec(client, input),
    executeMultiple: async (sql) => {
      await client.executeMultiple(sql);
    },
    transaction: async () => {
      const tx = await client.transaction('write');
      return {
        get closed() {
          return tx.closed;
        },
        execute: (input) => exec(tx, input),
        commit: () => tx.commit(),
        rollback: () => tx.rollback(),
        close: () => tx.close(),
      };
    },
  };
}

// ---------- تنفيذ PostgreSQL (Supabase) ----------

function wrapPostgres(pool: pg.Pool): Db {
  const query = async (
    runner: Pick<pg.Pool, 'query'> | pg.PoolClient,
    input: string | { sql: string; args?: unknown[] },
  ): Promise<ExecuteResult> => {
    const sql = typeof input === 'string' ? input : input.sql;
    const args = typeof input === 'string' ? [] : (input.args ?? []);
    const rs = await runner.query(toPostgresSql(sql), args as unknown[]);
    return {
      rows: rs.rows as Record<string, unknown>[],
      rowsAffected: rs.rowCount ?? 0,
      lastInsertRowid: Number((rs.rows[0] as { id?: number } | undefined)?.id ?? 0),
    };
  };
  return {
    kind: 'postgres',
    execute: (input) => query(pool, input),
    executeMultiple: async (sql) => {
      await pool.query(sql);
    },
    transaction: async () => {
      const client = await pool.connect();
      let closed = false;
      const release = () => {
        if (!closed) {
          closed = true;
          client.release();
        }
      };
      try {
        await client.query('BEGIN');
        // تسلسل الكتّاب لمنع الحجز المزدوج، كما في SQLite
        await client.query('SELECT pg_advisory_xact_lock(727272)');
      } catch (err) {
        release();
        throw err;
      }
      return {
        get closed() {
          return closed;
        },
        execute: (input) => query(client, input),
        commit: async () => {
          await client.query('COMMIT');
        },
        rollback: async () => {
          await client.query('ROLLBACK');
        },
        close: release,
      };
    },
  };
}

// ---------- فتح القاعدة والتهيئة ----------

export async function openDb(config: DbConfig = resolveDbConfig()): Promise<Db> {
  if (config.kind === 'postgres') {
    const pool = new pg.Pool({
      connectionString: config.url,
      // Supabase يفرض SSL؛ سلسلة الاتصال من اللوحة تتضمن sslmode غالبًا
      ssl: /sslmode=disable/i.test(config.url) ? undefined : { rejectUnauthorized: false },
      max: 1,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    });
    const db = wrapPostgres(pool);
    await initDb(db, config);
    return db;
  }
  if (!config.remote && config.url.startsWith('file:')) {
    const filePath = config.url.slice('file:'.length);
    if (filePath && filePath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
    }
  }
  const db = wrapLibsql(createClient({ url: config.url, authToken: config.authToken }));
  await initDb(db, config);
  return db;
}

async function initDb(db: Db, config: DbConfig): Promise<void> {
  if (db.kind === 'libsql' && !config.remote) {
    await db.executeMultiple('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  }
  await writeTransaction(db, async (tx) => {
    await migrate(tx, db.kind);
    await seed(tx);
  });
}

const SCHEMA_SQLITE = `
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
  `;

const SCHEMA_POSTGRES = SCHEMA_SQLITE.replaceAll('INTEGER PRIMARY KEY AUTOINCREMENT', 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY').replace(
  "DEFAULT (datetime('now'))",
  "DEFAULT ((now() AT TIME ZONE 'utc')::text)",
);

async function migrate(tx: Tx, kind: Db['kind']): Promise<void> {
  const schema = kind === 'postgres' ? SCHEMA_POSTGRES : SCHEMA_SQLITE;
  for (const stmt of schema.split(';').map((s) => s.trim()).filter(Boolean)) {
    await tx.execute(stmt);
  }
}

async function seed(tx: Tx): Promise<void> {
  await run(
    tx,
    `INSERT OR IGNORE INTO settings (id, shop_name, phone, whatsapp, address, city)
     VALUES (1, 'صالون الرجال', '0706467047', '0706467047', 'دار 16، أولاد أحمد 3، دار بوعزة، النواصر، الدار البيضاء', 'الدار البيضاء')`,
  );

  const barberCount = (await one<{ c: number }>(tx, 'SELECT COUNT(*) AS c FROM barbers'))?.c ?? 0;
  if (barberCount === 0) {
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
