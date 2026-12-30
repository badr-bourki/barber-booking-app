import { all, one, type Executor } from './db.js';
import {
  SLOT_STEP_MIN,
  LEAD_TIME_MIN,
  dayOfWeek,
  nowInCasablanca,
} from './time.js';

export interface WorkingHoursRow {
  is_open: number;
  start_min: number;
  end_min: number;
  break_start_min: number | null;
  break_end_min: number | null;
}

interface Interval {
  start_min: number;
  end_min: number;
}

const overlaps = (aStart: number, aEnd: number, b: Interval) =>
  aStart < b.end_min && b.start_min < aEnd;

/**
 * الأوقات المتاحة (بداية كل موعد بالدقائق) لحلاق واحد في يوم واحد
 * لخدمة مدتها durationMin، مع احترام ساعات العمل والاستراحة
 * والحجوزات القائمة والإغلاقات والمهلة الدنيا.
 * يقبل العميل أو معاملة جارية (فحص الحجز داخل معاملة الكتابة نفسها).
 */
export async function availableSlotsForBarber(
  db: Executor,
  barberId: number,
  date: string,
  durationMin: number,
): Promise<number[]> {
  const hours = await one<WorkingHoursRow>(
    db,
    'SELECT is_open, start_min, end_min, break_start_min, break_end_min FROM working_hours WHERE barber_id = ? AND day_of_week = ?',
    [barberId, dayOfWeek(date)],
  );
  if (!hours || !hours.is_open) return [];

  const busy: Interval[] = [
    ...(await all<Interval>(
      db,
      `SELECT start_min, end_min FROM appointments
       WHERE barber_id = ? AND date = ? AND status IN ('confirmed','completed')`,
      [barberId, date],
    )),
    ...(await all<Interval>(
      db,
      `SELECT start_min, end_min FROM time_blocks
       WHERE date = ? AND (barber_id = ? OR barber_id IS NULL)`,
      [date, barberId],
    )),
  ];
  if (hours.break_start_min != null && hours.break_end_min != null) {
    busy.push({ start_min: hours.break_start_min, end_min: hours.break_end_min });
  }

  const now = nowInCasablanca();
  const earliest = date === now.date ? now.minutes + LEAD_TIME_MIN : 0;

  const slots: number[] = [];
  for (
    let start = hours.start_min;
    start + durationMin <= hours.end_min;
    start += SLOT_STEP_MIN
  ) {
    if (start < earliest) continue;
    const end = start + durationMin;
    if (busy.some((b) => overlaps(start, end, b))) continue;
    slots.push(start);
  }
  return slots;
}

/** هل وقت محدد متاح فعلًا لهذا الحلاق؟ (يُستعمل داخل معاملة الحجز) */
export async function isSlotAvailable(
  db: Executor,
  barberId: number,
  date: string,
  startMin: number,
  durationMin: number,
): Promise<boolean> {
  return (await availableSlotsForBarber(db, barberId, date, durationMin)).includes(startMin);
}

/** اتحاد الأوقات المتاحة عند أي حلاق نشط. */
export async function availableSlotsAnyBarber(
  db: Executor,
  date: string,
  durationMin: number,
): Promise<number[]> {
  const barbers = await all<{ id: number }>(
    db,
    'SELECT id FROM barbers WHERE active = 1 ORDER BY sort, id',
  );
  const set = new Set<number>();
  for (const b of barbers) {
    for (const s of await availableSlotsForBarber(db, b.id, date, durationMin)) set.add(s);
  }
  return [...set].sort((a, b) => a - b);
}

/** أول حلاق نشط متاح في وقت محدد، أو null. */
export async function firstAvailableBarber(
  db: Executor,
  date: string,
  startMin: number,
  durationMin: number,
): Promise<number | null> {
  const barbers = await all<{ id: number }>(
    db,
    'SELECT id FROM barbers WHERE active = 1 ORDER BY sort, id',
  );
  for (const b of barbers) {
    if (await isSlotAvailable(db, b.id, date, startMin, durationMin)) return b.id;
  }
  return null;
}
