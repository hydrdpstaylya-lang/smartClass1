import {randomBytes} from 'node:crypto';
import {ApiError,db,eq,requireUser,input,send} from './db.mjs';

const fail=(status,message)=>{throw new ApiError(status,message)};
const now=()=>Date.now();
const codePattern=/^[A-Z0-9]{8,16}$/;
const inList=ids=>'in.('+ids.map(value=>encodeURIComponent(String(value))).join(',')+')';
const cleanText=(value,max,label)=>{
 if(typeof value!=='string')fail(400,label+' معتبر نیست.');
 const text=value.trim();
 if(!text||text.length>max)fail(400,label+' باید بین ۱ تا '+max+' نویسه باشد.');
 return text;
};
async function roomAndMember(code,user){
 if(!codePattern.test(code))fail(400,'کد کلاس معتبر نیست.');
 const rows=await db('sc_live_rooms','select=code,title,owner,created,expires,active&code='+eq(code)+'&limit=1');
 const room=rows[0];
 if(!room||!room.active||Number(room.expires)<=now())fail(404,'کلاس پیدا نشد یا مهلت آن پایان یافته است.');
 const members=await db('sc_live_room_members','select=room_code,user_id,role,joined&room_code='+eq(code)+'&user_id='+eq(user.id)+'&limit=1');
 if(!members[0])fail(403,'برای ورود به این کلاس باید کد دعوت را از آموزگار بگیری.');
 return {room,member:members[0]};
}
function validateStrokes(value){
 if(!Array.isArray(value)||value.length>150)fail(400,'تخته بیش از اندازه بزرگ است.');
 return value.map(stroke=>{
  if(!stroke||typeof stroke!=='object'||Array.isArray(stroke))fail(400,'ساختار تخته معتبر نیست.');
  const color=typeof stroke.color==='string'&&/^#[0-9a-f]{6}$/i.test(stroke.color)?stroke.color:'#218a74';
  const width=Math.max(1,Math.min(12,Number(stroke.width)||3));
  if(!Array.isArray(stroke.points)||stroke.points.length<1||stroke.points.length>800)fail(400,'مسیر نوشتن روی تخته معتبر نیست.');
  const points=stroke.points.map(point=>{
   if(!Array.isArray(point)||point.length!==2)fail(400,'نقطهٔ تخته معتبر نیست.');
   const x=Number(point[0]),y=Number(point[1]);
   if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>1||y<0||y>1)fail(400,'مختصات تخته معتبر نیست.');
   return [x,y];
  });
  return {color,width,points};
 });
}
async function createRoom(req,res,user){
 if(!['teacher','admin'].includes(user.role))fail(403,'ساخت کلاس زنده فقط برای آموزگار و مدیر مجاز است.');
 const body=await input(req,6000),title=cleanText(body.title,80,'عنوان کلاس');
 const owned=await db('sc_live_rooms','select=code&owner='+eq(user.id)+'&active=is.true&limit=20');
 if(owned.length>=20)fail(429,'تعداد کلاس‌های فعال این حساب به سقف مجاز رسیده است.');
 let code='',created=false;
 for(let i=0;i<4;i++){
  const candidate=randomBytes(6).toString('hex').toUpperCase();
  const exists=await db('sc_live_rooms','select=code&code='+eq(candidate)+'&limit=1');
  if(exists.length)continue;
  try{
   await db('sc_live_rooms','','POST',{code:candidate,title,owner:user.id,created:now(),expires:now()+30*86400000,active:true});
   code=candidate;created=true;break;
  }catch(error){if(error.status!==409)throw error}
 }
 if(!created)fail(503,'ساخت کد یکتای کلاس انجام نشد؛ دوباره تلاش کن.');
 const timestamp=now();
 await db('sc_live_room_members','','POST',{room_code:code,user_id:user.id,role:'teacher',joined:timestamp});
 await db('sc_live_room_boards','','POST',{room_code:code,revision:0,strokes:[],updated:timestamp});
 return send(res,201,{code,role:'teacher',title});
}
async function joinRoom(req,res,user){
 const body=await input(req,3000),code=String(body.code||'').trim().toUpperCase();
 if(!codePattern.test(code))fail(400,'کد دعوت باید ۸ تا ۱۶ حرف یا عدد باشد.');
 const rows=await db('sc_live_rooms','select=code,title,owner,expires,active&code='+eq(code)+'&limit=1');
 const room=rows[0];
 if(!room||!room.active||Number(room.expires)<=now())fail(404,'کلاس پیدا نشد یا مهلت آن پایان یافته است.');
 const existing=await db('sc_live_room_members','select=room_code,user_id,role&room_code='+eq(code)+'&user_id='+eq(user.id)+'&limit=1');
 if(!existing.length){
  const count=await db('sc_live_room_members','select=user_id&room_code='+eq(code)+'&limit=60');
  if(count.length>=60)fail(429,'ظرفیت ۶۰ عضو این کلاس تکمیل شده است.');
  const role=['teacher','admin'].includes(user.role)&&Number(room.owner)===Number(user.id)?'teacher':'student';
  await db('sc_live_room_members','','POST',{room_code:code,user_id:user.id,role,joined:now()});
 }
 const member=existing[0];
 return send(res,200,{code,role:member?.role||(['teacher','admin'].includes(user.role)&&Number(room.owner)===Number(user.id)?'teacher':'student'),title:room.title});
}
async function readRoom(req,res,code,user){
 const {room,member}=await roomAndMember(code,user);
 const [messages,board]=await Promise.all([
  db('sc_live_room_messages','select=id,room_code,sender,body,created&room_code='+eq(code)+'&order=id.desc&limit=100'),
  db('sc_live_room_boards','select=revision,strokes&room_code='+eq(code)+'&limit=1')
 ]);
 const ids=[...new Set(messages.map(message=>message.sender))];
 const people=ids.length?await db('sc_users','select=id,name&id='+inList(ids)+'&limit=100'):[];
 const names=new Map(people.map(person=>[String(person.id),person.name]));
 const ordered=messages.reverse().map(message=>({
  id:message.id,name:names.get(String(message.sender))||'عضو کلاس',
  text:message.body,at:Number(message.created)
 }));
 return send(res,200,{title:room.title,code,role:member.role,messages:ordered,board:board[0]?.strokes||[],revision:Number(board[0]?.revision)||0});
}
async function postMessage(req,res,code,user){
 await roomAndMember(code,user);
 const body=await input(req,5000),text=cleanText(body.text,1000,'پیام');
 const result=await db('sc_live_room_messages','','POST',{room_code:code,sender:user.id,body:text,created:now()});
 const row=result[0];
 return send(res,201,{ok:true,message:{id:row.id,text:row.body,at:row.created}});
}
async function deleteMessage(req,res,code,id,user){
 const {room}=await roomAndMember(code,user);
 if(Number(room.owner)!==Number(user.id)&&user.role!=='admin')fail(403,'حذف پیام فقط برای آموزگار کلاس یا مدیر مجاز است.');
 const rows=await db('sc_live_room_messages','select=id&room_code='+eq(code)+'&id='+eq(id)+'&limit=1');
 if(!rows.length)fail(404,'پیام پیدا نشد.');
 await db('sc_live_room_messages','room_code='+eq(code)+'&id='+eq(id),'DELETE',undefined,'return=minimal');
 return send(res,200,{ok:true});
}
async function saveBoard(req,res,code,user){
 await roomAndMember(code,user);
 const body=await input(req,320000),strokes=validateStrokes(body.strokes);
 const revision=Number(body.revision);
 if(!Number.isSafeInteger(revision)||revision<0)fail(400,'نسخهٔ تخته معتبر نیست.');
 const updated=await db('sc_live_room_boards','room_code='+eq(code)+'&revision='+eq(revision),'PATCH',{strokes,revision:revision+1,updated:now()});
 if(!updated.length)fail(409,'تخته هم‌زمان تغییر کرده است؛ نسخهٔ تازه را دریافت کن.');
 return send(res,200,{ok:true,revision:revision+1});
}
export async function classrooms(req,res,path){
 const user=await requireUser(req);
 if(path==='/rooms'&&req.method==='POST')return createRoom(req,res,user);
 if(path==='/rooms/join'&&req.method==='POST')return joinRoom(req,res,user);
 let match=path.match(/^\/rooms\/([A-Z0-9]{8,16})$/);
 if(match&&req.method==='GET')return readRoom(req,res,match[1],user);
 match=path.match(/^\/rooms\/([A-Z0-9]{8,16})\/messages$/);
 if(match&&req.method==='POST')return postMessage(req,res,match[1],user);
 match=path.match(/^\/rooms\/([A-Z0-9]{8,16})\/messages\/(\d+)$/);
 if(match&&req.method==='DELETE')return deleteMessage(req,res,match[1],match[2],user);
 match=path.match(/^\/rooms\/([A-Z0-9]{8,16})\/board$/);
 if(match&&req.method==='PUT')return saveBoard(req,res,match[1],user);
 fail(404,'مسیر کلاس زنده پیدا نشد.');
}
