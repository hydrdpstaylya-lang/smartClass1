import {randomBytes,timingSafeEqual} from 'node:crypto';
import {ApiError,hash,randomToken,passwordHash,db,eq,currentUser,requireUser,cookieSession,setSessionCookie,input,send} from './db.mjs';
const publicUser=u=>({id:u.id,username:u.username,name:u.name,role:u.role});
const text=(v,max)=>String(v||'').trim().slice(0,max);
export function normalizePhone(value){
 const persian='۰۱۲۳۴۵۶۷۸۹',arabic='٠١٢٣٤٥٦٧٨٩';
 let s=String(value??'').trim().replace(/[۰-۹]/g,d=>String(persian.indexOf(d))).replace(/[٠-٩]/g,d=>String(arabic.indexOf(d))).replace(/[^0-9+]/g,'');
 if(s.startsWith('00'))s='+'+s.slice(2);
 if(!s.startsWith('+')){
  if(/^0?9[0-9]{9}$/.test(s))s='+98'+s.replace(/^0/,'');
  else s='+'+s;
 }
 return /^[+][1-9][0-9]{7,14}$/.test(s)?s:'';
}
const recent=new Map();function accountLimit(req){const ip=String(req.headers['x-forwarded-for']||'').split(',')[0].trim()||'unknown',now=Date.now(),old=recent.get(ip),v=!old||old.until<now?{n:0,until:now+60000}:old;if(++v.n>8)throw new ApiError(429,'تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره امتحان کن.');if(recent.size>1000)recent.delete(recent.keys().next().value);recent.set(ip,v)}
async function createSession(res,record){const raw=randomToken(32);await db('sc_sessions','', 'POST',{token_hash:hash(raw),user_id:record.id,expires:Date.now()+604800000});setSessionCookie(res,raw,604800)}
export async function account(req,res,path){const method=req.method;
 if(path==='/account/me'&&method==='GET')return send(res,200,{user:await currentUser(req)});
 if(['register','login','recover'].some(x=>path==='/account/'+x)&&method==='POST'){
  accountLimit(req);const b=await input(req,12000),register=path==='/account/register';
  if(typeof b?.password!=='string'||b.password.length<10||b.password.length>128)throw new ApiError(400,'رمز عبور باید دست‌کم ۱۰ نویسه داشته باشد.');
  const suppliedPhone=typeof b.phone==='string'&&b.phone.trim().length>0;
  const phone=suppliedPhone?normalizePhone(b.phone):'';
  if(suppliedPhone&&!phone)throw new ApiError(400,'شماره تلفن معتبر نیست؛ آن را با پیش‌شماره کشور وارد کن، مانند ‎+989123456789.');
  let username=typeof b.username==='string'&&/^[-a-zA-Z0-9_]{3,30}$/.test(b.username)?b.username.toLowerCase():'';
  if(register&&!phone&&!username)throw new ApiError(400,'برای ساخت حساب، شماره تلفن همراه لازم است.');
  if(!register&&!phone&&!username)throw new ApiError(400,'شماره تلفن یا نام کاربری را وارد کن.');
  let user,recoveryCode;
  if(register){
   if(!username)username='p'+randomToken(10);
   const duplicate=await db('sc_users','select=id&username='+eq(username)+'&limit=1');
   if(duplicate.length)throw new ApiError(409,'این نام کاربری قبلاً انتخاب شده است.');
   if(phone){const used=await db('sc_users','select=id&phone='+eq(phone)+'&limit=1');if(used.length)throw new ApiError(409,'این شماره تلفن قبلاً برای یک حساب ثبت شده است.');}
   const salt=randomBytes(16).toString('hex');recoveryCode=randomToken(18);
   const record={username,name:text(b.name,30)||'کاوشگر',salt,password_hash:await passwordHash(b.password,salt),recovery_hash:hash(recoveryCode),role:'student',active:true};
   if(phone)record.phone=phone;
   const created=await db('sc_users','', 'POST',record);user=created[0];
  }else{
   const rows=phone?await db('sc_users','select=*&phone='+eq(phone)+'&limit=1'):await db('sc_users','select=*&username='+eq(username)+'&limit=1');
   user=rows[0];
   if(path==='/account/login'){
    const attempt=await passwordHash(b.password,user?.salt||'invalid-user');const expected=Buffer.from(user?.password_hash||'00'.repeat(64),'hex');
    if(!user?.active||expected.length!==64||!timingSafeEqual(Buffer.from(attempt,'hex'),expected))throw new ApiError(401,'شماره تلفن یا رمز عبور درست نیست.');
   }else{
    const code=typeof b.recoveryCode==='string'?b.recoveryCode.trim():'';
    if(!user?.active||!code||code.length>200||hash(code)!==user.recovery_hash)throw new ApiError(401,'شماره تلفن یا کد بازیابی درست نیست.');
    const salt=randomBytes(16).toString('hex');recoveryCode=randomToken(18);
    await db('sc_users','id='+eq(user.id),'PATCH',{salt,password_hash:await passwordHash(b.password,salt),recovery_hash:hash(recoveryCode)});
    await db('sc_sessions','user_id='+eq(user.id),'DELETE');
   }
  }
  await createSession(res,user);return send(res,200,{user:publicUser(user),...(recoveryCode?{recoveryCode}:{})});
 }
 if(path==='/account/logout'&&method==='POST') {const raw=cookieSession(req);if(raw)await db('sc_sessions','token_hash='+eq(hash(raw)),'DELETE');setSessionCookie(res,'',0);return send(res,200,{ok:true})}
 const u=await requireUser(req);
 if(path==='/account/raiva'&&method==='GET'){
  const rows=await db('sc_raiva_workspace','select=workspace,revision&user_id='+eq(u.id)+'&limit=1');
  return send(res,200,{workspace:rows[0]?.workspace||null,revision:rows[0]?.revision||0});
 }
 if(path==='/account/raiva'&&method==='PUT'){
  const b=await input(req,320000),w=b?.workspace;
  if(!w||typeof w!=='object'||Array.isArray(w)||!Array.isArray(w.threads)||w.threads.length>30)throw new ApiError(400,'ساختار تاریخچهٔ رایوا معتبر نیست.');
  const cleanThreads=w.threads.map(t=>{
   if(!t||typeof t!=='object'||typeof t.id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(t.id)||typeof t.title!=='string'||t.title.length>100||!Array.isArray(t.messages)||t.messages.length>100||!Number.isFinite(t.updated))throw new ApiError(400,'یکی از گفت‌وگوهای رایوا معتبر نیست.');
   const messages=t.messages.map(m=>{
    if(!m||typeof m!=='object'||typeof m.id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(m.id)||!['user','assistant'].includes(m.role)||typeof m.content!=='string'||m.content.length>12000||!Number.isFinite(m.at)||!Array.isArray(m.sources)||m.sources.length>10||m.sources.some(s=>typeof s!=='string'||s.length>240))throw new ApiError(400,'یکی از پیام‌های رایوا معتبر نیست.');
    const item={id:m.id,role:m.role,content:m.content,sources:m.sources,at:m.at};
    if(m.attachment&&typeof m.attachment==='object'&&typeof m.attachment.name==='string'&&m.attachment.name.length<=80&&['image/jpeg','image/png','image/webp','application/pdf'].includes(m.attachment.type))item.attachment={name:m.attachment.name,type:m.attachment.type};
    return item;
   });
   return{id:t.id,title:t.title,updated:t.updated,messages};
  });
  const clean={threads:cleanThreads,activeId:typeof w.activeId==='string'&&cleanThreads.some(t=>t.id===w.activeId)?w.activeId:(cleanThreads[0]?.id||''),selectedModel:typeof w.selectedModel==='string'?w.selectedModel.slice(0,256):'',voice:w.voice==='farid'?'farid':'dilara'};
  if(Buffer.byteLength(JSON.stringify(clean),'utf8')>290000)throw new ApiError(413,'حجم تاریخچهٔ رایوا زیاد است؛ چند گفت‌وگوی قدیمی را حذف کن.');
  const old=await db('sc_raiva_workspace','select=revision&user_id='+eq(u.id)+'&limit=1');
  const current=old[0]?.revision||0,revision=b?.revision;
  if(!Number.isInteger(revision)||revision!==current)throw new ApiError(409,'تاریخچهٔ رایوا در دستگاه دیگری تغییر کرده است؛ دوباره همگام‌سازی کن.');
  const timestamp=new Date().toISOString();
  if(old.length){
   const updated=await db('sc_raiva_workspace','user_id='+eq(u.id)+'&revision='+eq(current),'PATCH',{workspace:clean,revision:current+1,updated_at:timestamp});
   if(!updated.length)throw new ApiError(409,'تاریخچهٔ رایوا هم‌زمان در دستگاه دیگری تغییر کرده است.');
   return send(res,200,{ok:true,revision:current+1});
  }
  if(revision!==0)throw new ApiError(409,'نسخهٔ تاریخچهٔ رایوا معتبر نیست.');
  try{await db('sc_raiva_workspace','','POST',{user_id:u.id,workspace:clean,revision:1,updated_at:timestamp});}
  catch(e){if(e.status===409)throw new ApiError(409,'تاریخچهٔ رایوا در دستگاه دیگری ساخته شده است.');throw e;}
  return send(res,200,{ok:true,revision:1});
 }
 if(path==='/account/phone'&&method==='POST'){
  const b=await input(req,4000),phone=normalizePhone(b?.phone);
  if(!phone)throw new ApiError(400,'شماره تلفن معتبر نیست؛ آن را با پیش‌شماره کشور وارد کن.');
  if(typeof b?.password!=='string'||b.password.length<10||b.password.length>128)throw new ApiError(400,'برای ثبت شماره، رمز فعلی حساب را وارد کن.');
  const own=await db('sc_users','select=salt,password_hash&id='+eq(u.id)+'&limit=1');
  const attempt=await passwordHash(b.password,own[0]?.salt||'invalid-user');
  const expected=Buffer.from(own[0]?.password_hash||'00'.repeat(64),'hex');
  if(expected.length!==64||!timingSafeEqual(Buffer.from(attempt,'hex'),expected))throw new ApiError(401,'رمز فعلی درست نیست.');
  const used=await db('sc_users','select=id&phone='+eq(phone)+'&limit=1');
  if(used.some(row=>Number(row.id)!==Number(u.id)))throw new ApiError(409,'این شماره تلفن به حساب دیگری متصل است.');
  await db('sc_users','id='+eq(u.id),'PATCH',{phone},'return=minimal');
  return send(res,200,{ok:true});
 }
 if(path==='/account/progress'&&method==='GET'){const rows=await db('sc_progress','select=progress,revision&user_id='+eq(u.id));return send(res,200,{progress:rows[0]?.progress||null,revision:rows[0]?.revision||0})}
 if(path==='/account/progress'&&method==='PUT'){
  const b=await input(req,500000);const p=b?.progress||b,rev=b?.revision;
  if(!p||p.version!==2||typeof p.name!=='string'||p.name.length>40||!['attempts','completed','notes','quest','observations','saved'].every(k=>Array.isArray(p[k])&&p[k].length<=3000)||!p.rewards||typeof p.rewards!=='object'||!p.settings||typeof p.settings!=='object')throw new ApiError(400,'ساختار کارپوشه معتبر نیست.');
  const old=await db('sc_progress','select=revision&user_id='+eq(u.id));if(!Number.isInteger(rev)||rev!==(old[0]?.revision||0))throw new ApiError(409,'کارپوشه از دستگاه دیگری تغییر کرده است.');
  let updated;if(old.length){updated=await db('sc_progress','user_id='+eq(u.id)+'&revision='+eq(rev),'PATCH',{progress:p,revision:rev+1});if(!updated.length)throw new ApiError(409,'نسخه کارپوشه تغییر کرده است.')}else{try{updated=await db('sc_progress','', 'POST',{user_id:u.id,progress:p,revision:1})}catch(e){if(e.status===409)throw new ApiError(409,'کارپوشه در دستگاه دیگری ثبت شده است.');throw e}}
  return send(res,200,{ok:true,revision:rev+1});
 }
 throw new ApiError(404,'مسیر حساب وجود ندارد.');
}
export async function schoolUsers(req,res,path){const u=await requireUser(req,['admin']);
 if(path==='/school/users'&&req.method==='GET') {const rows=await db('sc_users','select=id,username,name,role,active&order=id.desc&limit=200');return send(res,200,{users:rows,limit:200})}
 const m=path.match(/^\/school\/users\/(\d+)$/);if(!m||req.method!=='PATCH')throw new ApiError(404,'بخش مدیریت پیدا نشد.');const body=await input(req,4000);if(!['student','teacher','admin'].includes(body.role)||typeof body.active!=='boolean')throw new ApiError(400,'نقش یا وضعیت معتبر نیست.');if(Number(m[1])===u.id&&(body.role!=='admin'||!body.active))throw new ApiError(400,'مدیر نمی‌تواند دسترسی خودش را حذف کند.');const rows=await db('sc_users','id='+eq(m[1]),'PATCH',{role:body.role,active:body.active});if(!rows.length)throw new ApiError(404,'حساب یافت نشد.');if(!body.active)await db('sc_sessions','user_id='+eq(m[1]),'DELETE');return send(res,200,{ok:true});
}
