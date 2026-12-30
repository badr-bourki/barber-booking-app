import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { createApp } from '../server/app.js';
import { openDb, productionEnvProblems, resolveDbConfig } from '../server/db.js';

/**
 * مدخل Vercel: دالة serverless واحدة تخدم /api/* و/healthz (انظر vercel.json).
 * لا listen هنا؛ Vercel يستدعي المعالج لكل طلب. التهيئة (فتح Turso وإنشاء
 * المخطط والبذرة) تحدث مرة واحدة لكل نسخة دافئة وتُعاد محاولتها عند فشل عابر.
 */
export const config = { maxDuration: 30 };

let appPromise: Promise<Express> | null = null;

function getApp(): Promise<Express> {
  if (!appPromise) {
    appPromise = (async () => {
      const problems = productionEnvProblems();
      if (problems.length > 0) {
        // لا نعمل بصمت بملف محلي مؤقت على Vercel: المواعيد ستضيع.
        throw new Error(`إعدادات الإنتاج ناقصة:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
      }
      const db = await openDb(resolveDbConfig());
      return createApp(db, {
        adminPassword: process.env.ADMIN_PASSWORD || undefined,
        sessionSecret: process.env.SESSION_SECRET || undefined,
        publicUrl: process.env.PUBLIC_URL,
      });
    })().catch((err) => {
      appPromise = null; // اسمح بإعادة المحاولة في الطلب التالي
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const app = await getApp();
    app(req as never, res as never);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'إعدادات الخادم ناقصة أو قاعدة البيانات غير متاحة. راجع متغيرات البيئة على Vercel.',
        }),
      );
    }
  }
}
