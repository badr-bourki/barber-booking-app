/** @type {import('tailwindcss').Config} */
// نظام تصميم «ليل كازابلانكا» — انظر DESIGN-SYSTEM.md
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        night: '#050B16', // كحلي منتصف الليل — خلفية الصفحة
        deep: '#081426', // طبقة أعمق للتدرجات
        surface: '#0D1B30', // أزرق رمادي — أسطح البطاقات
        raised: '#12253F', // سطح مرتفع / حالة تمرير
        line: '#1F3654', // حدود ثلجية خافتة
        mint: '#5EE6C0', // نعناعي — لون التمييز الوحيد
        mintdeep: '#17B890', // نعناعي أعمق للتدرجات
        ice: '#A9D6F5', // سماوي ثلجي — تمييز ثانوي
        snow: '#F2F7FC', // أبيض ثلجي — نص أساسي
        muted: '#9DB2C9', // رمادي مزرقّ — نص ثانوي
        faint: '#63798F', // نص خافت / معطّل
        danger: '#FB8FA5', // وردي للأخطاء فقط
      },
      fontFamily: {
        sans: ['Tajawal', '"Segoe UI"', 'Tahoma', 'Arial', 'sans-serif'],
        display: ['Tajawal', '"Segoe UI"', 'Tahoma', 'Arial', 'sans-serif'],
      },
      borderRadius: {
        card: '1.25rem',
        sheet: '1.75rem',
      },
      boxShadow: {
        night: '0 18px 44px rgba(2,6,16,.55), inset 0 1px 0 rgba(169,214,245,.10)',
        glow: '0 0 0 1px rgba(94,230,192,.55), 0 12px 32px rgba(2,6,16,.5)',
        sheet: '0 -12px 40px rgba(2,6,16,.6), inset 0 1px 0 rgba(169,214,245,.14)',
      },
    },
  },
  plugins: [],
};
