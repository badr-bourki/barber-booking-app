# syntax=docker/dockerfile:1
# تطبيق صالون الرجال — صورة إنتاج واحدة: Express يخدم API + واجهة React،
# وقاعدة libSQL بملف محلي على قرص دائم في /data (على Vercel تُستعمل Turso بدلًا من ذلك).
# Node 24 alpine: حزمة @libsql/client تأتي بثنائيات musl جاهزة، دون تجميع.

# ---------- مرحلة البناء ----------
FROM node:24-alpine AS build
WORKDIR /app

# التبعيات أولًا للاستفادة من cache الطبقات
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.server.json vite.config.ts tailwind.config.js postcss.config.js index.html ./
COPY public ./public
COPY src ./src
COPY server ./server
RUN npm run build

# تبعيات الإنتاج فقط للمرحلة النهائية
RUN npm prune --omit=dev

# ---------- مرحلة التشغيل ----------
FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/data/barber.db
WORKDIR /app

# مجلد قاعدة البيانات: على الاستضافة يُركَّب فوقه Volume / Persistent Disk على /data.
# إنشاؤه هنا بملكية node يجعل الـ volume الجديد قابلًا للكتابة من أول إقلاع.
RUN mkdir -p /data && chown node:node /data

COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/dist-server ./dist-server
COPY --chown=node:node package.json ./
COPY --chown=node:node scripts ./scripts

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-3000}/healthz" || exit 1

CMD ["node", "dist-server/index.js"]
