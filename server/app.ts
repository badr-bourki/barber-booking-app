import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { all, one, run, writeTransaction, type Db } from './db.js';
import {
  availableSlotsAnyBarber,
  availableSlotsForBarber,
  firstAvailableBarber,
  isSlotAvailable,
} from './availability.js';
import {
  dateInBookingWindow,
  isValidDateStr,
  minToTime,
  nowInCasablanca,
  timeToMin,
} from './time.js';

const STATUSES = ['confirmed', 'cancelled', 'completed', 'no_show'] as const;

// ---------- أدوات عامة ----------

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

function safeEqual(a: string, b: string): boolean {
  const ha = Buffer.from(sha256(a));
  const hb = Buffer.from(sha256(b));
  return crypto.timingSafeEqual(ha, hb);
}

function bookingCode(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // دون أحرف ملتبسة
  return Array.from(crypto.randomBytes(6))
    .map((n) => alphabet[n % alphabet.length])
    .join('');
}

/** هاتف مغربي أو دولي معقول: 9–15 رقمًا، يقبل + ومسافات وشرطات. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\s()-]/g, '');
  if (!/^\+?\d{9,15}$/.test(cleaned)) return null;
  return cleaned;
}

function rateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = req.ip ?? 'unknown';
    const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length >= max) {
      res.status(429).json({ error: 'طلبات كثيرة، حاول بعد قليل.' });
      return;
    }
    list.push(now);
    hits.set(key, list);
    next();
  };
}

const bad = (res: Response, msg: string) => res.status(400).json({ error: msg });

/** Express 4 لا يلتقط رفض الدوال غير المتزامنة؛ نمرّره لمعالج الأخطاء. */
type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;
const wrap =
  (fn: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };

function publicAppointment(row: Record<string, unknown>) {
  // لا نسرّب cancel_token_hash أبدًا
  return {
    id: row.id,
    code: row.code,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    barberId: row.barber_id,
    barberName: row.barber_name,
    serviceId: row.service_id,
    serviceName: row.service_name,
    date: row.date,
    start: minToTime(row.start_min as number),
    end: minToTime(row.end_min as number),
    priceMad: row.price_mad,
    status: row.status,
    createdAt: row.created_at,
  };
}

const APPT_SELECT = `
  SELECT a.*, b.name AS barber_name, s.name AS service_name
  FROM appointments a
  JOIN barbers b ON b.id = a.barber_id
  JOIN services s ON s.id = a.service_id`;

// ---------- التطبيق ----------

export interface AppOptions {
  adminPassword?: string;
  sessionSecret?: string;
  publicUrl?: string;
}

export function createApp(db: Db, opts: AppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
    );
    next();
  });

  const sessionSecret =
    opts.sessionSecret ||
    (opts.adminPassword ? sha256(`session:${opts.adminPassword}`) : crypto.randomBytes(32).toString('hex'));

  function signSession(): string {
    const payload = Buffer.from(
      JSON.stringify({ exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }),
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  function isAdmin(req: Request): boolean {
    const cookie = req.headers.cookie ?? '';
    const match = /(?:^|;\s*)admin_session=([^;]+)/.exec(cookie);
    if (!match) return false;
    const [payload, sig] = decodeURIComponent(match[1]).split('.');
    if (!payload || !sig) return false;
    const expected = crypto
      .createHmac('sha256', sessionSecret)
      .update(payload)
      .digest('base64url');
    if (!safeEqual(sig, expected)) return false;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { exp: number };
      return data.exp > Date.now();
    } catch {
      return false;
    }
  }

  const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    if (!isAdmin(req)) {
      res.status(401).json({ error: 'يلزم تسجيل الدخول.' });
      return;
    }
    next();
  };

  // فحص صحة خفيف لمنصات الاستضافة وDocker — دون أي بيانات حساسة
  app.get(
    '/healthz',
    wrap(async (_req, res) => {
      try {
        await db.execute('SELECT 1');
        res.json({ status: 'ok' });
      } catch {
        res.status(503).json({ status: 'error' });
      }
    }),
  );

  // ===== واجهة الزبون =====

  app.get(
    '/api/public/shop',
    wrap(async (_req, res) => {
      const settings = (await one(db, 'SELECT * FROM settings WHERE id = 1')) as Record<string, unknown>;
      const services = await all(
        db,
        'SELECT id, name, price_mad, duration_min FROM services WHERE active = 1 ORDER BY sort, id',
      );
      const barbers = await all(db, 'SELECT id, name FROM barbers WHERE active = 1 ORDER BY sort, id');
      res.json({
        shop: {
          name: settings.shop_name,
          phone: settings.phone,
          whatsapp: settings.whatsapp,
          address: settings.address,
          city: settings.city,
        },
        services: services.map((s) => ({
          id: s.id,
          name: s.name,
          priceMad: s.price_mad,
          durationMin: s.duration_min,
        })),
        barbers,
        today: nowInCasablanca().date,
      });
    }),
  );

  app.get(
    '/api/public/availability',
    wrap(async (req, res) => {
      const date = req.query.date;
      const serviceId = Number(req.query.serviceId);
      const barberIdRaw = req.query.barberId;
      if (!isValidDateStr(date)) return bad(res, 'تاريخ غير صالح.');
      if (!dateInBookingWindow(date)) return bad(res, 'التاريخ خارج فترة الحجز المسموحة.');
      const service = await one<{ duration_min: number }>(
        db,
        'SELECT duration_min FROM services WHERE id = ? AND active = 1',
        [serviceId],
      );
      if (!service) return bad(res, 'خدمة غير موجودة.');

      let slots: number[];
      if (barberIdRaw === undefined || barberIdRaw === 'any' || barberIdRaw === '') {
        slots = await availableSlotsAnyBarber(db, date, service.duration_min);
      } else {
        const barberId = Number(barberIdRaw);
        const barber = await one(db, 'SELECT id FROM barbers WHERE id = ? AND active = 1', [barberId]);
        if (!barber) return bad(res, 'حلاق غير موجود.');
        slots = await availableSlotsForBarber(db, barberId, date, service.duration_min);
      }
      res.json({ date, slots: slots.map(minToTime) });
    }),
  );

  app.post(
    '/api/public/appointments',
    rateLimiter(10, 10 * 60 * 1000),
    wrap(async (req, res) => {
      const { customerName, customerPhone, serviceId, barberId, date, start } = req.body ?? {};
      const name = typeof customerName === 'string' ? customerName.trim() : '';
      if (name.length < 2 || name.length > 80) return bad(res, 'أدخل الاسم الكامل.');
      const phone = normalizePhone(customerPhone);
      if (!phone) return bad(res, 'رقم هاتف غير صالح.');
      if (!isValidDateStr(date) || !dateInBookingWindow(date))
        return bad(res, 'تاريخ غير صالح أو خارج فترة الحجز.');
      const startMin = timeToMin(start);
      if (startMin === null) return bad(res, 'وقت غير صالح.');

      const service = await one<{ id: number; name: string; price_mad: number; duration_min: number }>(
        db,
        'SELECT id, name, price_mad, duration_min FROM services WHERE id = ? AND active = 1',
        [Number(serviceId)],
      );
      if (!service) return bad(res, 'خدمة غير موجودة.');

      const wantedBarber =
        barberId === undefined || barberId === null || barberId === 'any'
          ? null
          : Number(barberId);
      if (wantedBarber !== null) {
        const barber = await one(db, 'SELECT id FROM barbers WHERE id = ? AND active = 1', [wantedBarber]);
        if (!barber) return bad(res, 'حلاق غير موجود.');
      }

      const cancelToken = crypto.randomBytes(24).toString('hex');

      // معاملة كتابة libSQL: فحص التداخل والإدخال معًا تحت قفل الكتابة،
      // فلا يمكن لحجزين متداخلين عند نفس الحلاق أن يمرّا معًا حتى من
      // دوال Vercel متزامنة. عند ازدحام الكتّاب تُعاد المحاولة تلقائيًا.
      const outcome = await writeTransaction(db, async (tx) => {
        const assigned =
          wantedBarber !== null
            ? (await isSlotAvailable(tx, wantedBarber, date, startMin, service.duration_min))
              ? wantedBarber
              : null
            : await firstAvailableBarber(tx, date, startMin, service.duration_min);
        if (assigned === null) return null;

        let code = bookingCode();
        while (await one(tx, 'SELECT id FROM appointments WHERE code = ?', [code])) {
          code = bookingCode();
        }
        const info = await run(
          tx,
          `INSERT INTO appointments
             (code, cancel_token_hash, customer_name, customer_phone, barber_id, service_id,
              date, start_min, end_min, price_mad)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            code,
            sha256(cancelToken),
            name,
            phone,
            assigned,
            service.id,
            date,
            startMin,
            startMin + service.duration_min,
            service.price_mad,
          ],
        );
        const row = (await one(tx, `${APPT_SELECT} WHERE a.id = ?`, [
          info.lastInsertRowid,
        ])) as Record<string, unknown>;
        return { row, code };
      });

      if (outcome === null) {
        res.status(409).json({ error: 'هذا الوقت لم يعد متاحًا، اختر وقتًا آخر.' });
        return;
      }
      res.status(201).json({
        appointment: publicAppointment(outcome.row),
        cancelToken,
        cancelPath: `/cancel?code=${outcome.code}&token=${cancelToken}`,
      });
    }),
  );

  app.post(
    '/api/public/lookup',
    rateLimiter(20, 10 * 60 * 1000),
    wrap(async (req, res) => {
      const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
      const phone = normalizePhone(req.body?.phone);
      if (!code || !phone) return bad(res, 'أدخل رمز الحجز ورقم الهاتف.');
      const row = (await one(db, `${APPT_SELECT} WHERE a.code = ? AND a.customer_phone = ?`, [
        code,
        phone,
      ])) as Record<string, unknown> | undefined;
      if (!row) {
        res.status(404).json({ error: 'لم نجد حجزًا بهذا الرمز ورقم الهاتف.' });
        return;
      }
      res.json({ appointment: publicAppointment(row) });
    }),
  );

  app.post(
    '/api/public/cancel',
    rateLimiter(20, 10 * 60 * 1000),
    wrap(async (req, res) => {
      const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
      const token = typeof req.body?.token === 'string' ? req.body.token : '';
      if (!code || !token) return bad(res, 'رابط الإلغاء غير كامل.');
      const row = (await one(db, `${APPT_SELECT} WHERE a.code = ?`, [code])) as
        | Record<string, unknown>
        | undefined;
      if (!row || !safeEqual(sha256(token), row.cancel_token_hash as string)) {
        res.status(404).json({ error: 'لم نجد هذا الحجز أو أن رابط الإلغاء غير صالح.' });
        return;
      }
      if (row.status === 'cancelled') {
        res.json({ appointment: publicAppointment(row), alreadyCancelled: true });
        return;
      }
      if (row.status !== 'confirmed') return bad(res, 'لا يمكن إلغاء هذا الحجز.');
      const now = nowInCasablanca();
      if (
        (row.date as string) < now.date ||
        ((row.date as string) === now.date && (row.start_min as number) <= now.minutes)
      ) {
        return bad(res, 'فات وقت هذا الموعد، لا يمكن إلغاؤه.');
      }
      await run(db, "UPDATE appointments SET status = 'cancelled' WHERE id = ?", [row.id as number]);
      const updated = (await one(db, `${APPT_SELECT} WHERE a.id = ?`, [row.id as number])) as Record<
        string,
        unknown
      >;
      res.json({ appointment: publicAppointment(updated) });
    }),
  );

  // ===== لوحة صاحب المحل =====

  app.post('/api/admin/login', rateLimiter(5, 15 * 60 * 1000), (req, res) => {
    if (!opts.adminPassword) {
      res.status(503).json({ error: 'لم تُضبط كلمة مرور الأدمن (ADMIN_PASSWORD) على الخادم.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!safeEqual(password, opts.adminPassword)) {
      res.status(401).json({ error: 'كلمة المرور غير صحيحة.' });
      return;
    }
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader(
      'Set-Cookie',
      `admin_session=${encodeURIComponent(signSession())}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}${secure ? '; Secure' : ''}`,
    );
    res.json({ ok: true });
  });

  app.post('/api/admin/logout', (_req, res) => {
    res.setHeader('Set-Cookie', 'admin_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
    res.json({ ok: true });
  });

  app.get('/api/admin/me', (req, res) => res.json({ admin: isAdmin(req) }));

  app.use('/api/admin', requireAdmin);

  app.get(
    '/api/admin/stats',
    wrap(async (req, res) => {
      const date = isValidDateStr(req.query.date) ? req.query.date : nowInCasablanca().date;
      const rows = await all<{ status: string; c: number; total: number }>(
        db,
        'SELECT status, COUNT(*) AS c, COALESCE(SUM(price_mad),0) AS total FROM appointments WHERE date = ? GROUP BY status',
        [date],
      );
      const by = Object.fromEntries(rows.map((r) => [r.status, r]));
      res.json({
        date,
        todayCount: (by.confirmed?.c ?? 0) + (by.completed?.c ?? 0),
        expectedMad: by.confirmed?.total ?? 0,
        earnedMad: by.completed?.total ?? 0,
        cancelledCount: by.cancelled?.c ?? 0,
        noShowCount: by.no_show?.c ?? 0,
      });
    }),
  );

  app.get(
    '/api/admin/appointments',
    wrap(async (req, res) => {
      const { date, status } = req.query;
      const where: string[] = [];
      const params: Array<string | number> = [];
      if (isValidDateStr(date)) {
        where.push('a.date = ?');
        params.push(date);
      }
      if (typeof status === 'string' && (STATUSES as readonly string[]).includes(status)) {
        where.push('a.status = ?');
        params.push(status);
      }
      const rows = await all<Record<string, unknown>>(
        db,
        `${APPT_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY a.date DESC, a.start_min ASC LIMIT 500`,
        params,
      );
      res.json({ appointments: rows.map(publicAppointment) });
    }),
  );

  app.patch(
    '/api/admin/appointments/:id',
    wrap(async (req, res) => {
      const status = req.body?.status;
      if (!(STATUSES as readonly string[]).includes(status)) return bad(res, 'حالة غير صالحة.');
      const info = await run(db, 'UPDATE appointments SET status = ? WHERE id = ?', [
        status,
        Number(req.params.id),
      ]);
      if (info.changes === 0) {
        res.status(404).json({ error: 'الموعد غير موجود.' });
        return;
      }
      const row = (await one(db, `${APPT_SELECT} WHERE a.id = ?`, [Number(req.params.id)])) as Record<
        string,
        unknown
      >;
      res.json({ appointment: publicAppointment(row) });
    }),
  );

  // الخدمات
  app.get(
    '/api/admin/services',
    wrap(async (_req, res) => {
      const rows = await all(db, 'SELECT * FROM services ORDER BY sort, id');
      res.json({
        services: rows.map((s) => ({
          id: s.id, name: s.name, priceMad: s.price_mad, durationMin: s.duration_min,
          active: Boolean(s.active), sort: s.sort,
        })),
      });
    }),
  );

  const parseService = (body: Record<string, unknown>) => {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const priceMad = Number(body.priceMad);
    const durationMin = Number(body.durationMin);
    if (!Number.isInteger(durationMin) || durationMin < 30 || durationMin > 40) {
      return { error: 'مدة الخدمة يجب أن تكون بين 30 و40 دقيقة.' };
    }
    if (name.length < 2 || name.length > 80) return { error: 'اسم الخدمة غير صالح.' };
    if (!Number.isInteger(priceMad) || priceMad < 0 || priceMad > 100000) {
      return { error: 'ثمن الخدمة غير صالح.' };
    }
    return { service: { name, priceMad, durationMin, active: body.active === false ? 0 : 1 } };
  };

  app.post(
    '/api/admin/services',
    wrap(async (req, res) => {
      const parsed = parseService(req.body ?? {});
      if (!parsed.service) return bad(res, parsed.error ?? 'بيانات الخدمة غير صالحة.');
      const s = parsed.service;
      const info = await run(
        db,
        'INSERT INTO services (name, price_mad, duration_min, active, sort) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort),-1)+1 FROM services))',
        [s.name, s.priceMad, s.durationMin, s.active],
      );
      res.status(201).json({ id: info.lastInsertRowid });
    }),
  );

  app.put(
    '/api/admin/services/:id',
    wrap(async (req, res) => {
      const parsed = parseService(req.body ?? {});
      if (!parsed.service) return bad(res, parsed.error ?? 'بيانات الخدمة غير صالحة.');
      const s = parsed.service;
      const info = await run(
        db,
        'UPDATE services SET name = ?, price_mad = ?, duration_min = ?, active = ? WHERE id = ?',
        [s.name, s.priceMad, s.durationMin, s.active, Number(req.params.id)],
      );
      if (info.changes === 0) return res.status(404).json({ error: 'الخدمة غير موجودة.' });
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/admin/services/:id',
    wrap(async (req, res) => {
      const id = Number(req.params.id);
      const used = await one<{ c: number }>(db, 'SELECT COUNT(*) AS c FROM appointments WHERE service_id = ?', [id]);
      if ((used?.c ?? 0) > 0) {
        await run(db, 'UPDATE services SET active = 0 WHERE id = ?', [id]);
        res.json({ ok: true, deactivated: true });
        return;
      }
      await run(db, 'DELETE FROM services WHERE id = ?', [id]);
      res.json({ ok: true });
    }),
  );

  // الحلاقون وساعات العمل
  app.get(
    '/api/admin/barbers',
    wrap(async (_req, res) => {
      const barbers = await all(db, 'SELECT * FROM barbers ORDER BY sort, id');
      const hours = await all(db, 'SELECT * FROM working_hours ORDER BY barber_id, day_of_week');
      res.json({
        barbers: barbers.map((b) => ({
          id: b.id,
          name: b.name,
          active: Boolean(b.active),
          hours: hours
            .filter((h) => h.barber_id === b.id)
            .map((h) => ({
              dayOfWeek: h.day_of_week,
              isOpen: Boolean(h.is_open),
              start: minToTime(h.start_min as number),
              end: minToTime(h.end_min as number),
              breakStart: h.break_start_min == null ? '' : minToTime(h.break_start_min as number),
              breakEnd: h.break_end_min == null ? '' : minToTime(h.break_end_min as number),
            })),
        })),
      });
    }),
  );

  app.post(
    '/api/admin/barbers',
    wrap(async (req, res) => {
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      if (name.length < 2 || name.length > 80) return bad(res, 'أدخل اسم الحلاق.');
      const id = await writeTransaction(db, async (tx) => {
        const info = await run(
          tx,
          'INSERT INTO barbers (name, sort) VALUES (?, (SELECT COALESCE(MAX(sort),-1)+1 FROM barbers))',
          [name],
        );
        const barberId = info.lastInsertRowid;
        for (let day = 0; day <= 6; day++) {
          await run(
            tx,
            `INSERT INTO working_hours (barber_id, day_of_week, is_open, start_min, end_min, break_start_min, break_end_min)
             VALUES (?, ?, ?, 600, 1200, 840, 900)`,
            [barberId, day, day === 0 ? 0 : 1],
          );
        }
        return barberId;
      });
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/admin/barbers/:id',
    wrap(async (req, res) => {
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      if (name.length < 2 || name.length > 80) return bad(res, 'أدخل اسم الحلاق.');
      const info = await run(db, 'UPDATE barbers SET name = ?, active = ? WHERE id = ?', [
        name,
        req.body?.active === false ? 0 : 1,
        Number(req.params.id),
      ]);
      if (info.changes === 0) return res.status(404).json({ error: 'الحلاق غير موجود.' });
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/admin/barbers/:id',
    wrap(async (req, res) => {
      const id = Number(req.params.id);
      const used = await one<{ c: number }>(db, 'SELECT COUNT(*) AS c FROM appointments WHERE barber_id = ?', [id]);
      if ((used?.c ?? 0) > 0) {
        await run(db, 'UPDATE barbers SET active = 0 WHERE id = ?', [id]);
        res.json({ ok: true, deactivated: true });
        return;
      }
      await run(db, 'DELETE FROM barbers WHERE id = ?', [id]);
      res.json({ ok: true });
    }),
  );

  app.put(
    '/api/admin/barbers/:id/hours',
    wrap(async (req, res) => {
      const id = Number(req.params.id);
      const days = req.body?.hours;
      if (!Array.isArray(days) || days.length !== 7) return bad(res, 'أرسل ساعات الأيام السبعة.');
      const parsed: Array<[number, number, number, number, number | null, number | null]> = [];
      for (const d of days) {
        const dayOfWeek = Number(d.dayOfWeek);
        const start = timeToMin(d.start);
        const end = timeToMin(d.end);
        const breakStart = d.breakStart ? timeToMin(d.breakStart) : null;
        const breakEnd = d.breakEnd ? timeToMin(d.breakEnd) : null;
        if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6)
          return bad(res, 'يوم غير صالح.');
        if (start === null || end === null || end <= start)
          return bad(res, 'ساعات عمل غير صالحة: وقت الانتهاء يجب أن يكون بعد البدء.');
        if ((breakStart === null) !== (breakEnd === null) || (breakStart !== null && breakEnd !== null && breakEnd <= breakStart))
          return bad(res, 'وقت الاستراحة غير صالح.');
        parsed.push([dayOfWeek, d.isOpen ? 1 : 0, start, end, breakStart, breakEnd]);
      }
      if (!(await one(db, 'SELECT id FROM barbers WHERE id = ?', [id])))
        return res.status(404).json({ error: 'الحلاق غير موجود.' });
      await writeTransaction(db, async (tx) => {
        for (const p of parsed) {
          await run(
            tx,
            `INSERT INTO working_hours (barber_id, day_of_week, is_open, start_min, end_min, break_start_min, break_end_min)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (barber_id, day_of_week) DO UPDATE SET
               is_open = excluded.is_open, start_min = excluded.start_min, end_min = excluded.end_min,
               break_start_min = excluded.break_start_min, break_end_min = excluded.break_end_min`,
            [id, ...p],
          );
        }
      });
      res.json({ ok: true });
    }),
  );

  // الإغلاقات
  app.get(
    '/api/admin/blocks',
    wrap(async (_req, res) => {
      const rows = await all(
        db,
        `SELECT t.*, b.name AS barber_name FROM time_blocks t
         LEFT JOIN barbers b ON b.id = t.barber_id
         WHERE t.date >= ? ORDER BY t.date, t.start_min`,
        [nowInCasablanca().date],
      );
      res.json({
        blocks: rows.map((r) => ({
          id: r.id,
          barberId: r.barber_id,
          barberName: r.barber_name,
          date: r.date,
          start: minToTime(r.start_min as number),
          end: minToTime(r.end_min as number),
          reason: r.reason,
        })),
      });
    }),
  );

  app.post(
    '/api/admin/blocks',
    wrap(async (req, res) => {
      const { barberId, date, start, end, reason } = req.body ?? {};
      if (!isValidDateStr(date)) return bad(res, 'تاريخ غير صالح.');
      const startMin = timeToMin(start);
      const endMin = timeToMin(end);
      if (startMin === null || endMin === null || endMin <= startMin)
        return bad(res, 'وقت إغلاق غير صالح.');
      const bId = barberId === null || barberId === undefined || barberId === '' ? null : Number(barberId);
      if (bId !== null && !(await one(db, 'SELECT id FROM barbers WHERE id = ?', [bId])))
        return bad(res, 'حلاق غير موجود.');
      const info = await run(
        db,
        'INSERT INTO time_blocks (barber_id, date, start_min, end_min, reason) VALUES (?, ?, ?, ?, ?)',
        [bId, date, startMin, endMin, typeof reason === 'string' ? reason.slice(0, 120) : ''],
      );
      res.status(201).json({ id: info.lastInsertRowid });
    }),
  );

  app.delete(
    '/api/admin/blocks/:id',
    wrap(async (req, res) => {
      await run(db, 'DELETE FROM time_blocks WHERE id = ?', [Number(req.params.id)]);
      res.json({ ok: true });
    }),
  );

  // إعدادات المحل
  app.get(
    '/api/admin/settings',
    wrap(async (_req, res) => {
      const s = (await one(db, 'SELECT * FROM settings WHERE id = 1')) as Record<string, unknown>;
      res.json({
        shopName: s.shop_name, phone: s.phone, whatsapp: s.whatsapp,
        address: s.address, city: s.city,
      });
    }),
  );

  app.put(
    '/api/admin/settings',
    wrap(async (req, res) => {
      const shopName = typeof req.body?.shopName === 'string' ? req.body.shopName.trim() : '';
      if (shopName.length < 2 || shopName.length > 80) return bad(res, 'أدخل اسم المحل.');
      const clean = (v: unknown, max = 120) =>
        typeof v === 'string' ? v.trim().slice(0, max) : '';
      const phone = clean(req.body?.phone, 20);
      const whatsapp = clean(req.body?.whatsapp, 20);
      if (phone && !normalizePhone(phone)) return bad(res, 'رقم هاتف المحل غير صالح.');
      if (whatsapp && !normalizePhone(whatsapp)) return bad(res, 'رقم واتساب المحل غير صالح.');
      await run(
        db,
        'UPDATE settings SET shop_name = ?, phone = ?, whatsapp = ?, address = ?, city = ? WHERE id = 1',
        [shopName, phone, whatsapp, clean(req.body?.address), clean(req.body?.city, 60)],
      );
      res.json({ ok: true });
    }),
  );

  // QR للطباعة
  app.get(
    '/api/admin/qr',
    wrap(async (req, res) => {
      const origin = `${req.protocol}://${req.get('host')}`;
      const url = (opts.publicUrl || origin).replace(/\/$/, '');
      const dataUrl = await QRCode.toDataURL(url, { width: 720, margin: 2 });
      res.json({ url, dataUrl });
    }),
  );

  // ===== الواجهة المبنية (محليًا/Docker؛ على Vercel تخدمها المنصة كملفات ثابتة) =====
  const here = path.dirname(fileURLToPath(import.meta.url));
  const distDir = path.resolve(here, '../dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { maxAge: '1h', index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use('/api', (_req, res) => res.status(404).json({ error: 'غير موجود.' }));

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: 'حدث خطأ في الخادم، حاول مرة أخرى.' });
  });

  return app;
}
