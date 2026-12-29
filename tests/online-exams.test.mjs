import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {accounts} from '../server/accounts.mjs';
import {teacherExams} from '../server/teacher-exams.mjs';
import {onlineExams} from '../server/online-exams.mjs';
import {digest} from '../server/security.mjs';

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
  const hiddenOne=await invoke(state.route,publicPath+'/event','POST',{type:'tab_hidden',eventId:'tab-hidden-evt-0001'},started.data.attemptToken);
  const hiddenTwo=await invoke(state.route,publicPath+'/event','POST',{type:'tab_hidden',eventId:'tab-hidden-evt-0002'},started.data.attemptToken);
  const hiddenThree=await invoke(state.route,publicPath+'/event','POST',{type:'tab_hidden',eventId:'tab-hidden-evt-0003'},started.data.attemptToken);
  const duplicate=await invoke(state.route,publicPath+'/event','POST',{type:'tab_hidden',eventId:'tab-hidden-evt-0003'},started.data.attemptToken);
  assert.equal(hiddenThree.status,200);
  assert.equal(hiddenThree.data.integrity.tabHiddenCount,3);
  assert.equal(hiddenThree.data.integrity.needsTeacherReview,true);
  assert.equal(duplicate.data.integrity.tabHiddenCount,3,'retries with the same event id must not be counted twice');
  await invoke(state.route,publicPath+'/event','POST',{type:'connection_lost',eventId:'connection-lost-evt-0001'},started.data.attemptToken);
  await invoke(state.route,publicPath+'/event','POST',{type:'connection_restored',eventId:'connection-restored-0001'},started.data.attemptToken);
  const restored=await invoke(state.route,publicPath+'/attempt','GET',undefined,started.data.attemptToken);
  assert.equal(restored.data.answers['1'],'۴ + ۴ + ۴');
  assert.equal('__integrity' in restored.data.answers,false);
  assert.equal(restored.data.integrity.tabHiddenCount,3);
  assert.equal(restored.data.integrity.connectionLossCount,1);
  assert.equal(restored.data.integrity.connectionRestoredCount,1);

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
  assert.equal(details.data.submission.integrity.tabHiddenCount,3);
  assert.equal(details.data.submission.integrity.needsTeacherReview,true);
  assert.equal(list.data.results[0].integrity.tabHiddenCount,3);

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
