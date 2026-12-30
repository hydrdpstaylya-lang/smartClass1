import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createMock,installMock} from './helpers/mock-supabase.mjs';

const mock=createMock();
const restore=installMock(mock);
const {default:handler}=await import('../server-vercel/handler.mjs');
const admin=mock.user('مدیر مدرسه','admin','admin');
const teacher=mock.user('خانم صادقی','teacher','sadeghi');
const student=mock.user('ایلیا','student','ilya');
const second=mock.user('نورا','student','noura');
const outsider=mock.user('مهمان','student','guest');
const cookies=new Map([admin,teacher,student,second,outsider].map(user=>[user.id,'sc_session='+mock.session(user.id)]));
let server,base;
before(async()=>{server=http.createServer((req,res)=>{const url=new URL(req.url,'http://x');req.url='/api/index?route='+encodeURIComponent(url.pathname.slice(5))+(url.search?'&'+url.search.slice(1):'');handler(req,res)});await new Promise(resolve=>server.listen(0,resolve));base='http://127.0.0.1:'+server.address().port});
after(()=>{server.close();restore()});
async function call(user,path,{method='GET',body}={}){
 const response=await fetch(base+'/api/rooms'+path,{method,headers:{...(user?{cookie:cookies.get(user.id)}:{}),...(body!==undefined?{'content-type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 return{status:response.status,data:await response.json()};
}

test('class creation is restricted to teachers and administrators',async()=>{
 const denied=await call(student,'',{method:'POST',body:{title:'کلاس غیرمجاز'}});
 assert.equal(denied.status,403);
 const created=await call(teacher,'',{method:'POST',body:{title:'علوم سوم'}});
 assert.equal(created.status,201,JSON.stringify(created.data));
 assert.match(created.data.code,/^[A-Z0-9]{8,16}$/);
 assert.equal(created.data.role,'teacher');
});

test('students can join by code, while outsiders cannot read class content',async()=>{
 const created=await call(teacher,'',{method:'POST',body:{title:'ریاضی سوم'}});
 const code=created.data.code;
 const joined=await call(student,'/join',{method:'POST',body:{code}});
 assert.equal(joined.status,200,JSON.stringify(joined.data));
 assert.equal(joined.data.role,'student');
 const view=await call(student,'/'+code);
 assert.equal(view.status,200);
 assert.equal(view.data.title,'ریاضی سوم');
 assert.deepEqual(view.data.messages,[]);
 const outsiderView=await call(outsider,'/'+code);
 assert.equal(outsiderView.status,403);
});

test('class messages are visible to members only and deletable by the owner teacher',async()=>{
 const created=await call(teacher,'',{method:'POST',body:{title:'گفت‌وگوی کلاسی'}});
 const code=created.data.code;
 await call(student,'/join',{method:'POST',body:{code}});
 const sent=await call(student,'/'+code+'/messages',{method:'POST',body:{text:'سلام کلاس'}});
 assert.equal(sent.status,201,JSON.stringify(sent.data));
 const studentView=await call(student,'/'+code);
 assert.equal(studentView.data.messages[0].name,'ایلیا');
 assert.equal(studentView.data.messages[0].text,'سلام کلاس');
 const outsiderView=await call(outsider,'/'+code);
 assert.equal(outsiderView.status,403);
 const deleted=await call(teacher,'/'+code+'/messages/'+sent.data.message.id,{method:'DELETE'});
 assert.equal(deleted.status,200);
 const after=await call(student,'/'+code);
 assert.equal(after.data.messages.length,0);
});

test('the shared board uses revision checks to prevent overwriting another member changes',async()=>{
 const created=await call(teacher,'',{method:'POST',body:{title:'تخته'}});
 const code=created.data.code;
 await call(student,'/join',{method:'POST',body:{code}});
 const stroke={color:'#218a74',width:3,points:[[0.1,0.2],[0.2,0.3]]};
 const first=await call(student,'/'+code+'/board',{method:'PUT',body:{revision:0,strokes:[stroke]}});
 assert.equal(first.status,200);
 assert.equal(first.data.revision,1);
 const stale=await call(teacher,'/'+code+'/board',{method:'PUT',body:{revision:0,strokes:[]}});
 assert.equal(stale.status,409);
 const view=await call(teacher,'/'+code);
 assert.equal(view.data.revision,1);
 assert.deepEqual(view.data.board,[stroke]);
});

test('signed-out users cannot create or join classes',async()=>{
 const create=await call(null,'',{method:'POST',body:{title:'بدون ورود'}});
 assert.equal(create.status,401);
 const join=await call(null,'/join',{method:'POST',body:{code:'ABCDEFGH'}});
 assert.equal(join.status,401);
});
