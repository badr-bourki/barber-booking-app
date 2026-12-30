import { openDb, productionEnvProblems, resolveDbConfig } from './db.js';
import { createApp } from './app.js';

// مدخل التشغيل الدائم (محليًا / Docker / Railway / VPS).
// على Vercel يُستعمل api/index.ts بدلًا من هذا الملف (لا listen هناك).
const port = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

const problems = productionEnvProblems();
if (problems.length > 0) {
  // في الإنتاج لا إقلاع بأسرار مفقودة أو ضعيفة، ولا بملف محلي على Vercel:
  // لوحة /admin تحمي مواعيد الزبناء وأرقام هواتفهم، والمواعيد يجب ألا تضيع.
  console.error('خطأ: إعدادات الإنتاج ناقصة، لن يقلع الخادم:');
  for (const p of problems) console.error(`  - ${p}`);
  console.error('اضبطها في لوحة الاستضافة (Variables / Environment) ثم أعد التشغيل.');
  process.exit(1);
}

if (!isProduction) {
  if (!process.env.ADMIN_PASSWORD) {
    console.warn('تحذير: ADMIN_PASSWORD غير مضبوط — لوحة /admin لن تقبل الدخول حتى تضبطه.');
  }
  if (!process.env.SESSION_SECRET) {
    console.warn('تحذير: SESSION_SECRET غير مضبوط — اضبطه في الإنتاج حتى لا تنتهي جلسات الأدمن عند إعادة التشغيل.');
  }
}

const config = resolveDbConfig();
const db = await openDb(config);
const app = createApp(db, {
  adminPassword: process.env.ADMIN_PASSWORD || undefined,
  sessionSecret: process.env.SESSION_SECRET || undefined,
  publicUrl: process.env.PUBLIC_URL,
});

app.listen(port, '0.0.0.0', () => {
  const where = config.remote ? 'قاعدة Turso سحابية' : `ملف محلي ${config.url}`;
  console.log(`Barber booking app يعمل على http://localhost:${port} (قاعدة البيانات: ${where})`);
});
