import { useState } from 'react';
import { post, formatDateAr, type Appointment } from '../lib/api';
import { LogoMark, OrnamentRule } from '../components/Ornaments';

export default function Cancel() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code') ?? '';
  const token = params.get('token') ?? '';
  const [result, setResult] = useState<Appointment | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function cancel() {
    setBusy(true);
    setError('');
    try {
      const r = await post<{ appointment: Appointment }>('/api/public/cancel', { code, token });
      setResult(r.appointment);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <main className="mx-auto max-w-xl px-4 py-12">
        <div className="card rise px-6 py-8 text-center">
          <LogoMark className="mx-auto h-20 w-20" />
          <h1 className="mt-3 font-black text-3xl  text-snow">إلغاء الموعد</h1>
          <OrnamentRule className="mt-3" />
          {!code || !token ? (
            <p className="mt-5 text-danger">رابط الإلغاء غير كامل. استعمل الرابط الذي ظهر لك عند الحجز.</p>
          ) : result ? (
            <>
              <p className="mt-5 text-2xl text-snow">تم إلغاء موعدك بنجاح.</p>
              <p className="mt-2 text-muted">
                {result.serviceName} — {formatDateAr(result.date)} على الساعة{' '}
                <span dir="ltr">{result.start}</span>
              </p>
              <a href="/" className="btn-primary mt-6 inline-block">حجز موعد جديد</a>
            </>
          ) : (
            <>
              <p className="mt-5 text-lg">
                هل تريد إلغاء الحجز{' '}
                <span dir="ltr" className="font-black text-2xl  tracking-widest text-mint">{code}</span>؟
              </p>
              {error && <p className="mt-3 text-danger" role="alert">{error}</p>}
              <div className="mt-6 flex flex-col gap-3">
                <button className="btn-primary" disabled={busy} onClick={cancel}>
                  {busy ? 'جارٍ الإلغاء…' : 'نعم، ألغِ الموعد'}
                </button>
                <a href="/" className="btn-ghost">رجوع</a>
              </div>
            </>
          )}
        </div>
      </main>
    </>
  );
}
