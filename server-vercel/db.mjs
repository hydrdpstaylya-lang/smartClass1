import {randomBytes,createHash,scrypt as callbackScrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(callbackScrypt);
export class ApiError extends Error{constructor(status,message){super(message);this.status=status}}
export const hash=value=>createHash('sha256').update(String(value)).digest('hex');
export function secretMatch(a,b){return !!b && timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)))}
export async function passwordHash(password,salt){return (await scrypt(password,salt,64)).toString('hex')}
export const randomToken=(len=24)=>randomBytes(len).toString('base64url');
export const ready=()=>!!(process.env.SUPABASE_URL&&process.env.SUPABASE_SERVICE_ROLE_KEY);
export async function db(table,params='',method='GET',body=undefined,prefer='return=representation'){
 if(!ready())throw new ApiError(503,'پایگاه داده هنوز متصل نشده است. SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY را در تنظیمات Vercel قرار بده.');
 let base=String(process.env.SUPABASE_URL).trim();
 while(base.endsWith('/'))base=base.slice(0,-1);
 let parsed;try{parsed=new URL(base)}catch{parsed=null}
 if(!parsed||parsed.protocol!=='https:'||!parsed.hostname.endsWith('.supabase.co')||parsed.hostname==='supabase.co'||parsed.pathname!=='/'||parsed.search||parsed.hash)throw new ApiError(503,'نشانی Supabase معتبر نیست.');
 const url=base+'/rest/v1/'+table+(params?'?'+params:'');
 const apiKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
 // New sb_secret_ keys are opaque keys, not JWTs: send them only via apikey.
 // Legacy service_role keys are JWTs and remain compatible with both headers.
 const authHeaders=apiKey.startsWith('sb_secret_')?{apikey:apiKey}:{apikey:apiKey,Authorization:'Bearer '+apiKey};
 let response;try{response=await fetch(url,{method,headers:{...authHeaders,Accept:'application/json',...(body!==undefined?{'Content-Type':'application/json'}:{}),Prefer:prefer},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(12000),cache:'no-store'})}catch{throw new ApiError(503,'پایگاه داده پاسخ نداد.');}
 if(!response.ok){const info=await response.json().catch(()=>({}));if(info.code==='23505')throw new ApiError(409,'این نام کاربری یا شناسه تکراری است.');if(info.code==='42P01')throw new ApiError(503,'جدول‌های Supabase ساخته نشده‌اند. ابتدا database/setup.sql را اجرا کن.');throw new ApiError(503,'خطای ارتباط با پایگاه داده ('+response.status+').')}
 if(response.status===204||prefer==='return=minimal')return [];
 return await response.json().catch(()=>[]);
}
function supabaseBase(){
 let base=String(process.env.SUPABASE_URL||'').trim();
 while(base.endsWith('/'))base=base.slice(0,-1);
 let parsed;try{parsed=new URL(base)}catch{parsed=null}
 if(!parsed||parsed.protocol!=='https:'||!parsed.hostname.endsWith('.supabase.co')||parsed.hostname==='supabase.co'||parsed.pathname!=='/'||parsed.search||parsed.hash)throw new ApiError(503,'نشانی Supabase معتبر نیست.');
 return base;
}
function serviceHeaders(){
 if(!ready())throw new ApiError(503,'اتصال پایگاه داده آماده نیست.');
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 return key.startsWith('sb_secret_')?{apikey:key}:{apikey:key,Authorization:'Bearer '+key};
}
const storagePath=path=>String(path).split('/').map(part=>encodeURIComponent(part)).join('/');
function storageUrl(value,fallback){
 const base=supabaseBase(),candidate=String(value||fallback||'');
 if(/^https:\/\//i.test(candidate))return candidate;
 const path=candidate.startsWith('/storage/v1/')?candidate:candidate.startsWith('/')?'/storage/v1'+candidate:'/storage/v1/'+candidate;
 return base+path;
}
export async function storageRequest(path,{method='POST',body}={}){
 const url=supabaseBase()+'/storage/v1/'+String(path).replace(/^\/+/, '');
 let response;
 try{response=await fetch(url,{method,headers:{...serviceHeaders(),Accept:'application/json',...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(20000)});}
 catch{throw new ApiError(503,'ارتباط با فضای خصوصی ویدئو برقرار نشد.');}
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new ApiError(response.status===404?404:502,'عملیات فضای ویدئو انجام نشد ('+response.status+').');
 return data;
}
export async function createRecordingUploadUrl(path){
 const encoded=storagePath(path);
 const data=await storageRequest('object/upload/sign/exam-recordings/'+encoded,{method:'POST'});
 if(data.token){
  return storageUrl('object/upload/sign/exam-recordings/'+encoded+'?token='+encodeURIComponent(data.token));
 }
 const candidate=data.signedUrl||data.signedURL||data.url;
 if(!candidate)throw new ApiError(502,'نشانی بارگذاری امضاشده دریافت نشد.');
 return storageUrl(candidate);
}
export async function createRecordingUploadSession(path){
 const encoded=storagePath(path);
 const data=await storageRequest('object/upload/sign/exam-recordings/'+encoded,{method:'POST'});
 if(typeof data.token!=='string'||!data.token)throw new ApiError(502,'نشانهٔ امن بارگذاری تکه‌ای دریافت نشد.');
 const ref=new URL(supabaseBase()).hostname.split('.')[0];
 return{
  endpoint:`https://${ref}.storage.supabase.co/storage/v1/upload/resumable`,
  token:data.token
 };
}
export async function createRecordingDownloadUrl(path,expiresIn=600){
 const encoded=storagePath(path);
 const data=await storageRequest('object/sign/exam-recordings/'+encoded,{method:'POST',body:{expiresIn}});
 const value=data.signedURL||data.signedUrl||data.url;
 if(!value)throw new ApiError(502,'لینک موقت پخش ویدئو ساخته نشد.');
 return storageUrl(value);
}
export async function deleteRecordingObject(path){
 const clean=String(path||'').replace(/^\/+/, '');
 if(!clean||clean.split('/').some(part=>!part||part==='..'))throw new ApiError(400,'مسیر فایل ضبط معتبر نیست.');
 await storageRequest('object/exam-recordings',{method:'DELETE',body:{prefixes:[clean]}});
}
export const eq=value=>'eq.'+encodeURIComponent(String(value));
export function cookieSession(req){const raw=String(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('sc_session='));return raw?.slice('sc_session='.length)||''}
export async function currentUser(req){const raw=cookieSession(req);if(!raw||raw.length>200)return null;const sessions=await db('sc_sessions','select=user_id,expires&token_hash='+eq(hash(raw))+'&limit=1');if(!sessions[0]||sessions[0].expires<Date.now())return null;const users=await db('sc_users','select=id,username,name,role,active&id='+eq(sessions[0].user_id)+'&limit=1');return users[0]?.active?{id:users[0].id,username:users[0].username,name:users[0].name,role:users[0].role}:null}
export async function requireUser(req,roles){const u=await currentUser(req);if(!u)throw new ApiError(401,'ابتدا وارد حساب کاربری شو.');if(roles&&!roles.includes(u.role))throw new ApiError(403,'دسترسی کافی نداری.');return u}
export function setSessionCookie(res,raw,age){res.setHeader('Set-Cookie',`sc_session=${raw}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${age}`)}
export async function input(req,limit=100000){const length=Number(req.headers['content-length']||0);if(length>limit)throw new ApiError(413,'اندازه درخواست بیش از حد است.');if(req.body&&typeof req.body==='object')return req.body;let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>limit)throw new ApiError(413,'اندازه درخواست بیش از حد است.');chunks.push(chunk)}try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new ApiError(400,'درخواست JSON معتبر نیست.')}}
export function send(res,status,data){res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(data))}
