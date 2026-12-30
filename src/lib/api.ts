export interface Shop {
  name: string;
  phone: string;
  whatsapp: string;
  address: string;
  city: string;
}
export interface Service {
  id: number;
  name: string;
  priceMad: number;
  durationMin: number;
  active?: boolean;
}
export interface Barber {
  id: number;
  name: string;
  active?: boolean;
  hours?: DayHours[];
}
export interface DayHours {
  dayOfWeek: number;
  isOpen: boolean;
  start: string;
  end: string;
  breakStart: string;
  breakEnd: string;
}
export interface Appointment {
  id: number;
  code: string;
  customerName: string;
  customerPhone: string;
  barberId: number;
  barberName: string;
  serviceId: number;
  serviceName: string;
  date: string;
  start: string;
  end: string;
  priceMad: number;
  status: 'confirmed' | 'cancelled' | 'completed' | 'no_show';
  createdAt: string;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? 'حدث خطأ، حاول مرة أخرى.');
  return data;
}

export const post = <T,>(path: string, body: unknown) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body) });
export const put = <T,>(path: string, body: unknown) =>
  api<T>(path, { method: 'PUT', body: JSON.stringify(body) });
export const patch = <T,>(path: string, body: unknown) =>
  api<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
export const del = <T,>(path: string) => api<T>(path, { method: 'DELETE' });

/** رقم مغربي محلي 06… يتحول إلى دولي 2126… لروابط wa.me */
export function whatsappLink(phone: string, message: string): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `212${digits.slice(1)}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

const dateFmt = new Intl.DateTimeFormat('ar-MA', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
const shortFmt = new Intl.DateTimeFormat('ar-MA', {
  weekday: 'short',
  day: 'numeric',
  month: 'numeric',
  timeZone: 'UTC',
});

export const formatDateAr = (dateStr: string) =>
  dateFmt.format(new Date(`${dateStr}T12:00:00Z`));
export const formatDateShort = (dateStr: string) =>
  shortFmt.format(new Date(`${dateStr}T12:00:00Z`));

export function addDaysStr(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const STATUS_AR: Record<Appointment['status'], string> = {
  confirmed: 'مؤكد',
  cancelled: 'ملغى',
  completed: 'تم',
  no_show: 'لم يحضر',
};
