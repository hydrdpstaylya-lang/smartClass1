import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {accounts} from '../server/accounts.mjs';
import {teacherExams} from '../server/teacher-exams.mjs';
import {onlineExams} from '../server/online-exams.mjs';
import {digest} from '../server/security.mjs';
import {exams as vercelExams} from '../server-vercel/exams.mjs';
import {createRecordingUploadSession,createRecordingDownloadUrl,deleteRecordingObject} from '../server-vercel/db.mjs';

const examId='123e4567-e89b-42d3-a456-426614174000';
const exam={
 title:'آزمون آزمایشی',topic:'جمع و ضرب',subject:'ریاضی',grade:7,count:2,
 kind:'mixed',difficulty:'medium',reference:'',
 questions:[
  {type:'choice',prompt:'حاصل ۳ ضربدر ۴ چند است؟',options:['۷','۱۲','۱۴','۱۶'],correctIndex:1,explanation:'سه گروه چهارتایی برابر دوازده است.'},
  {type:'short',prompt:'عدد ۱۲ را به صورت جمع تکراری بنویس.',answer:'۴ + ۴ + ۴',explanation:'سه گروه چهارتایی.'}
 ]
};

function setup(){
 const db=new DatabaseSync(':memory:');
 accounts(db,{});
 const teacherRoute=teacherExams(db);
 const id=db.prepare("INSERT INTO users(username,name,salt,password,role,active) VALUES(?,?,?,?,?,1)").run(
  'teacher_test','آموزگار آزمایشی','salt','password-hash','teacher'
 ).lastInsertRowid;
 const token='test-session-token-that-is-long-enough';
 db.prepare('INSERT INTO sessions(token,user,expires) VALUES(?,?,?)').run(digest(token),id,Date.now()+600000);
 const studentId=db.prepare("INSERT INTO users(username,name,salt,password,role,active) VALUES(?,?,?,?,?,1)").run(
  'student_test','دانش‌آموز آزمایشی','salt','password-hash','student'
 ).lastInsertRowid;
 const studentToken='student-session-token-that-is-long-enough';
 db.prepare('INSERT INTO sessions(token,user,expires) VALUES(?,?,?)').run(digest(studentToken),studentId,Date.now()+600000);
 db.prepare('INSERT INTO teacher_exams(id,owner,title,subject,grade,count,body,revision,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
  examId,id,exam.title,exam.subject,exam.grade,exam.count,JSON.stringify(exam),1,Date.now(),Date.now()
 );
 return {db,id,token,studentId,studentToken,teacherRoute,route:onlineExams(db)};
}
function invoke(route, path, method='GET', body, token=''){
 const req={method,headers:{cookie:token?'sc_session='+token:'','x-exam-attempt':token},socket:{remoteAddress:'127.0.0.1'}};
 const res={statusCode:200,writeHead(status){this.statusCode=status;},end(payload){this.payload=payload;}};
 const readJSON=async()=>body;
 const send=(response,status,data)=>{response.statusCode=status;response.data=data;};
 return Promise.resolve().then(()=>route(req,res,path,readJSON,send,{check(){}})).then(handled=>({handled,status:res.statusCode,data:res.data,payload:res.payload}));
}
test('teacher publishes an exam; student starts, submits, and receives safe results',async()=>{
 const state=setup();
 try{
  const base='/api/teacher-exams/'+examId;
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:20,shuffleQuestions:true,shuffleOptions:true,showResults:true},state.token);
  assert.equal(published.handled,true);
  assert.match(published.data.publication.code,/^[A-Z0-9]{8}$/);
  assert.equal(published.data.url,'/take-exam/?code='+published.data.publication.code);

  const publicPath='/api/exams/'+published.data.publication.code;
  const metadata=await invoke(state.route,publicPath);
  assert.equal(metadata.status,200);
  assert.equal(metadata.data.exam.count,2);
  assert.equal('questions' in metadata.data.exam,false);

  const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز نمونه',className:'هفتم الف'});
  assert.equal(started.status,201);
  assert.ok(started.data.attemptToken);
  assert.equal(started.data.exam.questions.length,2);
  for(const question of started.data.exam.questions){
   assert.equal('correctIndex' in question,false);
   assert.equal('answer' in question,false);
  }

  const autosaved=await invoke(state.route,publicPath+'/attempt','PUT',{
   answers:{'0':{type:'choice',choiceId:1},'1':'۴ + ۴ + ۴'}
  },started.data.attemptToken);
  assert.equal(autosaved.status,200);
  const restored=await invoke(state.route,publicPath+'/attempt','GET',undefined,started.data.attemptToken);
  assert.equal(restored.data.answers['1'],'۴ + ۴ + ۴');

  const submitted=await invoke(state.route,publicPath+'/submit','POST',{
   answers:{'0':{type:'choice',choiceId:1},'1':'۴ + ۴ + ۴'}
  },started.data.attemptToken);
  assert.equal(submitted.status,200);
  assert.equal(submitted.data.result.needsReview,true);
  assert.equal(submitted.data.result.autoScore,1);

  const list=await invoke(state.route,base+'/results','GET',undefined,state.token);
  assert.equal(list.status,200);
  assert.equal(list.data.total,1);
  const submissionId=list.data.results[0].id;

  const details=await invoke(state.route,base+'/results/'+submissionId,'GET',undefined,state.token);
  assert.equal(details.status,200);
  assert.equal(details.data.submission.questions.length,2);

  const graded=await invoke(state.route,base+'/results/'+submissionId+'/grade','POST',{manualScores:{'1':1}},state.token);
  assert.equal(graded.status,200);
  assert.equal(graded.data.percent,100);

  const closed=await invoke(state.route,base+'/publication','PUT',{active:false},state.token);
  assert.equal(closed.status,200);
  const status=await invoke(state.route,publicPath);
  assert.equal(status.data.exam.state,'closed');
 }finally{
  state.db.close();
 }
});
test('anonymous users and students cannot publish teacher exams',async()=>{
 const state=setup();
 try{
  const path='/api/teacher-exams/'+examId+'/publish';
  await assert.rejects(
   () => invoke(state.route,path,'POST',{durationMinutes:0}),
   error=>error&&error.status===401
  );
  await assert.rejects(
   () => invoke(state.route,path,'POST',{durationMinutes:0},state.studentToken),
   error=>error&&error.status===403
  );
 }finally{
  state.db.close();
 }
});

test('published attempts keep the original exam snapshot after teacher edits',async()=>{
 const state=setup();
 try{
  const base='/api/teacher-exams/'+examId;
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0},state.token);
  const code=published.data.publication.code,publicPath='/api/exams/'+code;
  const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز نمونه',className:'هفتم الف'});
  const updatedExam={...exam,title:'نسخهٔ جدید',questions:[{...exam.questions[0],prompt:'سؤال تغییر یافته؟'},exam.questions[1]]};
  await invoke(state.teacherRoute,base,'PUT',{exam:updatedExam,revision:1},state.token);
  const saved=await invoke(state.route,publicPath+'/attempt','PUT',{answers:{'0':{type:'choice',choiceId:1},'1':'۴ + ۴ + ۴'}},started.data.attemptToken);
  assert.equal(saved.status,200);
  const submitted=await invoke(state.route,publicPath+'/submit','POST',{answers:{'0':{type:'choice',choiceId:1},'1':'۴ + ۴ + ۴'}},started.data.attemptToken);
  assert.equal(submitted.status,200);
  const results=await invoke(state.route,base+'/results','GET',undefined,state.token);
  const detail=await invoke(state.route,base+'/results/'+results.data.results[0].id,'GET',undefined,state.token);
  assert.equal(detail.data.submission.questions[0].prompt,'حاصل ۳ ضربدر ۴ چند است؟');
 }finally{state.db.close();}
});
test('editing a published exam closes its student link',async()=>{
 const state=setup();
 try{
  const base='/api/teacher-exams/'+examId;
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0},state.token);
  assert.equal(published.status,200);
  const updatedExam={...exam,title:'آزمون ویرایش‌شده'};
  const updated=await invoke(state.teacherRoute,base,'PUT',{exam:updatedExam,revision:1},state.token);
  assert.equal(updated.status,200);
  const status=await invoke(state.route,'/api/exams/'+published.data.publication.code);
  assert.equal(status.status,200);
  assert.equal(status.data.exam.state,'closed');
 }finally{
  state.db.close();
 }
});

test('teacher question bank saves, deduplicates, lists, and deletes owned questions',async()=>{
 const state=setup();
 try{
  const bank='/api/teacher-exams/question-bank';
  const question={type:'choice',prompt:'عدد بعد از ۹ چیست؟',options:['۸','۹','۱۰','۱۱'],correctIndex:2,explanation:'در شمارش، عدد بعد از نه ده است.'};
  const saved=await invoke(state.teacherRoute,bank+'/bulk','POST',{subject:'ریاضی',grade:7,topic:'شمارش',questions:[{question,tags:['مرور','شمارش']},question]},state.token);
  assert.equal(saved.status,200);assert.equal(saved.data.inserted,1);assert.equal(saved.data.duplicates,1);
  const listed=await invoke(state.teacherRoute,bank,'GET',undefined,state.token);
  assert.equal(listed.data.total,1);assert.equal(listed.data.questions[0].question.prompt,question.prompt);
  assert.deepEqual(listed.data.questions[0].tags,['مرور','شمارش']);
  const removed=await invoke(state.teacherRoute,bank+'/'+listed.data.questions[0].id,'DELETE',undefined,state.token);
  assert.equal(removed.status,200);
  const empty=await invoke(state.teacherRoute,bank,'GET',undefined,state.token);
  assert.equal(empty.data.total,0);
 }finally{state.db.close();}
});


test('true false and fill in the blank questions are automatically graded',async()=>{
 const scenarios=[
  {
   kind:'boolean',
   questions:[
    {type:'boolean',prompt:'آب در شرایط معمول در دمای صفر درجه یخ می‌زند؟',correctValue:true,explanation:'در نقطهٔ انجماد.',skill:'دانش علمی',cognitiveLevel:'understand'},
    {type:'boolean',prompt:'عدد ۵ از عدد ۸ بزرگ‌تر است؟',correctValue:false,explanation:'۵ کوچک‌تر از ۸ است.',skill:'مقایسه اعداد',cognitiveLevel:'remember'}
   ],
   answers:{'0':true,'1':true},expectedAuto:1
  },
  {
   kind:'fill',
   questions:[
    {type:'fill',prompt:'فرایند به‌دست‌آوردن دانش را ... می‌نامند.',answer:'یادگیری',explanation:'یادگیری.',skill:'واژگان',cognitiveLevel:'remember'},
    {type:'fill',prompt:'مجموع دو و سه برابر ... است.',answer:'۵',explanation:'۲ + ۳ = ۵.',skill:'محاسبه',cognitiveLevel:'apply'}
   ],
   answers:{'0':' يادگيري ','1':'۵'},expectedAuto:2
  }
 ];
 for(const scenario of scenarios){
  const state=setup();
  try{
   const base='/api/teacher-exams/'+examId;
   const candidate={...exam,title:'آزمون '+scenario.kind,kind:scenario.kind,count:2,questions:scenario.questions};
   const saved=await invoke(state.teacherRoute,base,'PUT',{exam:candidate,revision:1},state.token);
   assert.equal(saved.status,200);
   const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0,showResults:true},state.token);
   assert.equal(published.status,200);
   const publicPath='/api/exams/'+published.data.publication.code;
   const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز نمونه',className:'هفتم الف'});
   assert.equal(started.status,201);
   for(const question of started.data.exam.questions){
    assert.equal('correctValue' in question,false);
    assert.equal('answer' in question,false);
   }
   const submitted=await invoke(state.route,publicPath+'/submit','POST',{answers:scenario.answers},started.data.attemptToken);
   assert.equal(submitted.status,200);
   assert.equal(submitted.data.result.needsReview,false);
   assert.equal(submitted.data.result.autoScore,scenario.expectedAuto);
   const list=await invoke(state.route,base+'/results','GET',undefined,state.token);
   const detail=await invoke(state.route,base+'/results/'+list.data.results[0].id,'GET',undefined,state.token);
   const questions=detail.data.submission.questions;
   assert.equal(questions.length,2);
   if(scenario.kind==='boolean'){
    assert.equal(questions[0].isCorrect,true);
    assert.equal(questions[1].isCorrect,false);
   }else{
    assert.equal(questions[0].isCorrect,true);
    assert.equal(questions[1].isCorrect,true);
   }
  }finally{state.db.close();}
 }
});


test('mixed exams support all four question types in one published assessment',async()=>{
 const state=setup();
 try{
  const base='/api/teacher-exams/'+examId;
  const mixed={
   ...exam,title:'آزمون ترکیبی کامل',count:4,kind:'mixed',
   questions:[
    {type:'choice',prompt:'حاصل ۲ + ۳ چیست؟',options:['۴','۵','۶','۷'],correctIndex:1,explanation:'دو به‌علاوهٔ سه برابر پنج است.'},
    {type:'short',prompt:'یک کاربرد ریاضی در زندگی روزمره بنویس.',answer:'خرید و محاسبه هزینه',explanation:'پاسخ مرتبط پذیرفته شود.'},
    {type:'boolean',prompt:'عدد ۱۰ زوج است؟',correctValue:true,explanation:'بر ۲ بخش‌پذیر است.'},
    {type:'fill',prompt:'حاصل ۲ ضربدر ۳ برابر ... است.',answer:'۶',explanation:'دو گروه سه‌تایی.'}
   ]
  };
  const saved=await invoke(state.teacherRoute,base,'PUT',{exam:mixed,revision:1},state.token);
  assert.equal(saved.status,200);
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0,showResults:true},state.token);
  const publicPath='/api/exams/'+published.data.publication.code;
  const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز نمونه',className:'هفتم الف'});
  assert.deepEqual(started.data.exam.questions.map(q=>q.type),['choice','short','boolean','fill']);
  const submitted=await invoke(state.route,publicPath+'/submit','POST',{
   answers:{'0':{type:'choice',choiceId:1},'1':'کاربرد ریاضی در خرید و محاسبه هزینه','2':true,'3':'۶'}
  },started.data.attemptToken);
  assert.equal(submitted.status,200);
  assert.equal(submitted.data.result.autoScore,3);
  assert.equal(submitted.data.result.needsReview,true);
  const results=await invoke(state.route,base+'/results','GET',undefined,state.token);
  const detail=await invoke(state.route,base+'/results/'+results.data.results[0].id,'GET',undefined,state.token);
  assert.deepEqual(detail.data.submission.questions.map(q=>q.type),['choice','short','boolean','fill']);
  assert.equal(detail.data.submission.questions[0].isCorrect,true);
  assert.equal(detail.data.submission.questions[2].isCorrect,true);
  assert.equal(detail.data.submission.questions[3].isCorrect,true);
  const graded=await invoke(state.route,base+'/results/'+results.data.results[0].id+'/grade','POST',{manualScores:{'1':1}},state.token);
  assert.equal(graded.status,200);
  assert.equal(graded.data.percent,100);
 }finally{state.db.close();}
});


test('weighted question points are applied to auto-score, manual grade, and final percentage',async()=>{
 const state=setup();
 try{
  const base='/api/teacher-exams/'+examId;
  const weighted={
   ...exam,title:'آزمون با بارم شناور',count:2,kind:'mixed',
   questions:[
    {type:'choice',prompt:'حاصل ۴ + ۶ چند است؟',options:['۸','۹','۱۰','۱۱'],correctIndex:2,points:2.5,explanation:'۴ + ۶ = ۱۰'},
    {type:'short',prompt:'یک کاربرد اندازه‌گیری در زندگی روزمره بنویس.',answer:'اندازه‌گیری طول میز',points:1.5,explanation:'هر پاسخ مرتبط قابل قبول است.'}
   ]
  };
  const saved=await invoke(state.teacherRoute,base,'PUT',{exam:weighted,revision:1},state.token);
  assert.equal(saved.status,200);
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0,showResults:true},state.token);
  const publicPath='/api/exams/'+published.data.publication.code;
  const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز نمونه',className:'هفتم الف'});
  assert.equal(started.data.exam.questions[0].points,2.5);
  assert.equal(started.data.exam.questions[1].points,1.5);
  const submitted=await invoke(state.route,publicPath+'/submit','POST',{
   answers:{'0':{type:'choice',choiceId:2},'1':'اندازه‌گیری طول میز'}
  },started.data.attemptToken);
  assert.equal(submitted.status,200);
  assert.equal(submitted.data.result.autoScore,2.5);
  assert.equal(submitted.data.result.maxScore,4);
  const results=await invoke(state.route,base+'/results','GET',undefined,state.token);
  const id=results.data.results[0].id;
  const detail=await invoke(state.route,base+'/results/'+id,'GET',undefined,state.token);
  assert.equal(detail.data.submission.questions[1].points,1.5);
  const graded=await invoke(state.route,base+'/results/'+id+'/grade','POST',{manualScores:{'1':1.25}},state.token);
  assert.equal(graded.status,200);
  assert.equal(graded.data.manualScore,1.25);
  assert.equal(graded.data.maxScore,4);
  assert.equal(graded.data.percent,94);
 }finally{state.db.close();}
});

test('integrity monitoring records only disclosed focus and connectivity events for enabled exams',async()=>{
 const state=setup();
 try{
  const base='/api/teacher-exams/'+examId;
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0,integrityMonitoring:true},state.token);
  const code=published.data.publication.code,publicPath='/api/exams/'+code;
  const metadata=await invoke(state.route,publicPath);
  assert.equal(metadata.data.exam.integrityMonitoring,true);
  const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز نمونه',className:'هفتم الف'});
  const first=await invoke(state.route,publicPath+'/integrity','POST',{type:'tab_hidden'},started.data.attemptToken);
  assert.equal(first.status,202);assert.equal(first.data.accepted,1);
  const duplicate=await invoke(state.route,publicPath+'/integrity','POST',{type:'tab_hidden'},started.data.attemptToken);
  assert.equal(duplicate.status,202);assert.equal(duplicate.data.accepted,0);
  const disconnected=await invoke(state.route,publicPath+'/integrity','POST',{type:'connection_lost'},started.data.attemptToken);
  assert.equal(disconnected.status,202);assert.equal(disconnected.data.accepted,1);
  const reconnected=await invoke(state.route,publicPath+'/integrity','POST',{type:'connection_restored'},started.data.attemptToken);
  assert.equal(reconnected.status,202);assert.equal(reconnected.data.accepted,1);
  await assert.rejects(()=>invoke(state.route,publicPath+'/integrity','POST',{type:'screenshot'},started.data.attemptToken),error=>error&&error.status===400);
  const submitted=await invoke(state.route,publicPath+'/submit','POST',{answers:{'0':{type:'choice',choiceId:1},'1':'۴ + ۴ + ۴'}},started.data.attemptToken);
  assert.equal(submitted.status,200);
  const results=await invoke(state.route,base+'/results','GET',undefined,state.token);
  assert.equal(results.data.results[0].integrity_events,3);
  const detail=await invoke(state.route,base+'/results/'+results.data.results[0].id,'GET',undefined,state.token);
  assert.equal(detail.data.submission.integrityEvents.length,3);
  assert.deepEqual(detail.data.submission.integrityEvents.map(event=>event.event_type),['tab_hidden','connection_lost','connection_restored']);
 }finally{state.db.close();}
});

test('SQLite integrity migration preserves existing focus events and accepts connectivity events',async()=>{
 const state=setup();
 try{
  const base='/api/teacher-exams/'+examId;
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0,integrityMonitoring:true},state.token);
  const publicPath='/api/exams/'+published.data.publication.code;
  const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز مهاجرتی'});
  const publicationId=state.db.prepare('SELECT id FROM exam_publications WHERE code=?').get(published.data.publication.code).id;
  const submissionId=state.db.prepare('SELECT id FROM exam_submissions WHERE publication_id=?').get(publicationId).id;
  state.db.exec("DROP TABLE exam_integrity_events; CREATE TABLE exam_integrity_events(id TEXT PRIMARY KEY,publication_id TEXT NOT NULL REFERENCES exam_publications(id) ON DELETE CASCADE,submission_id TEXT NOT NULL REFERENCES exam_submissions(id) ON DELETE CASCADE,event_type TEXT NOT NULL CHECK(event_type IN ('tab_hidden','window_blur')),occurred_at INTEGER NOT NULL);");
  state.db.prepare('INSERT INTO exam_integrity_events(id,publication_id,submission_id,event_type,occurred_at) VALUES(?,?,?,?,?)')
   .run('legacy-integrity-event',publicationId,submissionId,'tab_hidden',Date.now()-10000);
  onlineExams(state.db);
  const preserved=state.db.prepare('SELECT event_type FROM exam_integrity_events WHERE id=?').get('legacy-integrity-event');
  assert.equal(preserved.event_type,'tab_hidden');
  const disconnected=await invoke(state.route,publicPath+'/integrity','POST',{type:'connection_lost'},started.data.attemptToken);
  assert.equal(disconnected.status,202);
  assert.equal(disconnected.data.accepted,1);
  const eventTypes=state.db.prepare('SELECT event_type FROM exam_integrity_events WHERE submission_id=? ORDER BY occurred_at').all(submissionId).map(row=>row.event_type);
  assert.deepEqual(eventTypes,['tab_hidden','connection_lost']);
 }finally{state.db.close();}
});

test('integrity events are rejected when monitoring is disabled',async()=>{
 const state=setup();
 try{
  const base='/api/teacher-exams/'+examId;
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0},state.token);
  const publicPath='/api/exams/'+published.data.publication.code;
  const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز نمونه'});
  await assert.rejects(
   () => invoke(state.route,publicPath+'/integrity','POST',{type:'tab_hidden'},started.data.attemptToken),
   error=>error&&error.status===403
  );
 }finally{state.db.close();}
});


test('heartbeat keeps the live teacher roster current and question analytics are returned',async()=>{
 const state=setup();
 try{
  const base='/api/teacher-exams/'+examId;
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0,showResults:true,integrityMonitoring:true},state.token);
  const publicPath='/api/exams/'+published.data.publication.code;
  const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز زنده',className:'هفتم الف'});
  assert.equal(started.status,201);
  const heartbeat=await invoke(state.route,publicPath+'/heartbeat','POST',{},started.data.attemptToken);
  assert.equal(heartbeat.status,200);
  assert.ok(heartbeat.data.lastActivity>0);

  const active=await invoke(state.route,base+'/results','GET',undefined,state.token);
  assert.equal(active.status,200);
  assert.equal(active.data.active.length,1);
  assert.equal(active.data.active[0].student_name,'دانش‌آموز زنده');
  assert.ok(active.data.active[0].last_activity>=started.data.startedAt);
  assert.deepEqual(active.data.analysis,[]);

  const submitted=await invoke(state.route,publicPath+'/submit','POST',{
   answers:{'0':{type:'choice',choiceId:1},'1':'۴ + ۴ + ۴'}
  },started.data.attemptToken);
  assert.equal(submitted.status,200);
  const report=await invoke(state.route,base+'/results','GET',undefined,state.token);
  assert.equal(report.data.active.length,0);
  assert.equal(report.data.results.length,1);
  assert.equal(report.data.analysis.length,2);
  assert.equal(report.data.analysis[0].accuracy,100);
  assert.equal(report.data.analysis[1].accuracy,null);
  assert.equal(report.data.analysis[0].answered,1);
 }finally{state.db.close();}
});

test('heartbeat cannot update a submitted exam attempt',async()=>{
 const state=setup();
 try{
  const base='/api/teacher-exams/'+examId;
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0},state.token);
  const publicPath='/api/exams/'+published.data.publication.code;
  const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز نمونه'});
  const submitted=await invoke(state.route,publicPath+'/submit','POST',{answers:{}},started.data.attemptToken);
  assert.equal(submitted.status,200);
  await assert.rejects(
   ()=>invoke(state.route,publicPath+'/heartbeat','POST',{},started.data.attemptToken),
   error=>error&&error.status===409
  );
 }finally{state.db.close();}
});


test('exam recordings archive is restricted to educators and hides private storage paths',async()=>{
 const state=setup();
 try{
  const adminId=state.db.prepare("INSERT INTO users(username,name,salt,password,role,active) VALUES(?,?,?,?,?,1)").run(
   'admin_test','مدیر آزمایشی','salt','password-hash','admin'
  ).lastInsertRowid;
  const adminToken='admin-session-token-that-is-long-enough';
  state.db.prepare('INSERT INTO sessions(token,user,expires) VALUES(?,?,?)').run(digest(adminToken),adminId,Date.now()+600000);

  const base='/api/teacher-exams/'+examId;
  const published=await invoke(state.route,base+'/publish','POST',{durationMinutes:0,integrityMonitoring:true},state.token);
  const publicPath='/api/exams/'+published.data.publication.code;
  const started=await invoke(state.route,publicPath+'/start','POST',{studentName:'دانش‌آموز نمونه',className:'هفتم الف'});
  const publicationId=state.db.prepare('SELECT id FROM exam_publications WHERE code=?').get(published.data.publication.code).id;
  const submissionId=state.db.prepare('SELECT id FROM exam_submissions WHERE publication_id=?').get(publicationId).id;
  const recordingId='223e4567-e89b-42d3-a456-426614174000';
  state.db.prepare(
   'INSERT INTO exam_recordings(id,publication_id,submission_id,storage_path,mime_type,size_bytes,duration_seconds,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)'
  ).run(recordingId,publicationId,submissionId,'private/session-1.webm','video/webm',4096,30,'ready',Date.now());

  const teacherList=await invoke(state.route,'/api/exam-recordings','GET',undefined,state.token);
  assert.equal(teacherList.status,200);
  assert.equal(teacherList.data.total,1);
  assert.equal(teacherList.data.recordings[0].studentName,'دانش‌آموز نمونه');
  assert.equal(teacherList.data.recordings[0].examTitle,'آزمون آزمایشی');
  assert.equal('storagePath' in teacherList.data.recordings[0],false);
  assert.equal('signedUrl' in teacherList.data.recordings[0],false);

  const adminList=await invoke(state.route,'/api/exam-recordings','GET',undefined,adminToken);
  assert.equal(adminList.status,200);
  assert.equal(adminList.data.total,1);

  await assert.rejects(
   ()=>invoke(state.route,'/api/exam-recordings','GET',undefined,state.studentToken),
   error=>error&&error.status===403
  );
  await assert.rejects(
   ()=>invoke(state.route,'/api/exam-recordings','GET'),
   error=>error&&error.status===401
  );
 }finally{
  state.db.close();
 }
});


test('Vercel exam API module loads and exports its route handler',()=>{
 assert.equal(typeof vercelExams,'function');
});

test('private exam recordings use signed direct uploads, signed playback, and server-only deletion',async()=>{
 const originalUrl=process.env.SUPABASE_URL,originalKey=process.env.SUPABASE_SERVICE_ROLE_KEY,originalFetch=globalThis.fetch;
 const requests=[];
 process.env.SUPABASE_URL='https://unit-test-project.supabase.co';
 process.env.SUPABASE_SERVICE_ROLE_KEY='sb_secret_unit_test_only';
 globalThis.fetch=async(url,options={})=>{
  requests.push({url:String(url),method:options.method,headers:options.headers,body:options.body});
  if(String(url).includes('/object/upload/sign/'))return new Response(JSON.stringify({token:'signed-upload-token'}),{status:200,headers:{'Content-Type':'application/json'}});
  if(String(url).includes('/object/sign/'))return new Response(JSON.stringify({signedURL:'/object/sign/exam-recordings/sessions/test.webm?token=short-lived'}),{status:200,headers:{'Content-Type':'application/json'}});
  return new Response('{}',{status:200,headers:{'Content-Type':'application/json'}});
 };
 try{
  const path='sessions/publication/attempt/demo.webm';
  const upload=await createRecordingUploadSession(path);
  assert.deepEqual(upload,{
   endpoint:'https://unit-test-project.supabase.co/storage/v1/object/upload/sign/exam-recordings/sessions/publication/attempt/demo.webm?token=signed-upload-token',
   token:'signed-upload-token'
  });
  const downloadUrl=await createRecordingDownloadUrl(path,600);
  assert.equal(downloadUrl,'https://unit-test-project.supabase.co/storage/v1/object/sign/exam-recordings/sessions/test.webm?token=short-lived');
  await deleteRecordingObject(path);
  assert.equal(requests.length,3);
  assert.equal(requests[0].method,'POST');
  assert.equal(requests[1].method,'POST');
  assert.equal(requests[2].method,'DELETE');
  assert.ok(requests[0].url.endsWith('/storage/v1/object/upload/sign/exam-recordings/'+path));
  assert.ok(requests[2].url.endsWith('/storage/v1/object/exam-recordings'));
   assert.deepEqual(JSON.parse(requests[2].body),{prefixes:[path]});
  assert.ok(requests.every(item=>item.headers.apikey==='sb_secret_unit_test_only'));
  assert.ok(requests.every(item=>!('Authorization' in item.headers)));
 }finally{
  globalThis.fetch=originalFetch;
  if(originalUrl===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=originalUrl;
  if(originalKey===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=originalKey;
 }
});
