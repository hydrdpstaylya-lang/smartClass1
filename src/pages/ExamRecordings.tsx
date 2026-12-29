import {useCallback,useEffect,useState} from 'react'
import {AlertCircle,CalendarClock,Film,HardDrive,Play,RefreshCw,ShieldCheck,Trash2,Video,X} from 'lucide-react'
import {useAccount} from '../state/account'

type Recording={
 id:string
 examTitle:string
 examCode:string
 studentName:string
 className:string
 status:'pending'|'uploading'|'ready'|'failed'|'deleted'
 mimeType:string
 sizeBytes:number
 durationSeconds:number|null
 createdAt:number
 isDemo?:boolean
 consentScope?:string
 consentAt?:number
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
 failed:'بارگذاری ناموفق',
 deleted:'حذف شده'
}
export default function ExamRecordings(){
 const account=useAccount()
 const [items,setItems]=useState<Recording[]>([])
 const [loading,setLoading]=useState(true)
 const [error,setError]=useState('')
 const [reload,setReload]=useState(0)
 const [playing,setPlaying]=useState<{id:string;title:string;url:string;demo:boolean}|null>(null)
 const [busyId,setBusyId]=useState('')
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
 const openVideo=async(item:Recording)=>{
  setError('')
  if(item.isDemo){
   setPlaying({id:item.id,title:item.examTitle,url:'',demo:true})
   return
  }
  setBusyId(item.id)
  try{
   const response=await fetch('/api/exam-recordings/'+encodeURIComponent(item.id)+'/play-url',{method:'GET',credentials:'same-origin',cache:'no-store'})
   const data=await response.json().catch(()=>({}))
   if(!response.ok)throw new Error(data.error||'لینک موقت پخش ویدئو دریافت نشد.')
   if(typeof data.url!=='string'||!data.url.startsWith('https://'))throw new Error('لینک امن پخش ویدئو معتبر نیست.')
   setPlaying({id:item.id,title:item.examTitle,url:data.url,demo:false})
  }catch(reason){setError(reason instanceof Error?reason.message:'پخش ویدئو انجام نشد.')}
  finally{setBusyId('')}
 }
 const removeVideo=async(item:Recording)=>{
  if(item.isDemo||busyId)return
  if(!window.confirm('این ویدئوی آزمون از آرشیو خصوصی حذف شود؟ این کار برگشت‌پذیر نیست.'))return
  setBusyId(item.id);setError('')
  try{
   const response=await fetch('/api/exam-recordings/'+encodeURIComponent(item.id),{method:'DELETE',credentials:'same-origin',cache:'no-store'})
   const data=await response.json().catch(()=>({}))
   if(!response.ok)throw new Error(data.error||'حذف ویدئو انجام نشد.')
   setItems(current=>current.filter(row=>row.id!==item.id))
   if(playing?.id===item.id)setPlaying(null)
  }catch(reason){setError(reason instanceof Error?reason.message:'حذف ویدئو انجام نشد.')}
  finally{setBusyId('')}
 }
 const realCount=items.filter(item=>!item.isDemo).length
 const totalBytes=items.filter(item=>!item.isDemo).reduce((sum,item)=>sum+Number(item.sizeBytes||0),0)
 return <section className="recordings-page" aria-labelledby="recordings-title">
  <header className="recordings-heading">
   <div>
    <span className="eyebrow"><ShieldCheck size={14}/> آرشیو خصوصی مدرسه</span>
    <h1 id="recordings-title">ویدئوهای آزمون</h1>
    <p>معلم فقط ویدئوهای آزمون‌های خودش را می‌بیند؛ مدیر به آرشیو کلی مدرسه دسترسی دارد.</p>
   </div>
   <button className="secondary recordings-refresh" type="button" onClick={()=>setReload(value=>value+1)} disabled={loading}>
    <RefreshCw size={16}/> تازه‌سازی
   </button>
  </header>
  <div className="recordings-security panel">
   <span className="recordings-security-icon"><ShieldCheck size={22}/></span>
   <div>
    <b>دسترسی محدود و خصوصی</b>
    <p>فایل‌های واقعی در bucket خصوصی Supabase ذخیره می‌شوند. پخش از طریق لینک امضاشدهٔ کوتاه‌عمر انجام می‌شود؛ مسیر ذخیره‌سازی در مرورگر نمایش داده نمی‌شود.</p>
   </div>
  </div>
  <div className="recordings-stats">
   <article className="panel"><Video size={20}/><div><b>{fa(realCount)}</b><small>ویدئوی واقعی ثبت‌شده</small></div></article>
   <article className="panel"><HardDrive size={20}/><div><b>{sizeLabel(totalBytes)}</b><small>حجم فایل‌های واقعی</small></div></article>
  </div>
  {error&&<div className="notice recordings-error" role="alert"><AlertCircle size={17}/><span>{error}</span></div>}
  {playing&&<section className="panel recordings-player">
   <header><div><b>{playing.title}</b><small>{playing.demo?'نمونهٔ ساختگی برای آزمایش پخش':'لینک پخش خصوصی و موقت'}</small></div><button type="button" className="icon-button" onClick={()=>setPlaying(null)} aria-label="بستن پخش"><X size={18}/></button></header>
   {playing.demo?<div className="recordings-demo-player" role="img" aria-label="پیش‌نمایش متحرک ساختگی، دادهٔ واقعی دانش‌آموز ندارد">
    <span className="recordings-demo-kicker">SMARTCLASS · EXAM SHIELD</span>
    <div className="recordings-demo-orbit"><i/><i/><i/></div>
    <div className="recordings-demo-center"><b>TEST VIDEO</b><strong>DEMO ONLY</strong><small>NOT A STUDENT RECORDING</small></div>
    <div className="recordings-demo-timeline"><i/></div>
    <span className="recordings-demo-watermark">SAMPLE PREVIEW</span>
   </div>:<video key={playing.url} src={playing.url} controls playsInline preload="metadata"/>}
   {playing.demo&&<p className="recordings-demo-disclaimer">این کلیپ صرفاً ساختگی و آزمایشی است؛ هیچ دانش‌آموز یا دادهٔ واقعی در آن وجود ندارد.</p>}
   {!playing.demo&&<p className="recordings-footnote">لینک پخش پس از مدت کوتاهی منقضی می‌شود؛ برای پخش دوباره، ویدئو را دوباره از فهرست باز کن.</p>}
  </section>}
  {loading?<div className="panel recordings-empty"><span className="recordings-spinner"/><b>در حال دریافت فهرست ویدئوها…</b></div>:
   items.length===0?<div className="panel recordings-empty">
    <span className="recordings-empty-icon"><Film size={31}/></span>
    <h2>هنوز ویدئویی ثبت نشده است.</h2>
    <p>پس از فعال‌سازی ضبط در یک آزمون و تأیید دانش‌آموز، ویدئوهای واقعی در این فهرست دیده می‌شوند.</p>
   </div>:
   <div className="recordings-list">
    {items.map(item=><article className="panel recording-card" key={item.id}>
     <span className="recording-card-icon"><Film size={22}/></span>
     <div className="recording-card-main">
      <b>{item.examTitle||'آزمون بدون عنوان'}</b>
      <span>{item.studentName||'دانش‌آموز'}{item.className?' · '+item.className:''}</span>
      <small><CalendarClock size={13}/>{dateLabel(item.createdAt)} · {sizeLabel(item.sizeBytes)}{item.durationSeconds?' · '+fa(item.durationSeconds)+' ثانیه':''}</small>
      {item.consentScope&&<small>محدودهٔ اجازه: {item.consentScope==='screen_and_system_audio'?'صفحه و صدای سیستم':'فقط صفحه'}</small>}
      {item.isDemo&&<span className="recording-demo-tag">نمونهٔ ساختگی — دادهٔ واقعی نیست</span>}
     </div>
     <div className="recording-card-status">
      <span className={'recording-status '+(item.status==='ready'?'ready':item.status==='failed'?'failed':'pending')}>{item.isDemo?'ویدئوی نمونه':statusLabel[item.status]||'وضعیت نامشخص'}</span>
      <small>کد آزمون: <b dir="ltr">{item.examCode||'—'}</b></small>
      <div className="recording-card-actions">
       <button className="button small primary" type="button" disabled={busyId===item.id||item.status!=='ready'} onClick={()=>void openVideo(item)}><Play size={14}/>{busyId===item.id?'در حال بازکردن…':'پخش'}</button>
       {!item.isDemo&&<button className="button small danger" type="button" disabled={!!busyId} onClick={()=>void removeVideo(item)}><Trash2 size={14}/>حذف</button>}
      </div>
     </div>
    </article>)}
   </div>
  }
  <p className="recordings-footnote">ضبط فقط با اجازهٔ آشکار دانش‌آموز و پنجرهٔ رسمی سیستم‌عامل انجام می‌شود. گزارش یا ویدئو به‌تنهایی اثبات تقلب نیست؛ بازبینی انسانی لازم است.</p>
 </section>
}
