import { useEffect, useMemo, useState } from 'react';
import {
  api,
  post,
  whatsappLink,
  formatDateAr,
  formatDateShort,
  addDaysStr,
  STATUS_AR,
  type Appointment,
  type Barber,
  type Service,
  type Shop,
} from '../lib/api';
import { LogoMark, Monogram, NightWaves, OrnamentRule, RazorMark, ScissorsMark } from '../components/Ornaments';

interface ShopData {
  shop: Shop;
  services: Service[];
  barbers: Barber[];
  today: string;
}

const STEP_LABELS = ['الحلاق', 'الخدمة', 'الوقت', 'معلوماتك'];

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export default function Booking() {
  const [data, setData] = useState<ShopData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [service, setService] = useState<Service | null>(null);
  const [barberId, setBarberId] = useState<number | 'any'>('any');
  const [date, setDate] = useState('');
  const [slots, setSlots] = useState<string[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slot, setSlot] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState<{ appointment: Appointment; cancelPath: string } | null>(null);

  // البحث عن حجز
  const [lookupCode, setLookupCode] = useState('');
  const [lookupPhone, setLookupPhone] = useState('');
  const [lookupResult, setLookupResult] = useState<Appointment | null>(null);
  const [lookupError, setLookupError] = useState('');

  useEffect(() => {
    api<ShopData>('/api/public/shop')
      .then((d) => {
        setData(d);
        setDate(d.today);
        document.title = `حجز موعد — ${d.shop.name}`;
      })
      .catch((e: Error) => setLoadError(e.message));
  }, []);

  useEffect(() => {
    if (!service || !date) {
      setSlots([]);
      return;
    }
    setSlotsLoading(true);
    setSlot('');
    api<{ slots: string[] }>(
      `/api/public/availability?date=${date}&serviceId=${service.id}&barberId=${barberId}`,
    )
      .then((r) => setSlots(r.slots))
      .catch(() => setSlots([]))
      .finally(() => setSlotsLoading(false));
  }, [service, barberId, date]);

  const days = useMemo(
    () => (data ? Array.from({ length: 14 }, (_, i) => addDaysStr(data.today, i)) : []),
    [data],
  );

  async function submit() {
    if (!service || !slot) return;
    setSubmitting(true);
    setError('');
    try {
      const r = await post<{ appointment: Appointment; cancelPath: string }>(
        '/api/public/appointments',
        {
          customerName: name,
          customerPhone: phone,
          serviceId: service.id,
          barberId,
          date,
          start: slot,
        },
      );
      setConfirmed(r);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ.');
      // حدّث الأوقات لأن الوقت ربما حُجز للتو
      if (service) {
        api<{ slots: string[] }>(
          `/api/public/availability?date=${date}&serviceId=${service.id}&barberId=${barberId}`,
        ).then((r) => setSlots(r.slots)).catch(() => undefined);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function lookup() {
    setLookupError('');
    setLookupResult(null);
    try {
      const r = await post<{ appointment: Appointment }>('/api/public/lookup', {
        code: lookupCode,
        phone: lookupPhone,
      });
      setLookupResult(r.appointment);
    } catch (e) {
      setLookupError(e instanceof Error ? e.message : 'حدث خطأ.');
    }
  }

  if (loadError) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <LogoMark className="mx-auto h-20 w-20" />
        <p className="mt-5 text-danger" role="alert">{loadError}</p>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <LogoMark className="mx-auto h-20 w-20" />
        <p className="mt-5 text-xl font-extrabold text-mint">جارٍ تجهيز الصالون…</p>
      </main>
    );
  }
  const { shop, services, barbers } = data;
  const fullAddress =
    shop.city && shop.address && !shop.address.includes(shop.city)
      ? `${shop.address} — ${shop.city}`
      : shop.address || shop.city;
  const currentStep = !service ? 2 : !slot ? 3 : 4;
  const chosenBarberName =
    barberId === 'any' ? 'أي حلاق متاح' : barbers.find((b) => b.id === barberId)?.name ?? '';
  const infoComplete = name.trim().length >= 2 && phone.trim().length >= 9;

  if (confirmed) {
    const a = confirmed.appointment;
    const cancelUrl = `${window.location.origin}${confirmed.cancelPath}`;
    const waMsg =
      `السلام، حجزت موعدًا في ${shop.name}.\n` +
      `الاسم: ${a.customerName}\nالخدمة: ${a.serviceName}\nالحلاق: ${a.barberName}\n` +
      `اليوم: ${formatDateAr(a.date)} على الساعة ${a.start}\nرمز الحجز: ${a.code}`;
    return (
      <main className="mx-auto max-w-xl px-4 py-8">
        <div className="ticket rise overflow-hidden">
          <div className="px-6 pb-5 pt-7 text-center">
            <LogoMark className="mx-auto h-16 w-16" />
            <h1 className="mt-3 text-3xl font-black text-snow">تم تأكيد موعدك</h1>
            <OrnamentRule className="mt-3" />
            <p className="mt-4 text-2xl font-extrabold text-snow">
              {a.serviceName} <span className="font-medium text-muted">مع</span> {a.barberName}
            </p>
            <p className="mt-2 text-lg text-ice">
              {formatDateAr(a.date)} — الساعة <span dir="ltr" className="font-extrabold text-mint">{a.start}</span>
            </p>
            <p className="mt-1 text-muted">
              الثمن: <span className="text-xl font-black text-mint">{a.priceMad}</span> درهم
            </p>
          </div>
          <div className="ticket-perforation px-6 py-5 text-center">
            <p className="text-sm font-bold tracking-wide text-muted">رمز الحجز — احتفظ به</p>
            <p dir="ltr" className="mt-1 text-5xl font-black tracking-[0.28em] text-mint">
              {a.code}
            </p>
            <p className="mt-2 text-sm text-muted">{shop.name}{fullAddress ? ` · ${fullAddress}` : ''}</p>
          </div>
        </div>

        <div className="rise rise-1 mt-5 flex flex-col gap-3">
          {shop.whatsapp && (
            <a className="btn-primary" href={whatsappLink(shop.whatsapp, waMsg)} target="_blank" rel="noreferrer">
              إرسال التأكيد لواتساب المحل
            </a>
          )}
          <a className="btn-ghost" href={cancelUrl}>
            إلغاء هذا الموعد
          </a>
          <button
            className="btn-ghost"
            onClick={() => {
              setConfirmed(null);
              setSlot('');
            }}
          >
            حجز موعد آخر
          </button>
        </div>
        <p className="mt-4 text-center text-sm text-muted">
          لإلغاء الموعد لاحقًا احتفظ برابط الإلغاء أو استعمل رمز الحجز ورقم هاتفك في صفحة الحجز.
        </p>
      </main>
    );
  }

  // زر الورقة السفلية يقود الزبون للخطوة الناقصة ثم يؤكد الحجز
  const sheetAction = !service
    ? { label: 'اختر الخدمة للمتابعة', run: () => scrollToId('step-service') }
    : !slot
      ? { label: 'اختر الوقت للمتابعة', run: () => scrollToId('step-time') }
      : !infoComplete
        ? { label: 'أكمل معلوماتك للتأكيد', run: () => scrollToId('step-info') }
        : { label: submitting ? 'جارٍ الحجز…' : 'تأكيد الحجز', run: submit };

  return (
    <>
      <main className="mx-auto max-w-xl px-4 pb-44">
        {/* ترويسة ليلية مدمجة */}
        <header className="night-header rise mt-4 px-5 pb-4 pt-5">
          <div className="flex items-center gap-4">
            <LogoMark className="h-16 w-16" />
            <div className="min-w-0">
              <p className="text-xs font-extrabold tracking-wide text-mint">صالون حلاقة · دار بوعزة</p>
              <h1 className="mt-0.5 text-[34px] font-black leading-tight text-snow">{shop.name}</h1>
              <p className="text-sm font-medium text-muted">موعدك مضمون، دون انتظار</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {fullAddress && <span className="meta-pill">{fullAddress}</span>}
            {shop.phone && (
              <a dir="ltr" className="meta-pill tracking-wider" href={`tel:${shop.phone}`}>
                {shop.phone}
              </a>
            )}
          </div>
          <NightWaves className="mt-3 h-6 w-full text-mint/50" />
        </header>

        {/* مؤشر الخطوات */}
        <ol className="rise rise-1 mx-1 mt-6 flex items-start" aria-label="خطوات الحجز">
          {STEP_LABELS.map((label, i) => {
            const n = i + 1;
            const state = n === currentStep ? 'step-dot-current' : n < currentStep ? 'step-dot-done' : '';
            return (
              <li key={label} className="flex flex-1 items-start last:flex-none">
                <div className="flex flex-col items-center gap-1.5">
                  <span className={`step-dot ${state}`} aria-current={n === currentStep ? 'step' : undefined}>
                    {n < currentStep ? '✓' : n}
                  </span>
                  <span className={`text-xs ${n === currentStep ? 'font-extrabold text-mint' : 'text-muted'}`}>
                    {label}
                  </span>
                </div>
                {n < STEP_LABELS.length && <span className="step-link mx-2 mt-4" aria-hidden="true" />}
              </li>
            );
          })}
        </ol>

        {/* الحلاقان بارزان في الأعلى */}
        <section id="step-barber" className="rise rise-1 mt-6 scroll-mt-4" aria-labelledby="barber-title">
          <div className="section-title">
            <span className="section-num">1</span>
            <h2 id="barber-title" className="text-xl font-black text-snow">مع من تفضّل؟</h2>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {barbers.map((b, i) => {
              const selected = barberId === b.id;
              return (
                <button
                  key={b.id}
                  onClick={() => setBarberId(b.id)}
                  aria-pressed={selected}
                  className={`barber-card ${selected ? 'barber-card-selected' : ''}`}
                >
                  <span className="radio-dot absolute start-3 top-3" aria-hidden="true">✓</span>
                  <Monogram name={b.name} variant={i % 2 === 0 ? 'mint' : 'ice'} />
                  <span className="mt-1 text-xl font-black leading-tight text-snow">{b.name}</span>
                  <span className="availability">متاح للحجز</span>
                </button>
              );
            })}
          </div>
          <button
            onClick={() => setBarberId('any')}
            aria-pressed={barberId === 'any'}
            className={`service-row mt-3 ${barberId === 'any' ? 'service-row-selected' : ''}`}
          >
            <span className="radio-dot" aria-hidden="true">✓</span>
            <ScissorsMark className="h-6 w-6 flex-none text-mint" />
            <span className="flex-1">
              <span className="block font-extrabold text-snow">أي حلاق متاح</span>
              <span className="block text-sm text-muted">نختار لك أقرب وقت متاح</span>
            </span>
          </button>
        </section>

        {/* الخدمات */}
        <section id="step-service" className="card rise rise-2 mt-5 scroll-mt-4" aria-labelledby="service-title">
          <div className="section-title">
            <span className="section-num">2</span>
            <h2 id="service-title" className="text-xl font-black text-snow">اختر الخدمة</h2>
          </div>
          <div className="space-y-2">
            {services.map((s) => {
              const selected = service?.id === s.id;
              return (
                <button
                  key={s.id}
                  onClick={() => setService(s)}
                  aria-pressed={selected}
                  className={`service-row ${selected ? 'service-row-selected' : ''}`}
                >
                  <span className="radio-dot" aria-hidden="true">✓</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[17px] font-extrabold text-snow">{s.name}</span>
                    <span className="mt-0.5 block text-sm text-muted">{s.durationMin} دقيقة</span>
                  </span>
                  <span className="flex-none text-center">
                    <span className="text-[26px] font-black leading-none text-mint">{s.priceMad}</span>
                    <span className="block text-xs font-bold text-muted">درهم</span>
                  </span>
                </button>
              );
            })}
          </div>
          {services.length === 0 && <p className="text-muted">لا توجد خدمات متاحة حاليًا.</p>}
        </section>

        {/* اليوم والساعة */}
        <section id="step-time" className="card rise rise-3 mt-4 scroll-mt-4" aria-labelledby="time-title">
          <div className="section-title">
            <span className="section-num">3</span>
            <h2 id="time-title" className="text-xl font-black text-snow">اختر اليوم والساعة</h2>
          </div>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2">
            {days.map((d) => (
              <button
                key={d}
                onClick={() => setDate(d)}
                aria-pressed={date === d}
                className={`chip shrink-0 ${date === d ? 'chip-active' : ''}`}
              >
                {d === data.today ? 'اليوم' : formatDateShort(d)}
              </button>
            ))}
          </div>
          <div className="mt-2">
            <label htmlFor="date-input">أو اختر تاريخًا آخر (حتى 30 يومًا)</label>
            <input
              id="date-input"
              type="date"
              value={date}
              min={data.today}
              max={addDaysStr(data.today, 30)}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          {!service && <p className="mt-3 text-muted">اختر الخدمة أولًا لعرض الأوقات المتاحة.</p>}
          {service && slotsLoading && <p className="mt-3 text-muted">جارٍ البحث عن الأوقات…</p>}
          {service && !slotsLoading && slots.length === 0 && (
            <p className="mt-3 text-muted">لا توجد أوقات متاحة في هذا اليوم، جرّب يومًا آخر.</p>
          )}
          <div className="mt-3 grid grid-cols-4 gap-2">
            {slots.map((s) => (
              <button
                key={s}
                dir="ltr"
                onClick={() => setSlot(s)}
                aria-pressed={slot === s}
                className={`chip font-bold ${slot === s ? 'chip-active' : ''}`}
              >
                {s}
              </button>
            ))}
          </div>
        </section>

        {/* معلومات الزبون */}
        <section id="step-info" className="card rise rise-4 mt-4 scroll-mt-4" aria-labelledby="info-title">
          <div className="section-title">
            <span className="section-num">4</span>
            <h2 id="info-title" className="text-xl font-black text-snow">معلوماتك</h2>
          </div>
          <label htmlFor="name">الاسم الكامل</label>
          <input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="مثال: محمد العلوي" autoComplete="name" />
          <label htmlFor="phone" className="mt-3">رقم الهاتف (واتساب)</label>
          <input
            id="phone"
            dir="ltr"
            className="text-left"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="06 12 34 56 78"
          />
          {service && slot && (
            <div className="summary-box mt-4">
              <p className="text-lg font-extrabold text-snow">
                {service.name} مع {chosenBarberName} · {formatDateAr(date)} ·{' '}
                <span dir="ltr" className="text-mint">{slot}</span>
              </p>
              <p className="mt-1 text-muted">
                الثمن: <span className="text-xl font-black text-mint">{service.priceMad}</span> درهم
                {' '}· المدة {service.durationMin} دقيقة
              </p>
            </div>
          )}
        </section>

        {/* البحث عن حجز سابق */}
        <section className="card mt-4" aria-labelledby="lookup-title">
          <div className="section-title">
            <ScissorsMark className="h-7 w-7 flex-none text-mint" />
            <h2 id="lookup-title" className="text-xl font-black text-snow">عندي حجز سابق</h2>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="lookup-code">رمز الحجز</label>
              <input id="lookup-code" dir="ltr" className="text-left uppercase" value={lookupCode} onChange={(e) => setLookupCode(e.target.value)} />
            </div>
            <div>
              <label htmlFor="lookup-phone">رقم الهاتف</label>
              <input id="lookup-phone" dir="ltr" className="text-left" inputMode="tel" value={lookupPhone} onChange={(e) => setLookupPhone(e.target.value)} />
            </div>
          </div>
          <button className="btn-ghost mt-3 w-full" onClick={lookup}>بحث عن حجزي</button>
          {lookupError && <p className="mt-3 text-center text-danger" role="alert">{lookupError}</p>}
          {lookupResult && (
            <div className="summary-box mt-3">
              <p className="text-lg font-extrabold text-snow">
                {lookupResult.serviceName} مع {lookupResult.barberName}
              </p>
              <p className="mt-1 text-ice">
                {formatDateAr(lookupResult.date)} — <span dir="ltr" className="font-extrabold text-mint">{lookupResult.start}</span>
              </p>
              <p className="mt-1 text-muted">الحالة: {STATUS_AR[lookupResult.status]}</p>
            </div>
          )}
        </section>

        <footer className="mt-8 text-center text-sm text-muted">
          <RazorMark className="mx-auto h-9 w-20 text-ice/60" />
          <p className="mt-2">يمكنك إضافة هذه الصفحة إلى الشاشة الرئيسية لهاتفك لتصبح كتطبيق.</p>
          <a href="/admin" className="mt-2 inline-block font-bold text-mint hover:text-ice">دخول صاحب المحل</a>
        </footer>
      </main>

      {/* ورقة سفلية ثابتة: ملخص الاختيار وزر المتابعة/التأكيد */}
      <div className="bottom-sheet">
        <div className="mx-auto max-w-xl px-4 pb-4 pt-5">
          {error && <p className="mb-2.5 text-center font-bold text-danger" role="alert">{error}</p>}
          <div className="mb-3 flex items-end justify-between gap-3">
            <p className="min-w-0 truncate text-[15px] font-bold text-snow">
              {service
                ? `${service.name} · ${chosenBarberName}${slot ? ` · ${formatDateShort(date)} ${slot}` : ''}`
                : 'ابدأ باختيار الحلاق والخدمة'}
            </p>
            {service && (
              <p className="flex-none text-left leading-none">
                <span className="text-2xl font-black text-mint">{service.priceMad}</span>{' '}
                <span className="text-xs font-bold text-muted">درهم</span>
              </p>
            )}
          </div>
          <button className="btn-primary w-full py-3.5 text-lg" disabled={submitting} onClick={sheetAction.run}>
            {sheetAction.label}
          </button>
        </div>
      </div>
    </>
  );
}
