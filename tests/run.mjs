// اختبار آلي شامل: يشغّل الخادم المبني على قاعدة بيانات مؤقتة ويتحقق من
// التوفر، نجاح الحجز، رفض التداخل لنفس الحلاق، قبول نفس الوقت لحلاق آخر،
// «أي حلاق متاح»، والإلغاء بالtoken.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'barber-test-'));
const dbPath = path.join(tmpDir, 'test.db');

let serverLog = '';
function startServer(extraEnv = {}) {
  const child = spawn('node', ['dist-server/index.js'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      DATABASE_URL: `file:${dbPath}`,
      TURSO_DATABASE_URL: '',
      TURSO_AUTH_TOKEN: '',
      POSTGRES_URL: '',
      VERCEL: '',
      VERCEL_ENV: '',
      ADMIN_PASSWORD: 'test-admin-password',
      SESSION_SECRET: 'test-secret',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => (serverLog += d));
  child.stderr.on('data', (d) => (serverLog += d));
  return child;
}
let server = startServer();
async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${BASE}/api/public/shop`);
      if (r.ok) return;
    } catch { /* لم يقلع بعد */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start\n${serverLog}`);
}

async function req(method, url, body, headers = {}) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

function nextOpenDate() {
  // أول يوم بعد غد ليس أحدًا (الأحد عطلة في البيانات الأولية)
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const today = fmt.format(new Date());
  for (let i = 2; i < 10; i++) {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    if (d.getUTCDay() !== 0) return d.toISOString().slice(0, 10);
  }
  throw new Error('no open date found');
}

let passed = 0;
const ok = (name) => { passed++; console.log(`  ✓ ${name}`); };

try {
  await waitForServer();

  const date = nextOpenDate();

  // فحص الصحة: ok دون أي بيانات حساسة
  const health = await req('GET', '/healthz');
  assert.equal(health.status, 200);
  assert.deepEqual(health.data, { status: 'ok' });
  ok('فحص الصحة /healthz يعيد ok فقط');

  const shop = await req('GET', '/api/public/shop');
  assert.equal(shop.status, 200);
  assert.ok(shop.data.services.length >= 3, 'seed services');
  assert.ok(
    shop.data.services.every((s) => s.durationMin >= 30 && s.durationMin <= 40),
    'all seed durations between 30 and 40 minutes',
  );
  assert.equal(shop.data.services[0].priceMad, 20, 'haircut price 20 MAD');
  assert.equal(shop.data.barbers.length, 2, 'seed barbers');
  const service = shop.data.services[0]; // قص شعر 30 دقيقة
  const [barber1, barber2] = shop.data.barbers;
  ok('بيانات المحل والخدمات والحلاقين الأولية');

  // التوفر: 10:00 متاح، ووقت الاستراحة 14:00 غير متاح
  const avail = await req('GET', `/api/public/availability?date=${date}&serviceId=${service.id}&barberId=${barber1.id}`);
  assert.equal(avail.status, 200);
  assert.ok(avail.data.slots.includes('10:00'), '10:00 available');
  assert.ok(!avail.data.slots.includes('14:00'), 'break 14:00 blocked');
  assert.ok(!avail.data.slots.includes('19:45'), '19:45 too late for 30min');
  ok('التوفر يحترم ساعات العمل والاستراحة ومدة الخدمة');

  // حجز ناجح
  const book1 = await req('POST', '/api/public/appointments', {
    customerName: 'زبون اختبار', customerPhone: '0612345678',
    serviceId: service.id, barberId: barber1.id, date, start: '10:00',
  });
  assert.equal(book1.status, 201, JSON.stringify(book1.data));
  assert.match(book1.data.appointment.code, /^[A-Z2-9]{6}$/);
  assert.ok(book1.data.cancelToken, 'cancel token returned once');
  assert.equal(book1.data.appointment.end, '10:30');
  ok('حجز ناجح مع رمز حجز وtoken إلغاء');

  // حجز متداخل لنفس الحلاق يُرفض (10:15 يتداخل مع 10:00–10:30)
  const overlap = await req('POST', '/api/public/appointments', {
    customerName: 'زبون آخر', customerPhone: '0612345679',
    serviceId: service.id, barberId: barber1.id, date, start: '10:15',
  });
  assert.equal(overlap.status, 409, JSON.stringify(overlap.data));
  ok('رفض حجز متداخل لنفس الحلاق (409)');

  // نفس الوقت لحلاق آخر مقبول
  const book2 = await req('POST', '/api/public/appointments', {
    customerName: 'زبون ثانٍ', customerPhone: '0612345680',
    serviceId: service.id, barberId: barber2.id, date, start: '10:00',
  });
  assert.equal(book2.status, 201, JSON.stringify(book2.data));
  ok('قبول نفس الوقت لحلاق آخر');

  // «أي حلاق متاح» في وقت محجوز عند الاثنين يُرفض، وفي وقت حر يُسند حلاقًا
  const anyBusy = await req('POST', '/api/public/appointments', {
    customerName: 'زبون ثالث', customerPhone: '0612345681',
    serviceId: service.id, barberId: 'any', date, start: '10:00',
  });
  assert.equal(anyBusy.status, 409);
  const anyFree = await req('POST', '/api/public/appointments', {
    customerName: 'زبون ثالث', customerPhone: '0612345681',
    serviceId: service.id, barberId: 'any', date, start: '11:00',
  });
  assert.equal(anyFree.status, 201, JSON.stringify(anyFree.data));
  assert.ok(anyFree.data.appointment.barberId, 'barber assigned');
  ok('«أي حلاق متاح»: رفض عند امتلاء الاثنين وإسناد تلقائي عند التوفر');

  // هاتف غير صالح يُرفض
  const badPhone = await req('POST', '/api/public/appointments', {
    customerName: 'زبون', customerPhone: '123',
    serviceId: service.id, barberId: barber1.id, date, start: '12:00',
  });
  assert.equal(badPhone.status, 400);
  ok('رفض رقم هاتف غير صالح');

  // البحث بالرمز + الهاتف، دون تسريب token
  const lookup = await req('POST', '/api/public/lookup', {
    code: book1.data.appointment.code, phone: '0612345678',
  });
  assert.equal(lookup.status, 200);
  assert.equal(lookup.data.appointment.status, 'confirmed');
  assert.ok(!JSON.stringify(lookup.data).includes('cancel_token'), 'no token leak');
  ok('البحث عن حجز بالرمز والهاتف دون تسريب token');

  // إلغاء بtoken خاطئ يُرفض، وبالصحيح ينجح ويحرّر الوقت
  const badCancel = await req('POST', '/api/public/cancel', {
    code: book1.data.appointment.code, token: 'wrong-token',
  });
  assert.equal(badCancel.status, 404);
  const cancel = await req('POST', '/api/public/cancel', {
    code: book1.data.appointment.code, token: book1.data.cancelToken,
  });
  assert.equal(cancel.status, 200);
  assert.equal(cancel.data.appointment.status, 'cancelled');
  const availAfter = await req('GET', `/api/public/availability?date=${date}&serviceId=${service.id}&barberId=${barber1.id}`);
  assert.ok(availAfter.data.slots.includes('10:00'), 'slot freed after cancel');
  ok('الإلغاء بالtoken (ورفض token الخاطئ) وتحرير الوقت');

  // لوحة الأدمن: دخول خاطئ، ثم صحيح، وقائمة مواعيد وإحصائيات وQR
  const noAuth = await req('GET', '/api/admin/appointments');
  assert.equal(noAuth.status, 401);
  const badLogin = await req('POST', '/api/admin/login', { password: 'nope' });
  assert.equal(badLogin.status, 401);
  const login = await req('POST', '/api/admin/login', { password: 'test-admin-password' });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.ok(login.headers.get('set-cookie').includes('HttpOnly'), 'httpOnly cookie');
  const list = await req('GET', `/api/admin/appointments?date=${date}`, undefined, { Cookie: cookie });
  assert.equal(list.status, 200);
  assert.ok(list.data.appointments.length >= 3);
  assert.ok(!JSON.stringify(list.data).includes('cancel_token'), 'no token leak in admin list');
  const stats = await req('GET', '/api/admin/stats', undefined, { Cookie: cookie });
  assert.equal(stats.status, 200);
  const qr = await req('GET', '/api/admin/qr', undefined, { Cookie: cookie });
  assert.equal(qr.status, 200);
  assert.ok(qr.data.dataUrl.startsWith('data:image/png'));
  ok('دخول الأدمن (cookie httpOnly) والمواعيد والإحصائيات وQR');

  // الأسعار قابلة للتعديل، والمدة مقيدة بين 30 و40 دقيقة
  const badDurationCreate = await req('POST', '/api/admin/services',
    { name: 'خدمة قصيرة', priceMad: 10, durationMin: 20 }, { Cookie: cookie });
  assert.equal(badDurationCreate.status, 400, JSON.stringify(badDurationCreate.data));
  assert.match(badDurationCreate.data.error, /30 و40/);
  const badDurationUpdate = await req('PUT', `/api/admin/services/${service.id}`,
    { name: service.name, priceMad: 20, durationMin: 45, active: true }, { Cookie: cookie });
  assert.equal(badDurationUpdate.status, 400, JSON.stringify(badDurationUpdate.data));
  assert.match(badDurationUpdate.data.error, /30 و40/);
  const priceUpdate = await req('PUT', `/api/admin/services/${service.id}`,
    { name: service.name, priceMad: 25, durationMin: service.durationMin, active: true }, { Cookie: cookie });
  assert.equal(priceUpdate.status, 200, JSON.stringify(priceUpdate.data));
  const servicesAfter = await req('GET', '/api/admin/services', undefined, { Cookie: cookie });
  assert.equal(servicesAfter.status, 200);
  assert.equal(
    servicesAfter.data.services.find((s) => s.id === service.id).priceMad, 25,
    'admin price edit persisted',
  );
  // أعد الثمن الأصلي حتى تبقى قاعدة الاختبار مطابقة للبيانات الأولية
  const priceRestore = await req('PUT', `/api/admin/services/${service.id}`,
    { name: service.name, priceMad: 20, durationMin: service.durationMin, active: true }, { Cookie: cookie });
  assert.equal(priceRestore.status, 200);
  ok('تعديل ثمن خدمة من الأدمن ورفض مدة خارج 30–40 دقيقة');

  // تزامن حقيقي: حجزا نفس الحلاق والوقت في اللحظة نفسها — واحد ينجح والآخر 409
  const concurrent = await Promise.all([
    req('POST', '/api/public/appointments', {
      customerName: 'زبون متزامن أول', customerPhone: '0612345682',
      serviceId: service.id, barberId: barber1.id, date, start: '13:00',
    }),
    req('POST', '/api/public/appointments', {
      customerName: 'زبون متزامن ثانٍ', customerPhone: '0612345683',
      serviceId: service.id, barberId: barber1.id, date, start: '13:00',
    }),
  ]);
  assert.deepEqual(
    concurrent.map((r) => r.status).sort((a, b) => a - b), [201, 409],
    `concurrent booking statuses: ${concurrent.map((r) => r.status)}`,
  );
  ok('حجزا متزامنان لنفس الحلاق والوقت: واحد ينجح والآخر يُرفض 409');

  // إعادة التشغيل على نفس القاعدة لا تكرر البذرة (حلاقان و5 خدمات فقط)
  server.kill('SIGTERM');
  await new Promise((r) => server.once('exit', r));
  server = startServer();
  await waitForServer();
  const shopAfterRestart = await req('GET', '/api/public/shop');
  assert.equal(shopAfterRestart.data.barbers.length, 2, 'no duplicate seed barbers');
  assert.equal(shopAfterRestart.data.services.length, 5, 'no duplicate seed services');
  ok('إعادة التشغيل لا تكرر البيانات الأولية');

  // على Vercel دون Supabase يرفض الإقلاع بدل العمل بملف مؤقت يضيّع المواعيد
  const refused = spawn('node', ['dist-server/index.js'], {
    env: {
      ...process.env,
      PORT: '3198',
      NODE_ENV: 'production',
      VERCEL: '1',
      VERCEL_ENV: 'production',
      ADMIN_PASSWORD: 'a-strong-admin-password',
      SESSION_SECRET: 'a-very-long-random-session-secret-value',
      TURSO_DATABASE_URL: '',
      TURSO_AUTH_TOKEN: '',
      POSTGRES_URL: '',
      DATABASE_URL: '',
      DATABASE_PATH: path.join(tmpDir, 'should-not-be-used.db'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let refusedLog = '';
  refused.stdout.on('data', (d) => (refusedLog += d));
  refused.stderr.on('data', (d) => (refusedLog += d));
  const refusedExit = await new Promise((r) => refused.once('exit', r));
  assert.equal(refusedExit, 1, `expected refusal exit 1, log: ${refusedLog}`);
  assert.match(refusedLog, /DATABASE_URL/);
  assert.ok(!fs.existsSync(path.join(tmpDir, 'should-not-be-used.db')), 'no silent local file on Vercel');
  ok('رفض الإقلاع على Vercel دون Supabase (لا ملف مؤقت صامت)');

  console.log(`\nAll ${passed} test groups passed.`);
} finally {
  server.kill('SIGTERM');
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
