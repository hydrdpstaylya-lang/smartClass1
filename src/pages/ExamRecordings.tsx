import {useCallback,useEffect,useState} from 'react'
import {AlertCircle,CalendarClock,Film,HardDrive,RefreshCw,ShieldCheck,Video} from 'lucide-react'
import {useAccount} from '../state/account'

type Recording={
 id:string
 examTitle:string
 examCode:string
 studentName:string
 className:string
 status:'pending'|'uploading'|'ready'|'failed'
 mimeType:string
 sizeBytes:number
 durationSeconds:number|null
 createdAt:number
}
const fa=(value:number)=>Number(value||0).toLocaleString('fa-IR')
const dateLabel=(value:number)=>value?new Date(value).toLocaleString('fa-IR'):'—'
const sizeLabel=(value:number)=>{
 if(!value)return 'حجم ثبت نشده'
 if(value<1024*1024)return fa(Math.max(1,Math.round(value/1024)))+' کیلوبایت'
 return (value/1024/1024).toLocaleString('fa-IR',{maximumFractionDigits:1})+' مگابایت'
}
const statusLabel:Record<Recording['status'],string>={
 pending:'در انتظار دریافت فایل',
 uploading:'در حال بارگذاری',
 ready:'فایل ثبت شده',
 failed:'بارگذاری ناموفق'
}
export default function ExamRecordings(){
 const account=useAccount()
 const [items,setItems]=useState<Recording[]>([])
 const [loading,setLoading]=useState(true)
 const [error,setError]=useState('')
 const [reload,setReload]=useState(0)
 const educator=!!account.user&&['teacher','admin'].includes(account.user.role)
 const load=useCallback(async(signal:AbortSignal)=>{
  if(!educator)return
  setLoading(true);setError('')
  try{
   const response=await fetch('/api/exam-recordings',{method:'GET',credentials:'same-origin',cache:'no-store',signal})
   const data=await response.json().catch(()=>({}))
   if(!response.ok)throw new Error(data.error||'فهرست ویدئوهای آزمون دریافت نشد.')
   setItems(Array.isArray(data.recordings)?data.recordings:[])
  }catch(reason){
   if(signal.aborted)return
   setError(reason instanceof Error?reason.message:'ارتباط با آرشیو ویدئو برقرار نشد.')
  }finally{if(!signal.aborted)setLoading(false)}
 },[educator])
 useEffect(()=>{
  const controller=new AbortController()
  void load(controller.signal)
  return()=>controller.abort()
 },[load,reload])
 if(!educator)return <section className="recordings-page"><div className="panel recordings-denied"><ShieldCheck size={30}/><h1>دسترسی آموزگار لازم است.</h1><p>آرشیو ویدئوهای آزمون فقط برای حساب معلم و مدیر مدرسه فعال است.</p></div></section>
 return <section className="recordings-page" aria-labelledby="recordings-title">
  <header className="recordings-heading">
   <div>
    <span className="eyebrow"><ShieldCheck size={14}/> آرشیو خصوصی مدرسه</span>
    <h1 id="recordings-title">ویدئوهای آزمون</h1>
    <p>فهرست ضبط‌های مربوط به آزمون‌های مجاز؛ دسترسی این صفحه برای مدیر و آموزگار محدود شده است.</p>
   </div>
   <button className="secondary recordings-refresh" type="button" onClick={()=>setReload(value=>value+1)} disabled={loading}>
    <RefreshCw size={16}/> تازه‌سازی
   </button>
  </header>
  <div className="recordings-security panel">
   <span className="recordings-security-icon"><ShieldCheck size={22}/></span>
   <div>
    <b>دسترسی محدود و خصوصی</b>
    <p>دانش‌آموزان این بخش را در منو نمی‌بینند و سرور نیز نقش حساب را دوباره بررسی می‌کند. فایل‌ها باید فقط پس از اطلاع و اجازهٔ روشن دانش‌آموز و تأییدهای لازم مدرسه ثبت شوند.</p>
   </div>
  </div>
  <div className="recordings-stats">
   <article className="panel"><Video size={20}/><div><b>{fa(items.length)}</b><small>جلسهٔ ثبت‌شده</small></div></article>
   <article className="panel"><HardDrive size={20}/><div><b>{fa(items.reduce((sum,item)=>sum+Number(item.sizeBytes||0),0))}</b><small>مجموع بایت‌های ثبت‌شده</small></div></article>
  </div>
  {error&&<div className="notice recordings-error" role="alert"><AlertCircle size={17}/><span>{error}</span></div>}
  {loading?<div className="panel recordings-empty"><span className="recordings-spinner"/><b>در حال دریافت فهرست ویدئوها…</b></div>:
   items.length===0?<div className="panel recordings-empty">
    <span className="recordings-empty-icon"><Film size={31}/></span>
    <h2>هنوز ویدئویی ثبت نشده است.</h2>
    <p>پس از پیاده‌سازی ضبط آزمون و اتصال امن فضای ذخیره‌سازی، فایل‌های مجاز در همین بخش نمایش داده می‌شوند.</p>
    <small><CalendarClock size={14}/> آرشیو هنوز خالی است؛ این صفحه به‌تنهایی ضبطی انجام نمی‌دهد.</small>
   </div>:
   <div className="recordings-list">
    {items.map(item=><article className="panel recording-card" key={item.id}>
     <span className="recording-card-icon"><Film size={22}/></span>
     <div className="recording-card-main">
      <b>{item.examTitle||'آزمون بدون عنوان'}</b>
      <span>{item.studentName||'دانش‌آموز'}{item.className?' · '+item.className:''}</span>
      <small><CalendarClock size={13}/>{dateLabel(item.createdAt)} · {sizeLabel(item.sizeBytes)}</small>
     </div>
     <div className="recording-card-status">
      <span className={'recording-status '+(item.status==='ready'?'ready':item.status==='failed'?'failed':'pending')}>{statusLabel[item.status]||'وضعیت نامشخص'}</span>
      <small>کد آزمون: <b dir="ltr">{item.examCode||'—'}</b></small>
     </div>
    </article>)}
   </div>
  }
  <p className="recordings-footnote">این نسخه فقط فهرست امن آرشیو را آماده می‌کند. پخش و دریافت فایل زمانی فعال می‌شود که سامانهٔ ضبط و بارگذاری واقعی تکمیل و آزمایش شود.</p>
 </section>
}
