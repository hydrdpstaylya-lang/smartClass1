# اتصال نسخهٔ دوم SmartClass به Cloudflare

Vercel به‌عنوان سایت اصلی حفظ می‌شود. Cloudflare Pages نسخهٔ دوم رابط سایت را از همان مخزن GitHub منتشر می‌کند. مسیرهای `/api/*` در نسخهٔ Cloudflare از طریق Pages Function به API اصلی Vercel هدایت می‌شوند؛ بنابراین داده‌ها، نشست ورود، آزمون‌ها و سرویس هوش مصنوعی فعلی همچنان از backend موجود استفاده می‌کنند.

## کارهای خودکار پس از اتصال

پس از ثبت دو GitHub Actions secret، گردش‌کار `.github/workflows/cloudflare-pages-deploy.yml` با هر push به `main` این کارها را انجام می‌دهد:

1. نصب وابستگی‌ها با Node.js 24
2. اجرای آزمون‌های پروژه
3. ساخت نسخهٔ تولیدی در `dist`
4. ساخت پروژهٔ Pages با نام `smartclass-mirror` در صورت نبودن آن
5. انتشار نسخهٔ تولیدی و Pages Function

تا زمانی که secretها تنظیم نشده‌اند، آزمون و Build انجام می‌شود و مرحلهٔ انتشار با پیام واضح رد می‌شود؛ خطای ساختگی یا تغییر در سایت اصلی ایجاد نمی‌شود.

## تنها تنظیم دستی موردنیاز

### ۱. ساخت API Token در Cloudflare

در Cloudflare Dashboard وارد **My Profile → API Tokens → Create Token → Create Custom Token** شو. یک توکن با دسترسی حداقلی **Account → Cloudflare Pages → Edit** بساز. توکن فقط برای انتشار Pages استفاده می‌شود.

شناسهٔ حساب (Account ID) را از صفحهٔ Overview حساب Cloudflare بردار. Account ID شناسهٔ حساب است، اما API Token محرمانه است.

### ۲. ثبت دو GitHub Actions secret

در GitHub به مخزن `hydrdpstaylya-lang/smartClass1` برو:

**Settings → Secrets and variables → Actions → New repository secret**

این دو secret را جداگانه اضافه کن:

- نام `CLOUDFLARE_API_TOKEN`، مقدار: توکن ساخته‌شده در Cloudflare
- نام `CLOUDFLARE_ACCOUNT_ID`، مقدار: Account ID

مقدارها را داخل کد، issue، پیام یا فایل عمومی قرار نده. آن‌ها را فقط در بخش Secrets وارد کن.

### ۳. اجرای انتشار

پس از ثبت هر دو secret، در GitHub به **Actions → Deploy SmartClass Cloudflare mirror → Run workflow** برو و شاخهٔ `main` را انتخاب کن. همچنین pushهای بعدی به `main` به‌صورت خودکار منتشر خواهند شد.

نشانی نسخهٔ دوم پس از انتشار:

`https://smartclass-mirror.pages.dev`

## معماری و مرزهای فعلی

- دامنهٔ `smart-class1.vercel.app` و انتشار فعلی Vercel دست‌نخورده باقی می‌ماند.
- Cloudflare فایل‌های رابط کاربری و API gateway را میزبانی می‌کند.
- API اصلی، نشست‌ها، پایگاه داده و کلیدهای محرمانه هنوز روی Vercel و Supabase اصلی هستند. این معماری برای هم‌زیستی دو میزبان طراحی شده است، نه failover مستقل backend.
- پروژهٔ Cloudflare با Direct Upload از GitHub Actions منتشر می‌شود؛ نیازی به اتصال GitHub App در داشبورد Cloudflare نیست.
- فایل `public/_headers` نسخهٔ آینه را `noindex` نگه می‌دارد تا با دامنهٔ اصلی در نتایج جست‌وجو رقابت نکند.

