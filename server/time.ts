// كل التواريخ والأوقات في التطبيق بتوقيت Africa/Casablanca.
// التاريخ يُخزَّن كنص YYYY-MM-DD، والوقت كدقائق من منتصف الليل،
// فلا تتأثر الحسابات بتوقيت خادم الاستضافة.

export const TIME_ZONE = 'Africa/Casablanca';
export const LEAD_TIME_MIN = 30; // مهلة دنيا قبل الموعد
export const MAX_ADVANCE_DAYS = 30; // أقصى حجز مسبق
export const SLOT_STEP_MIN = 15; // خطوة عرض الأوقات

export function nowInCasablanca(): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

export function isValidDateStr(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** 0=الأحد ... 6=السبت */
export function dayOfWeek(dateStr: string): number {
  return new Date(`${dateStr}T12:00:00Z`).getUTCDay();
}

export function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function minToTime(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function timeToMin(t: unknown): number | null {
  if (typeof t !== 'string') return null;
  const match = /^([01]\d|2[0-4]):([0-5]\d)$/.exec(t.trim());
  if (!match) return null;
  const min = Number(match[1]) * 60 + Number(match[2]);
  return min <= 24 * 60 ? min : null;
}

/** هل التاريخ ضمن نافذة الحجز المسموحة (اليوم .. +30 يومًا)؟ */
export function dateInBookingWindow(dateStr: string): boolean {
  const { date: today } = nowInCasablanca();
  return dateStr >= today && dateStr <= addDays(today, MAX_ADVANCE_DAYS);
}
