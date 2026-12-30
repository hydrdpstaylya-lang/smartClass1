import {useEffect,useRef,useState} from 'react'
import {Users,Send,PenLine,Trash2,Download,Save,LogOut,RefreshCw} from 'lucide-react'
import {useProgress,addNote} from '../state/store'
import {useAccount} from '../state/account'

export type Stroke={color:string;width:number;points:[number,number][]}
type Room={code:string;role:string}
type Message={id:number|string;name:string;text:string;at:number}
type RoomData={title:string;messages:Message[];board:Stroke[];revision:number}
type ApiError=Error&{status?:number}

export default function Classroom(){
 const progress=useProgress(),account=useAccount()
 const educator=!!account.user&&['teacher','admin'].includes(account.user.role)
 const [session,setSession]=useState<Room|null>(()=>{try{const value=JSON.parse(sessionStorage.getItem('smartclass.room')||'null');return value&&typeof value.code==='string'?{code:value.code,role:String(value.role||'student')}:null}catch{return null}})
 const [data,setData]=useState<RoomData|null>(null)
 const [mode,setMode]=useState<'join'|'create'>('join')
 const [code,setCode]=useState('')
 const [title,setTitle]=useState('کلاس سوم خانم صادقی')
 const [text,setText]=useState('')
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const [strokes,setStrokes]=useState<Stroke[]>([])
 const [dirty,setDirty]=useState(false)
 const [publishing,setPublishing]=useState(false)
 const revision=useRef(0)

 async function call(path:string,body?:unknown,method?:string,signal?:AbortSignal){
  const response=await fetch('/api/rooms'+path,{
   method:method||(body!==undefined?'POST':'GET'),
   credentials:'same-origin',cache:'no-store',signal,
   headers:body!==undefined?{'Content-Type':'application/json'}:{},
   body:body===undefined?undefined:JSON.stringify(body)
  })
  const result=await response.json().catch(()=>({}))
  if(!response.ok){const failure=new Error(result.error||'ارتباط با کلاس برقرار نشد.') as ApiError;failure.status=response.status;throw failure}
  return result
 }
 function clearRoom(message=''){
  sessionStorage.removeItem('smartclass.room')
  setSession(null);setData(null);setDirty(false);setStrokes([]);revision.current=0
  if(message)setError(message)
 }

 useEffect(()=>{
  if(!session||!account.user)return
  let active=true,loading=false
  const controller=new AbortController()
  const poll=async()=>{
   if(loading||document.hidden)return
   loading=true
   try{
    const result=await call('/'+session.code,undefined,'GET',controller.signal)
    if(active){
     setData(result)
     if(!dirty){setStrokes(Array.isArray(result.board)?result.board:[]);revision.current=Number(result.revision)||0}
     setError('')
    }
   }catch(caught){
    const failure=caught as ApiError
    if(active&&failure.name!=='AbortError'){
     if([401,403,404].includes(Number(failure.status)))clearRoom(failure.message)
     else setError(failure.message)
    }
   }finally{loading=false}
  }
  void poll()
  const timer=window.setInterval(()=>void poll(),3500)
  return()=>{active=false;controller.abort();window.clearInterval(timer)}
 },[session?.code,account.user?.id,dirty])

 const connect=async()=>{
  if(!account.user){setError('برای ورود به کلاس ابتدا وارد حساب دانش‌آموزی یا آموزگاری شو.');return}
  if(mode==='create'&&!educator){setError('ساخت کلاس فقط برای آموزگار و مدیر مجاز است.');return}
  setBusy(true);setError('')
  try{
   const result=mode==='join'?await call('/join',{code:code.trim().toUpperCase()}):await call('',{title})
   const next={code:String(result.code),role:String(result.role||'student')}
   sessionStorage.setItem('smartclass.room',JSON.stringify(next))
   setSession(next);setData(null);setDirty(false);setStrokes([]);revision.current=0
  }catch(e){setError((e as Error).message)}
  finally{setBusy(false)}
 }
 const publish=async()=>{
  if(!session)return
  setPublishing(true)
  try{
   const result=await call('/'+session.code+'/board',{strokes,revision:revision.current},'PUT')
   revision.current=Number(result.revision)||revision.current+1
   setDirty(false);setError('تخته برای اعضای کلاس منتشر شد.')
  }catch(e){setError((e as Error).message)}
  finally{setPublishing(false)}
 }
 const sendMessage=async(event:React.FormEvent<HTMLFormElement>)=>{
  event.preventDefault()
  if(!session||!text.trim()||busy)return
  setBusy(true);setError('')
  try{
   await call('/'+session.code+'/messages',{text})
   setText('')
   const fresh=await call('/'+session.code)
   setData(fresh)
   if(!dirty){setStrokes(fresh.board||[]);revision.current=Number(fresh.revision)||0}
  }catch(e){setError((e as Error).message)}
  finally{setBusy(false)}
 }

 return <div className="tool-stack">
  <p className="tool-intro">کلاس مشترک اسمارت‌کلس برای گفت‌وگو، تختهٔ گروهی و همکاری آموزگار و دانش‌آموزان است. برای ورود، باید با حساب خودت وارد شده باشی.</p>
  {!session?<>
   <div className="tabs">
    <button className={mode==='join'?'active':''} onClick={()=>setMode('join')}>ورود با کد کلاس</button>
    {educator&&<button className={mode==='create'?'active':''} onClick={()=>setMode('create')}>ساخت کلاس توسط آموزگار</button>}
   </div>
   <div className="classroom-connect">
    <div className="notice" role="status">{account.user?'حساب فعال: '+account.user.name+' · '+(educator?'آموزگار / مدیر':'دانش‌آموز'):'برای استفاده از کلاس زنده ابتدا وارد حساب شو.'}</div>
    {mode==='join'?<label className="field">کد دعوت کلاس
     <input value={code} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,16))} dir="ltr" maxLength={16} placeholder="کد را از آموزگار بگیر"/>
    </label>:<label className="field">عنوان کلاس
     <input value={title} onChange={e=>setTitle(e.target.value)} maxLength={80}/>
    </label>}
    <button className="primary" disabled={busy||!account.user||(mode==='join'?!/^[A-Z0-9]{8,16}$/.test(code):!title.trim()||!educator)} onClick={()=>void connect()}>
     <Users size={17}/>{busy?'در حال اتصال…':mode==='join'?'ورود به کلاس':'ساخت کلاس و دریافت کد دعوت'}
    </button>
   </div>
   <p className="microcopy">کد دعوت را فقط با اعضای موردنظر کلاس به اشتراک بگذار. کلاس‌های غیرفعال پس از ۳۰ روز منقضی می‌شوند.</p>
  </>:<>
   <div className="room-banner">
    <div><Users size={23}/><div><b>{data?.title||'کلاس زنده'}</b><p>کد دعوت: <b dir="ltr">{session.code}</b> · {session.role==='teacher'?'آموزگار':'دانش‌آموز'}</p></div></div>
    <button className="text-button" onClick={()=>clearRoom()}><LogOut size={16}/>خروج از کلاس</button>
   </div>
   <div className="classroom-messages" aria-live="polite">
    {!data?.messages?.length&&<p className="empty-state">اولین پیام کلاس را ارسال کن.</p>}
    {data?.messages?.map(message=><article key={message.id}>
     <b>{message.name}<time>{new Date(message.at).toLocaleTimeString('fa-IR',{hour:'2-digit',minute:'2-digit'})}</time></b>
     <p>{message.text}</p>
     {(session.role==='teacher'||account.user?.role==='admin')&&<button className="icon-button" aria-label="حذف پیام کلاس" onClick={async()=>{try{await call('/'+session.code+'/messages/'+message.id,undefined,'DELETE');setData(current=>current?{...current,messages:current.messages.filter(item=>item.id!==message.id)}:current)}catch(e){setError((e as Error).message)}}}><Trash2 size={14}/></button>}
    </article>)}
   </div>
   <form className="inline-form" onSubmit={sendMessage}>
    <input value={text} onChange={e=>setText(e.target.value)} maxLength={1000} placeholder="یک سؤال یا کشف برای کلاس…" aria-label="پیام کلاس"/>
    <button className="primary" disabled={busy||!text.trim()}><Send size={17}/>ارسال</button>
   </form>
  </>}
  <div className="section-title"><div><h3><PenLine size={18}/>تختهٔ {session?'مشترک':'شخصی'}</h3><p>{session?'تغییرات تخته را برای اعضای کلاس منتشر کن.':'با ماوس، قلم یا انگشت روی تخته بنویس.'}</p></div>
   {session&&<button className="secondary" disabled={!dirty||publishing} onClick={()=>void publish()}><RefreshCw size={16}/>{publishing?'در حال انتشار…':'نشر تغییرات تخته'}</button>}
  </div>
  <Whiteboard strokes={strokes} onChange={value=>{setStrokes(value);setDirty(true)}}/>
  <div className="button-row">
   <button className="secondary" onClick={()=>{addNote('تختهٔ من',JSON.stringify(strokes),'تخته');setError('تخته در کارپوشه ذخیره شد.')}}><Save size={16}/>ذخیره در کارپوشه</button>
   <button className="text-button" onClick={()=>{if(data){setStrokes(data.board);revision.current=data.revision;setDirty(false)}}} disabled={!session}>دریافت دوبارهٔ تختهٔ کلاس</button>
  </div>
  {error&&<p className="notice" role="status">{error}</p>}
 </div>
}

function Whiteboard({strokes,onChange}:{strokes:Stroke[];onChange:(value:Stroke[])=>void}){
 const canvas=useRef<HTMLCanvasElement>(null),drawing=useRef<Stroke|null>(null),[color,setColor]=useState('#218a74'),[width,setWidth]=useState(3)
 const all=useRef(strokes);all.current=strokes
 const draw=(data:Stroke[])=>{
  const ctx=canvas.current?.getContext('2d');if(!ctx)return
  ctx.clearRect(0,0,900,500);ctx.fillStyle='white';ctx.fillRect(0,0,900,500)
  for(const stroke of data){
   if(!stroke.points.length)continue
   ctx.beginPath();ctx.strokeStyle=stroke.color;ctx.fillStyle=stroke.color;ctx.lineWidth=stroke.width;ctx.lineCap='round';ctx.lineJoin='round'
   const [x,y]=stroke.points[0];ctx.moveTo(x*900,y*500)
   for(const [px,py]of stroke.points.slice(1))ctx.lineTo(px*900,py*500)
   if(stroke.points.length===1){ctx.arc(x*900,y*500,stroke.width/2,0,Math.PI*2);ctx.fill()}
   ctx.stroke()
  }
 }
 useEffect(()=>draw(strokes),[strokes])
 const point=(event:React.PointerEvent<HTMLCanvasElement>):[number,number]=>{const rect=event.currentTarget.getBoundingClientRect();return[Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width)),Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height))]}
 const finish=()=>{if(drawing.current){onChange([...all.current,drawing.current].slice(-150));drawing.current=null}}
 return <>
  <div className="board-tools">
   {['#218a74','#253c58','#e49b4a','#de6e78'].map(value=><button key={value} className={color===value?'chosen':''} style={{background:value}} aria-label={'رنگ '+value} onClick={()=>setColor(value)}/>)}
   <label>ضخامت <input type="range" min="1" max="12" value={width} onChange={event=>setWidth(+event.target.value)}/></label>
   <button className="text-button" onClick={()=>onChange(strokes.slice(0,-1))}>برگشت</button>
   <button className="icon-button" onClick={()=>onChange([])} aria-label="پاک کردن تخته"><Trash2 size={17}/></button>
   <button className="icon-button" onClick={()=>{const element=canvas.current;if(!element)return;const a=document.createElement('a');a.href=element.toDataURL('image/png');a.download='smartclass-whiteboard.png';a.click()}} aria-label="دریافت عکس تخته"><Download size={17}/></button>
  </div>
  <canvas className="whiteboard" ref={canvas} width="900" height="500" aria-label="تختهٔ نقاشی" onPointerDown={event=>{event.currentTarget.setPointerCapture(event.pointerId);drawing.current={color,width,points:[point(event)]};draw([...strokes,drawing.current])}} onPointerMove={event=>{if(!drawing.current)return;if(drawing.current.points.length<800)drawing.current.points.push(point(event));draw([...all.current,drawing.current])}} onPointerUp={finish} onPointerCancel={finish}/>
 </>
}
