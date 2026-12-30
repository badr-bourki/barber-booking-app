/** زخارف «ليل كازابلانكا»: مقص وشفرة وموجات ليلية بالنعناعي والثلجي فقط */

/** مقص حلاقة بخطوط نظيفة */
export function ScissorsMark({ className = 'h-10 w-10' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      role="img"
      aria-label="مقص حلاقة"
    >
      <circle cx="16" cy="47" r="7" />
      <circle cx="16" cy="17" r="7" />
      <path d="M21.5 42.5 L52 14" />
      <path d="M21.5 21.5 L52 50" />
      <circle cx="33" cy="32" r="2.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** علامة الشعار: مقص داخل قرص نعناعي متوهج */
export function LogoMark({ className = 'h-14 w-14' }: { className?: string }) {
  return (
    <span className={`logo-mark ${className}`} aria-hidden="true">
      <ScissorsMark className="h-[58%] w-[58%]" />
    </span>
  );
}

/** شفرة حلاقة تقليدية */
export function RazorMark({ className = 'h-8 w-14' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 80 44"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label="شفرة حلاقة"
    >
      <path d="M8 10 L52 6 Q60 6 58 13 L55 20 L14 24 Q7 24 8 10 Z" fill="currentColor" fillOpacity="0.14" />
      <path d="M14 24 L52 20" />
      <path d="M55 20 L72 34 Q75 38 71 40 Q67 42 63 37 L50 24" />
      <circle cx="52" cy="16" r="2" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** موجات ليلية: خطوط منحنية متدرجة الشفافية */
export function NightWaves({ className = 'h-8 w-full' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 320 36"
      preserveAspectRatio="none"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M-10 10 Q 40 0, 90 10 T 190 10 T 290 10 T 390 10" strokeWidth="1.6" opacity="0.85" />
      <path d="M-10 19 Q 40 9, 90 19 T 190 19 T 290 19 T 390 19" strokeWidth="1.4" opacity="0.5" />
      <path d="M-10 28 Q 40 18, 90 28 T 190 28 T 290 28 T 390 28" strokeWidth="1.2" opacity="0.28" />
    </svg>
  );
}

/** فاصل: موجة قصيرة ونقطة نعناعية */
export function OrnamentRule({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center justify-center gap-3 ${className}`} aria-hidden="true">
      <svg viewBox="0 0 72 10" className="h-2.5 w-[72px] text-ice/50" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M2 5 Q 12 0, 22 5 T 42 5 T 62 5 T 82 5" />
      </svg>
      <span className="h-2 w-2 flex-none rounded-full bg-mint shadow-[0_0_0_4px_rgba(94,230,192,0.18)]" />
      <svg viewBox="0 0 72 10" className="h-2.5 w-[72px] text-ice/50" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M2 5 Q 12 0, 22 5 T 42 5 T 62 5 T 82 5" />
      </svg>
    </div>
  );
}

/** حرف أول داخل قرص نعناعي أو ثلجي للحلاق */
export function Monogram({ name, variant = 'mint' }: { name: string; variant?: 'mint' | 'ice' }) {
  return (
    <span className={`monogram ${variant === 'ice' ? 'monogram-ice' : ''}`} aria-hidden="true">
      {name.trim().charAt(0) || '؟'}
    </span>
  );
}
