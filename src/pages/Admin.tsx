import { useCallback, useEffect, useState } from 'react';
import {
  api,
  post,
  put,
  patch,
  del,
  whatsappLink,
  formatDateAr,
  STATUS_AR,
  type Appointment,
  type Barber,
  type Service,
} from '../lib/api';
import { LogoMark, NightWaves, OrnamentRule } from '../components/Ornaments';

interface Stats {
  date: string;
  todayCount: number;
  expectedMad: number;
  earnedMad: number;
  cancelledCount: number;
  noShowCount: number;
}
interface Block {
  id: number;
  barberId: number | null;
  barberName: string | null;
  date: string;
  start: string;
  end: string;
  reason: string;
}
interface Settings {
  shopName: string;
  phone: string;
  whatsapp: string;
  address: string;
  city: string;
}

const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
type Tab = 'appointments' | 'services' | 'barbers' | 'blocks' | 'settings' | 'qr';

export default function Admin() {
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [tab, setTab] = useState<Tab>('appointments');
  const [notice, setNotice] = useState('');

  const [stats, setStats] = useState<Stats | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [filterDate, setFilterDate] = useState('');
  const [filterStatus, setFilterStatus] = useState('');

  const [services, setServices] = useState<Service[]>([]);
  const [barbers, setBarbers] = useState<Barber[]>([]);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [qr, setQr] = useState<{ url: string; dataUrl: string } | null>(null);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3000);
  };

  const loadAppointments = useCallback(async () => {
    const q = new URLSearchParams();
    if (filterDate) q.set('date', filterDate);
    if (filterStatus) q.set('status', filterStatus);
    const [a, s] = await Promise.all([
      api<{ appointments: Appointment[] }>(`/api/admin/appointments?${q}`),
      api<Stats>('/api/admin/stats'),
    ]);
    setAppointments(a.appointments);
    setStats(s);
  }, [filterDate, filterStatus]);

  const loadAll = useCallback(async () => {
    const [sv, b, bl, st, q] = await Promise.all([
      api<{ services: Service[] }>('/api/admin/services'),
      api<{ barbers: Barber[] }>('/api/admin/barbers'),
      api<{ blocks: Block[] }>('/api/admin/blocks'),
      api<Settings>('/api/admin/settings'),
      api<{ url: string; dataUrl: string }>('/api/admin/qr'),
    ]);
    setServices(sv.services);
    setBarbers(b.barbers);
    setBlocks(bl.blocks);
    setSettings(st);
    setQr(q);
  }, []);

  useEffect(() => {
    api<{ admin: boolean }>('/api/admin/me')
      .then((r) => setIsAdmin(r.admin))
      .catch(() => setIsAdmin(false));
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    loadAppointments().catch(() => undefined);
    loadAll().catch(() => undefined);
  }, [isAdmin, loadAppointments, loadAll]);

  async function login() {
    setLoginError('');
    try {
      await post('/api/admin/login', { password });
      setIsAdmin(true);
    } catch (e) {
      setLoginError(e instanceof Error ? e.message : 'حدث خطأ.');
    }
  }

  if (isAdmin === null) return <p className="p-8 text-center text-muted">جارٍ التحميل…</p>;

  if (!isAdmin) {
    return (
      <>
        <main className="mx-auto max-w-sm px-4 py-14">
          <div className="card rise">
            <LogoMark className="mx-auto h-20 w-20" />
            <h1 className="mt-3 text-center font-black text-3xl  text-snow">لوحة صاحب المحل</h1>
            <OrnamentRule className="mt-3" />
            <p className="mt-3 text-center text-muted">صالون الرجال — إدارة المواعيد والخدمات والأسعار</p>
          <label htmlFor="pw" className="mt-6">كلمة المرور</label>
          <input
            id="pw"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && login()}
          />
          {loginError && <p className="mt-3 text-center text-danger">{loginError}</p>}
          <button className="btn-primary mt-4 w-full" onClick={login}>دخول</button>
            <a href="/" className="mt-4 block text-center font-bold text-mint hover:text-snow">رجوع لصفحة الحجز</a>
          </div>
        </main>
      </>
    );
  }

  const tabs: Array<[Tab, string]> = [
    ['appointments', 'المواعيد'],
    ['services', 'الخدمات'],
    ['barbers', 'الحلاقون والساعات'],
    ['blocks', 'الإغلاقات'],
    ['settings', 'إعدادات المحل'],
    ['qr', 'رمز QR للطباعة'],
  ];

  return (
    <>
      <main className="mx-auto max-w-3xl px-4 pb-16">
        <header className="flex items-center justify-between gap-3 py-6">
          <div className="flex items-center gap-3">
            <LogoMark className="h-12 w-12" />
            <div>
              <h1 className="font-black text-3xl  leading-tight text-snow">
                {settings?.shopName ?? 'لوحة التحكم'}
              </h1>
              <p className="text-sm text-muted">لوحة صاحب المحل</p>
            </div>
          </div>
        <button
          className="btn-ghost"
          onClick={async () => {
            await post('/api/admin/logout', {});
            setIsAdmin(false);
          }}
        >
          خروج
        </button>
      </header>

      {notice && <p className="mb-4 rounded-xl bg-mint p-3 text-center font-extrabold text-[#04241b]">{notice}</p>}

      <nav className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)} className={`chip ${tab === key ? 'chip-active' : ''}`}>
            {label}
          </button>
        ))}
      </nav>

      {tab === 'appointments' && (
        <section>
          {stats && (
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="card text-center">
                <p className="text-3xl font-black text-mint">{stats.todayCount}</p>
                <p className="text-sm text-muted">مواعيد اليوم</p>
              </div>
              <div className="card text-center">
                <p className="text-3xl font-black text-mint">{stats.expectedMad}</p>
                <p className="text-sm text-muted">دخل متوقع اليوم (درهم)</p>
              </div>
              <div className="card text-center">
                <p className="text-3xl font-black text-mint">{stats.earnedMad}</p>
                <p className="text-sm text-muted">دخل محقق اليوم (درهم)</p>
              </div>
              <div className="card text-center">
                <p className="text-3xl font-black text-mint">{stats.cancelledCount + stats.noShowCount}</p>
                <p className="text-sm text-muted">ملغى / لم يحضر اليوم</p>
              </div>
            </div>
          )}
          <div className="card mb-4 grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="fdate">اليوم</label>
              <input id="fdate" type="date" value={filterDate} onChange={(e) => setFilterDate(e.target.value)} />
            </div>
            <div>
              <label htmlFor="fstatus">الحالة</label>
              <select id="fstatus" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                <option value="">الكل</option>
                {Object.entries(STATUS_AR).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <button className="btn-ghost col-span-2" onClick={() => { setFilterDate(''); setFilterStatus(''); }}>
              عرض الكل
            </button>
          </div>
          {appointments.length === 0 && <p className="text-center text-muted">لا توجد مواعيد.</p>}
          <div className="space-y-2">
            {appointments.map((a) => (
              <div key={a.id} className="card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">
                    <span dir="ltr">{a.start}</span> — {a.customerName}
                  </p>
                  <span className="rounded-full border border-line px-3 py-1 text-sm">{STATUS_AR[a.status]}</span>
                </div>
                <p className="mt-1 text-sm text-muted">
                  {formatDateAr(a.date)} · {a.serviceName} · {a.barberName} · {a.priceMad} درهم · رمز{' '}
                  <span dir="ltr">{a.code}</span>
                </p>
                <p className="text-sm text-muted" dir="ltr">{a.customerPhone}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <a
                    className="btn-ghost"
                    target="_blank"
                    rel="noreferrer"
                    href={whatsappLink(
                      a.customerPhone,
                      `السلام ${a.customerName}، تذكير بموعدك في ${settings?.shopName ?? 'المحل'}: ${formatDateAr(a.date)} على الساعة ${a.start} (${a.serviceName}).`,
                    )}
                  >
                    تذكير واتساب
                  </a>
                  {a.status === 'confirmed' && (
                    <>
                      <button className="btn-ghost" onClick={() => changeStatus(a.id, 'completed')}>تمت الحلاقة</button>
                      <button className="btn-ghost" onClick={() => changeStatus(a.id, 'no_show')}>لم يحضر</button>
                      <button className="btn-ghost" onClick={() => changeStatus(a.id, 'cancelled')}>إلغاء</button>
                    </>
                  )}
                  {a.status !== 'confirmed' && (
                    <button className="btn-ghost" onClick={() => changeStatus(a.id, 'confirmed')}>إعادة تأكيد</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'services' && (
        <ServicesTab services={services} reload={loadAll} flash={flash} />
      )}
      {tab === 'barbers' && (
        <BarbersTab barbers={barbers} reload={loadAll} flash={flash} />
      )}
      {tab === 'blocks' && (
        <BlocksTab blocks={blocks} barbers={barbers} reload={loadAll} flash={flash} />
      )}
      {tab === 'settings' && settings && (
        <SettingsTab settings={settings} reload={loadAll} flash={flash} />
      )}
      {tab === 'qr' && qr && settings && (
        <section className="text-center">
          <div id="qr-poster" className="card mx-auto max-w-md px-6 py-8">
            <LogoMark className="mx-auto h-16 w-16" />
            <p className="mt-3 text-xs font-extrabold tracking-wide poster-accent">صالون حلاقة · دار بوعزة</p>
            <h2 className="mt-1 text-4xl font-black leading-tight">{settings.shopName}</h2>
            <NightWaves className="mx-auto mt-2 h-6 w-56 text-mintdeep/60" />
            <p className="mt-2 text-2xl font-extrabold">امسح الرمز واحجز موعدك</p>
            <p className="mt-1 poster-muted">اختر الحلاق والخدمة والوقت المتاح في دقيقة واحدة</p>
            <div className="mx-auto mt-5 w-fit rounded-2xl border-2 border-mintdeep bg-white p-3">
              <img src={qr.dataUrl} alt="رمز QR للحجز" className="w-64 max-w-full" />
            </div>
            <p dir="ltr" className="mt-4 break-all text-sm">{qr.url}</p>
            {(settings.address || settings.city) && (
              <p className="mt-2">{settings.city && !settings.address.includes(settings.city) ? `${settings.address} — ${settings.city}` : settings.address}</p>
            )}
            {settings.phone && (
              <p dir="ltr" className="mt-1 font-bold tracking-wider">{settings.phone}</p>
            )}
          </div>
          <button className="btn-primary mt-4" onClick={() => window.print()}>طباعة الملصق</button>
          <p className="mt-3 text-sm text-muted">
            الرمز يشير إلى: <span dir="ltr">{qr.url}</span>
            <br />
            بعد النشر على نطاقك، اضبط PUBLIC_URL حتى يطبع الرمز رابطك النهائي.
          </p>
        </section>
      )}
      </main>
    </>
  );

  async function changeStatus(id: number, status: Appointment['status']) {
    await patch(`/api/admin/appointments/${id}`, { status });
    await loadAppointments();
    flash('تم تحديث حالة الموعد.');
  }
}

function ServicesTab({ services, reload, flash }: { services: Service[]; reload: () => Promise<void>; flash: (m: string) => void }) {
  const [draft, setDraft] = useState({ name: '', priceMad: 20, durationMin: 30 });
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>, msg: string, durationMin?: number) => {
    setError('');
    if (durationMin !== undefined && (!Number.isInteger(durationMin) || durationMin < 30 || durationMin > 40)) {
      setError('مدة الخدمة يجب أن تكون بين 30 و40 دقيقة.');
      return;
    }
    try {
      await fn();
      await reload();
      flash(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ.');
    }
  };
  return (
    <section className="space-y-2">
      <div className="card">
        <h3 className="font-black text-2xl  text-snow">الخدمات والأسعار</h3>
        <p className="mt-1 text-muted">
          الثمن قابل للتعديل لكل خدمة: غيّر الرقم في حقل «الثمن» ثم اضغط «حفظ الثمن والتعديلات».
          مدة كل خدمة بين 30 و40 دقيقة.
        </p>
      </div>
      {error && <p className="text-center font-bold text-danger" role="alert">{error}</p>}
      {services.map((s) => (
        <ServiceRow key={s.id} service={s} run={run} />
      ))}
      <div className="card">
        <h3 className="mb-3 font-black text-2xl  text-snow">خدمة جديدة</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div className="col-span-2 sm:col-span-1">
            <label>الاسم</label>
            <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </div>
          <div>
            <label>الثمن (درهم)</label>
            <input type="number" min={0} step={1} inputMode="numeric" className="text-lg font-extrabold text-snow" value={draft.priceMad} onChange={(e) => setDraft({ ...draft, priceMad: Number(e.target.value) })} />
            <p className="mt-1 text-xs text-muted">قابل للتعديل في أي وقت</p>
          </div>
          <div>
            <label>المدة (دقيقة)</label>
            <input type="number" min={30} max={40} step={5} inputMode="numeric" aria-describedby="duration-hint-new" value={draft.durationMin} onChange={(e) => setDraft({ ...draft, durationMin: Number(e.target.value) })} />
            <p id="duration-hint-new" className="mt-1 text-xs text-muted">من 30 إلى 40 دقيقة</p>
          </div>
        </div>
        <button
          className="btn-primary mt-3"
          onClick={() => run(async () => {
            await post('/api/admin/services', draft);
            setDraft({ name: '', priceMad: 20, durationMin: 30 });
          }, 'أُضيفت الخدمة.', draft.durationMin)}
        >
          إضافة
        </button>
      </div>
    </section>
  );
}

function ServiceRow({ service, run }: { service: Service; run: (fn: () => Promise<unknown>, msg: string, durationMin?: number) => Promise<void> }) {
  const [s, setS] = useState(service);
  useEffect(() => setS(service), [service]);
  return (
    <div className="card">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">
          <label>الاسم</label>
          <input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} />
        </div>
        <div>
          <label>الثمن (درهم)</label>
          <input type="number" min={0} step={1} inputMode="numeric" className="text-lg font-extrabold text-snow" value={s.priceMad} onChange={(e) => setS({ ...s, priceMad: Number(e.target.value) })} />
          <p className="mt-1 text-xs text-muted">قابل للتعديل في أي وقت</p>
        </div>
        <div>
          <label>المدة (دقيقة)</label>
          <input type="number" min={30} max={40} step={5} inputMode="numeric" value={s.durationMin} onChange={(e) => setS({ ...s, durationMin: Number(e.target.value) })} />
          <p className="mt-1 text-xs text-muted">من 30 إلى 40 دقيقة</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="mb-0 flex items-center gap-2 text-snow">
          <input
            type="checkbox"
            className="w-auto"
            checked={s.active !== false}
            onChange={(e) => setS({ ...s, active: e.target.checked })}
          />
          ظاهرة للزبناء
        </label>
        <button className="btn-primary px-4 py-2.5" onClick={() => run(() => put(`/api/admin/services/${s.id}`, s), 'حُفظ الثمن وتعديلات الخدمة.', s.durationMin)}>حفظ الثمن والتعديلات</button>
        <button className="btn-ghost" onClick={() => run(() => del(`/api/admin/services/${s.id}`), 'حُذفت الخدمة أو أُخفيت.')}>حذف</button>
      </div>
    </div>
  );
}

function BarbersTab({ barbers, reload, flash }: { barbers: Barber[]; reload: () => Promise<void>; flash: (m: string) => void }) {
  const [newName, setNewName] = useState('');
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setError('');
    try {
      await fn();
      await reload();
      flash(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ.');
    }
  };
  return (
    <section className="space-y-2">
      {error && <p className="text-center text-danger">{error}</p>}
      {barbers.map((b) => (
        <BarberCard key={b.id} barber={b} run={run} />
      ))}
      <div className="card">
        <h3 className="mb-3 font-black text-2xl  text-snow">حلاق جديد</h3>
        <label>الاسم</label>
        <input value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button
          className="btn-primary mt-3"
          onClick={() => run(async () => {
            await post('/api/admin/barbers', { name: newName });
            setNewName('');
          }, 'أُضيف الحلاق بساعات افتراضية 10:00–20:00.')}
        >
          إضافة
        </button>
      </div>
    </section>
  );
}

function BarberCard({ barber, run }: { barber: Barber; run: (fn: () => Promise<unknown>, msg: string) => Promise<void> }) {
  const [name, setName] = useState(barber.name);
  const [active, setActive] = useState(barber.active !== false);
  const [hours, setHours] = useState(barber.hours ?? []);
  useEffect(() => {
    setName(barber.name);
    setActive(barber.active !== false);
    setHours(barber.hours ?? []);
  }, [barber]);

  const setDay = (dayOfWeek: number, patchDay: Partial<(typeof hours)[number]>) =>
    setHours(hours.map((h) => (h.dayOfWeek === dayOfWeek ? { ...h, ...patchDay } : h)));

  return (
    <div className="card">
      <div className="flex flex-wrap items-end gap-2">
        <div className="grow">
          <label>اسم الحلاق</label>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <label className="mb-0 flex items-center gap-2 pb-2 text-snow">
          <input type="checkbox" className="w-auto" checked={active} onChange={(e) => setActive(e.target.checked)} />
          نشط
        </label>
        <button className="btn-ghost" onClick={() => run(() => put(`/api/admin/barbers/${barber.id}`, { name, active }), 'حُفظ الحلاق.')}>
          حفظ الاسم
        </button>
        <button className="btn-ghost" onClick={() => run(() => del(`/api/admin/barbers/${barber.id}`), 'حُذف الحلاق أو أُخفي.')}>
          حذف
        </button>
      </div>
      <div className="mt-4 space-y-2">
        {[...hours].sort((a, b) => a.dayOfWeek - b.dayOfWeek).map((h) => (
          <div key={h.dayOfWeek} className="grid grid-cols-2 items-end gap-2 rounded-xl bg-deep p-2 sm:grid-cols-6">
            <label className="mb-0 flex items-center gap-2 pb-2 text-snow">
              <input
                type="checkbox"
                className="w-auto"
                checked={h.isOpen}
                onChange={(e) => setDay(h.dayOfWeek, { isOpen: e.target.checked })}
              />
              {DAY_NAMES[h.dayOfWeek]}
            </label>
            <div>
              <label>من</label>
              <input type="time" value={h.start} disabled={!h.isOpen} onChange={(e) => setDay(h.dayOfWeek, { start: e.target.value })} />
            </div>
            <div>
              <label>إلى</label>
              <input type="time" value={h.end} disabled={!h.isOpen} onChange={(e) => setDay(h.dayOfWeek, { end: e.target.value })} />
            </div>
            <div>
              <label>استراحة من</label>
              <input type="time" value={h.breakStart} disabled={!h.isOpen} onChange={(e) => setDay(h.dayOfWeek, { breakStart: e.target.value })} />
            </div>
            <div>
              <label>استراحة إلى</label>
              <input type="time" value={h.breakEnd} disabled={!h.isOpen} onChange={(e) => setDay(h.dayOfWeek, { breakEnd: e.target.value })} />
            </div>
            <p className="pb-2 text-sm text-muted">{h.isOpen ? '' : 'عطلة'}</p>
          </div>
        ))}
      </div>
      <button
        className="btn-primary mt-3"
        onClick={() => run(() => put(`/api/admin/barbers/${barber.id}/hours`, { hours }), 'حُفظت ساعات العمل.')}
      >
        حفظ ساعات العمل
      </button>
    </div>
  );
}

function BlocksTab({ blocks, barbers, reload, flash }: { blocks: Block[]; barbers: Barber[]; reload: () => Promise<void>; flash: (m: string) => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [draft, setDraft] = useState({ barberId: '', date: today, start: '10:00', end: '20:00', reason: '' });
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setError('');
    try {
      await fn();
      await reload();
      flash(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ.');
    }
  };
  return (
    <section className="space-y-2">
      <p className="text-muted">الإغلاق يمنع الحجز في وقت معين: عطلة، غياب حلاق، أو إغلاق المحل كله.</p>
      {error && <p className="text-center text-danger">{error}</p>}
      {blocks.map((b) => (
        <div key={b.id} className="card flex flex-wrap items-center justify-between gap-2">
          <p>
            {formatDateAr(b.date)} · <span dir="ltr">{b.start}–{b.end}</span> ·{' '}
            {b.barberName ?? 'المحل كله'}
            {b.reason && <span className="text-muted"> · {b.reason}</span>}
          </p>
          <button className="btn-ghost" onClick={() => run(() => del(`/api/admin/blocks/${b.id}`), 'حُذف الإغلاق.')}>حذف</button>
        </div>
      ))}
      <div className="card">
        <h3 className="mb-3 font-black text-2xl  text-snow">إغلاق جديد</h3>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label>لمن؟</label>
            <select value={draft.barberId} onChange={(e) => setDraft({ ...draft, barberId: e.target.value })}>
              <option value="">المحل كله</option>
              {barbers.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label>اليوم</label>
            <input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
          </div>
          <div>
            <label>من</label>
            <input type="time" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} />
          </div>
          <div>
            <label>إلى</label>
            <input type="time" value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} />
          </div>
          <div className="col-span-2">
            <label>السبب (اختياري)</label>
            <input value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} placeholder="مثال: عطلة العيد" />
          </div>
        </div>
        <button
          className="btn-primary mt-3"
          onClick={() =>
            run(
              () => post('/api/admin/blocks', { ...draft, barberId: draft.barberId ? Number(draft.barberId) : null }),
              'أُضيف الإغلاق.',
            )
          }
        >
          إضافة إغلاق
        </button>
      </div>
    </section>
  );
}

function SettingsTab({ settings, reload, flash }: { settings: Settings; reload: () => Promise<void>; flash: (m: string) => void }) {
  const [s, setS] = useState(settings);
  const [error, setError] = useState('');
  useEffect(() => setS(settings), [settings]);
  const field = (key: keyof Settings, label: string, ltr = false) => (
    <div>
      <label>{label}</label>
      <input
        value={s[key]}
        dir={ltr ? 'ltr' : undefined}
        className={ltr ? 'text-left' : undefined}
        onChange={(e) => setS({ ...s, [key]: e.target.value })}
      />
    </div>
  );
  return (
    <section className="card">
      <div className="grid gap-3 sm:grid-cols-2">
        {field('shopName', 'اسم المحل')}
        {field('city', 'المدينة')}
        {field('address', 'العنوان')}
        {field('phone', 'رقم الهاتف', true)}
        {field('whatsapp', 'رقم واتساب المحل (لاستقبال تأكيدات الزبناء)', true)}
      </div>
      {error && <p className="mt-3 text-center text-danger">{error}</p>}
      <button
        className="btn-primary mt-4"
        onClick={async () => {
          setError('');
          try {
            await put('/api/admin/settings', s);
            await reload();
            flash('حُفظت إعدادات المحل.');
          } catch (e) {
            setError(e instanceof Error ? e.message : 'حدث خطأ.');
          }
        }}
      >
        حفظ الإعدادات
      </button>
    </section>
  );
}
