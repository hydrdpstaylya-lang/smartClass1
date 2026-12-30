# اتصال نسخهٔ دوم SmartClass به Cloudflare

این مخزن همچنان منبع اصلی کد است و Vercel حفظ می‌شود. Cloudflare Pages یک نسخهٔ دوم از فایل‌های سایت را از همان شاخهٔ `main` منتشر می‌کند.

## تنظیم پروژه

در Cloudflare Dashboard وارد بخش **Workers & Pages** شو و این مراحل را انجام بده:

1. گزینهٔ **Create application** و سپس **Pages** را انتخاب کن.
2. **Connect to Git** را انتخاب و حساب GitHub را متصل کن.
3. مخزن `hydrdpstaylya-lang/smartClass1` را انتخاب کن.
4. شاخهٔ Production را `main` قرار بده.
5. Build command را `npm run build` و Build output directory را `dist` بگذار.
6. پروژه را ایجاد و Deploy کن.

از این پس هر push موفق به شاخهٔ `main` به‌صورت خودکار برای Cloudflare Pages هم Build می‌شود.

## رفتار API

- فایل‌های رابط کاربری روی Cloudflare Pages میزبانی می‌شوند.
- درخواست‌های `/api/*` از طریق Pages Function به `https://smart-class1.vercel.app` فرستاده می‌شوند.
- کوکی نشست، متد، query string و بدنهٔ درخواست حفظ می‌شوند.
- Origin در خود درگاه بررسی می‌شود و سپس برای سازگاری با بررسی مبدأ Vercel از درخواست خروجی حذف می‌شود.
- کلیدهای Supabase، هوش مصنوعی و سایر اسرار فعلاً فقط در Vercel می‌مانند و نباید در GitHub یا فایل‌های عمومی قرار بگیرند.
- فایل `_headers` نسخهٔ Pages را از ایندکس‌شدن جداگانه توسط موتورهای جست‌وجو منع می‌کند تا با دامنهٔ اصلی رقابت نکند.

## محدودیت این مرحله

این طرح دو میزبان متصل به یک مخزن ایجاد می‌کند، اما API و داده‌ها همچنان روی Vercel و Supabase اصلی هستند. بنابراین Cloudflare نسخهٔ دوم رابط سایت است، نه جایگزین مستقل سرور API. برای استقلال کامل API باید Worker جداگانه و کپی امن متغیرهای محیطی ساخته و جداگانه آزمایش شود.
