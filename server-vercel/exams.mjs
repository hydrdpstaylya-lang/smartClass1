import {randomUUID} from 'node:crypto';
import {ApiError,db,eq,hash,randomToken,requireUser,input,send,createRecordingUploadUrl,createRecordingDownloadUrl,deleteRecordingObject} from './db.mjs';
import {validateExam,SUBJECTS} from '../server/teacher-exams.mjs';

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = (status,message) => { throw new ApiError(status,message); };
const shuffle = items => {
 const out=[...items];
 for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}
 return out;
};
const codeOf=()=>randomToken(6).replace(/[-_]/g,'A').slice(0,8).toUpperCase();
const statusOf=(p,now=Date.now())=>!p.active?'closed':p.start_at&&p.start_at>now?'scheduled':p.end_at&&p.end_at<=now?'closed':'open';
const publicPublication=p=>({code:p.code,durationMinutes:p.duration_minutes,shuffleQuestions:!!p.shuffle_questions,shuffleOptions:!!p.shuffle_options,showResults:!!p.show_results,integrityMonitoring:!!p.integrity_monitoring,screenRecordingEnabled:!!p.screen_recording_enabled,startsAt:p.start_at||null,endsAt:p.end_at||null,active:!!p.active,created:p.created,updated:p.updated});
function presentationFor(exam,p){
 let order=exam.questions.map((_,i)=>i);if(p.shuffle_questions)order=shuffle(order);
 return order.map(index=>{
  const q=exam.questions[index],item={id:index,type:q.type,prompt:q.prompt,skill:q.skill||'',cognitiveLevel:q.cognitiveLevel||'apply',points:q.points??1};
  if(q.type==='choice'){let options=q.options.map((label,id)=>({id,label}));if(p.shuffle_options)options=shuffle(options);item.options=options;}
  return item;
 });
}
function normalizeFillAnswer(value){return String(value??'').normalize('NFKC').toLocaleLowerCase('fa').replace(/[ي]/g,'ی').replace(/[ك]/g,'ک').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[\s\p{P}]+/gu,' ').trim();}
function scoreFor(exam,answers){
 let autoScore=0,shortCount=0;const cleanAnswers={};
 exam.questions.forEach((q,i)=>{
  const raw=answers[String(i)];
  if(q.type==='choice'){
   if(raw&&typeof raw==='object'&&Number.isInteger(raw.choiceId)&&raw.choiceId>=0&&raw.choiceId<4){cleanAnswers[String(i)]={type:'choice',choiceId:raw.choiceId};if(raw.choiceId===q.correctIndex)autoScore+=Number(q.points??1);}
   else cleanAnswers[String(i)]=null;
  }else if(q.type==='boolean'){
   const value=typeof raw==='boolean'?raw:object(raw)&&typeof raw.value==='boolean'?raw.value:null;cleanAnswers[String(i)]=value;if(value!==null&&value===q.correctValue)autoScore+=Number(q.points??1);
  }else{
   const value=typeof raw==='string'?raw.trim():'';if(value.length>2000)fail(400,'پاسخ بیش از اندازه طولانی است.');cleanAnswers[String(i)]=value;if(q.type==='fill'&&value&&normalizeFillAnswer(value)===normalizeFillAnswer(q.answer))autoScore+=Number(q.points??1);if(q.type==='short')shortCount++;
  }
 });
 return{autoScore,shortCount,cleanAnswers};
}
function studentResult(row,p){
 if(!p.show_results||!row.submitted_at)return null;
 const needsReview=row.status==='needs_review',auto=Number(row.auto_score||0),manual=Number(row.manual_score||0),max=Number(row.max_score||0);
 return{autoScore:auto,manualScore:manual,maxScore:max,percent:needsReview?null:Math.round((auto+manual)/Math.max(1,max)*100),needsReview,submittedAt:row.submitted_at};
}
const attempts=new Map();

function bankQuestion(value){
 if(!object(value))fail(400,'ساختار سؤال بانک معتبر نیست.');
 const clean=(raw,min,max,label)=>{if(typeof raw!=='string')fail(400,label+' معتبر نیست.');const result=raw.trim();if(result.length<min||result.length>max)fail(400,label+' طول معتبر ندارد.');return result;};
 const type=value.type;
 if(!['choice','short','boolean','fill'].includes(type))fail(400,'نوع سؤال بانک معتبر نیست.');
 const prompt=clean(value.prompt,3,600,'صورت سؤال');
 const explanation=clean(value.explanation??'',0,600,'توضیح پاسخ');
 const cognitiveLevel=value.cognitiveLevel??'apply';
 if(!['remember','understand','apply','analyze','evaluate','create'].includes(cognitiveLevel))fail(400,'سطح شناختی سؤال بانک معتبر نیست.');
 const skill=clean(value.skill??'',0,120,'مهارت سؤال');
 const points=value.points==null?1:value.points;
 if(typeof points!=='number'||!Number.isFinite(points)||points<0.25||points>10||Math.abs(points*4-Math.round(points*4))>1e-8)fail(400,'بارم سؤال بانک معتبر نیست.');
 if(type==='choice'){
  if(!Array.isArray(value.options)||value.options.length!==4)fail(400,'سؤال چهارگزینه‌ای باید چهار گزینه داشته باشد.');
  const options=value.options.map(option=>clean(option,1,220,'گزینه'));
  if(new Set(options.map(option=>option.normalize('NFKC').trim())).size!==4)fail(400,'گزینه‌های سؤال باید متفاوت باشند.');
  if(!Number.isInteger(value.correctIndex)||value.correctIndex<0||value.correctIndex>3)fail(400,'گزینهٔ درست معتبر نیست.');
  return {type,prompt,options,correctIndex:value.correctIndex,explanation,skill,cognitiveLevel,points};
 }
 if(type==='boolean'){
  if(typeof value.correctValue!=='boolean')fail(400,'پاسخ درست/نادرست باید درست یا نادرست باشد.');
  return {type,prompt,correctValue:value.correctValue,explanation,skill,cognitiveLevel,points};
 }
 return {type,prompt,answer:clean(value.answer,1,1000,type==='fill'?'پاسخ جای خالی':'پاسخ نمونه'),explanation,skill,cognitiveLevel,points};
}
const bankKey=prompt=>prompt.normalize('NFKC').toLocaleLowerCase('fa').replace(/[\s\p{P}]/gu,'');

function limit(req,key,max=15){
 const ip=String(req.headers['x-forwarded-for']||'').split(',')[0].trim()||'unknown',now=Date.now(),id=key+':'+ip;
 let item=attempts.get(id);if(!item||item.until<now)item={n:0,until:now+60000};
 if(++item.n>max)fail(429,'تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره امتحان کن.');
 attempts.set(id,item);if(attempts.size>2000)for(const[k,v]of attempts)if(v.until<now)attempts.delete(k);
}
async function publicRoute(req,res,path){
 const m=path.match(/^\/exams\/([A-Z0-9]{8})(?:\/(start|submit|attempt|integrity|heartbeat|recording-init|recording-complete|recording-failed))?$/);
 if(!m)return false;
 const [,rawCode,action]=m,code=rawCode.toUpperCase();
 const found=await db('sc_exam_publications','select=*&code='+eq(code)+'&limit=1');
 const publication=found[0];if(!publication)fail(404,'آزمون با این کد پیدا نشد.');
 const rows=await db('sc_teacher_exams','select=id,title,subject,grade,body&id='+eq(publication.exam_id)+'&limit=1');
 const examRow=rows[0];if(!examRow)fail(404,'آزمون دیگر در دسترس نیست.');
 const exam=validateExam(publication.exam_body||examRow.body);
 const state=statusOf(publication),metadata={title:exam.title,subject:exam.subject,grade:exam.grade,count:exam.questions.length,durationMinutes:publication.duration_minutes,startsAt:publication.start_at||null,endsAt:publication.end_at||null,state,showResults:!!publication.show_results,integrityMonitoring:!!publication.integrity_monitoring,screenRecordingEnabled:!!publication.screen_recording_enabled};
 const token=String(req.headers['x-exam-attempt']||'');
 let attempt=null;
 if(token.length>=30&&token.length<=120){
  const foundAttempt=await db('sc_exam_submissions','select=*&publication_id='+eq(publication.id)+'&access_hash='+eq(hash(token))+'&limit=1');
  attempt=foundAttempt[0]||null;
 }
 if(!action&&req.method==='GET')return send(res,200,{exam:metadata,message:state==='scheduled'?'این آزمون هنوز آغاز نشده است.':state==='closed'?'مهلت شرکت در آزمون پایان یافته است.':''});
 if(action==='start'&&req.method==='POST'){
  limit(req,'start',12);if(state!=='open')fail(state==='scheduled'?423:410,state==='scheduled'?'زمان شرکت در آزمون هنوز نرسیده است.':'مهلت شرکت در این آزمون پایان یافته است.');
  const b=await input(req,8000),studentName=typeof b.studentName==='string'?b.studentName.trim():'',className=typeof b.className==='string'?b.className.trim():'';
  if(studentName.length<2||studentName.length>80)fail(400,'نام نمایشی باید بین ۲ تا ۸۰ نویسه باشد.');
  if(className.length>50)fail(400,'نام کلاس بیش از اندازه طولانی است.');
  const now=Date.now();let deadline=publication.duration_minutes?now+Number(publication.duration_minutes)*60000:null;
  if(publication.end_at&&(!deadline||publication.end_at<deadline))deadline=publication.end_at;
  const raw=randomToken(32),id=randomUUID(),presentation=presentationFor(exam,publication);
  await db('sc_exam_submissions','', 'POST',{id,publication_id:publication.id,access_hash:hash(raw),student_name:studentName,class_name:className,started_at:now,deadline_at:deadline,presentation,answers:{},manual_scores:{},auto_score:0,manual_score:0,max_score:exam.questions.reduce((sum,q)=>sum+Number(q.points??1),0),status:'in_progress',elapsed_seconds:0,last_activity:now});
  return send(res,201,{attemptToken:raw,startedAt:now,deadlineAt:deadline,exam:{...metadata,questions:presentation}});
 }
 if(action==='attempt'&&req.method==='GET'){
  if(!attempt)fail(401,'جلسهٔ آزمون پیدا نشد؛ کد را دوباره وارد کن.');
  const recordingRows=metadata.screenRecordingEnabled?await db('sc_exam_recordings','select=status&submission_id='+eq(attempt.id)+'&limit=1'):[];
  return send(res,200,{submitted:!!attempt.submitted_at,deadlineAt:attempt.deadline_at,startedAt:attempt.started_at,exam:{...metadata,questions:attempt.presentation},result:studentResult(attempt,publication),answers:attempt.answers||{},recordingStatus:recordingRows[0]?.status||null});
 }
 if(action==='attempt'&&req.method==='PUT'){
  if(!attempt)fail(401,'جلسهٔ آزمون پیدا نشد؛ کد را دوباره وارد کن.');
  if(attempt.submitted_at)fail(409,'پاسخ‌های این آزمون قبلاً ثبت نهایی شده‌اند.');
  const now=Date.now();if(attempt.deadline_at&&now>attempt.deadline_at+60000)fail(410,'مهلت ذخیرهٔ پاسخ‌ها پایان یافته است.');
  limit(req,'autosave',60);
  const b=await input(req,30000);if(!object(b.answers))fail(400,'ساختار پاسخ‌ها معتبر نیست.');
  const scored=scoreFor(exam,b.answers);
  const updated=await db('sc_exam_submissions','id='+eq(attempt.id)+'&submitted_at=is.null','PATCH',{answers:scored.cleanAnswers,last_activity:now});
  if(!updated.length)fail(409,'این آزمون قبلاً ثبت نهایی شده است.');
  return send(res,200,{ok:true,savedAt:now});
 }
 if(action==='integrity'&&req.method==='POST'){
  if(!attempt)fail(401,'جلسهٔ آزمون معتبر نیست.');
  if(!publication.integrity_monitoring)fail(403,'گزارش تمرکز برای این آزمون فعال نیست.');
  if(attempt.submitted_at)fail(409,'آزمون ثبت نهایی شده است.');
  const now=Date.now();if(attempt.deadline_at&&now>attempt.deadline_at+60000)fail(410,'مهلت آزمون پایان یافته است.');
  limit(req,'integrity',30);
  const b=await input(req,2000),allowed=new Set(['tab_hidden','window_blur']),events=Array.isArray(b.events)?b.events:[b.type];
  if(!events.length||events.length>3||events.some(type=>!allowed.has(type)))fail(400,'نوع رخداد تمرکز معتبر نیست.');
  const existingEvents=await db('sc_exam_integrity_events','select=event_type,occurred_at&submission_id='+eq(attempt.id)+'&order=occurred_at.desc&limit=20');
  const recent=new Set(existingEvents.filter(event=>Number(event.occurred_at)>now-4000).map(event=>event.event_type));
  const rows=[];
  for(const type of events){if(recent.has(type))continue;recent.add(type);rows.push({id:randomUUID(),publication_id:publication.id,submission_id:attempt.id,event_type:type,occurred_at:now});}
  await db('sc_exam_submissions','id='+eq(attempt.id)+'&submitted_at=is.null','PATCH',{last_activity:now});
  if(rows.length)await db('sc_exam_integrity_events','','POST',rows);
  return send(res,202,{ok:true,accepted:rows.length,recordedAt:now});
 }
 if(action==='recording-init'&&req.method==='POST'){
  if(!attempt)fail(401,'جلسهٔ آزمون معتبر نیست.');
  if(!publication.screen_recording_enabled)fail(403,'درخواست ضبط صفحه برای این آزمون فعال نیست.');
  if(attempt.submitted_at)fail(409,'آزمون ثبت نهایی شده است.');
  const now=Date.now();
  if(attempt.deadline_at&&now>attempt.deadline_at+60000)fail(410,'مهلت آزمون پایان یافته است.');
  const b=await input(req,4000);
  if(b.consent!==true)fail(400,'برای ضبط باید اجازهٔ روشن دانش‌آموز ثبت شود.');
  const scope=b.scope==='screen_only'?'screen_only':b.scope==='screen_and_system_audio'?'screen_and_system_audio':null;
  const mimeType=['video/webm','video/mp4','video/quicktime'].includes(b.mimeType)?b.mimeType:null;
  if(!scope||!mimeType)fail(400,'نوع ضبط یا محدودهٔ اجازه معتبر نیست.');
  const extension=mimeType==='video/webm'?'webm':mimeType==='video/quicktime'?'mov':'mp4';
  const previous=await db('sc_exam_recordings','select=id,storage_path,status&submission_id='+eq(attempt.id)+'&limit=1');
  if(previous[0]?.status==='ready')fail(409,'برای این تلاش، ویدئو قبلاً ثبت شده است.');
  if(previous[0]?.status==='uploading')fail(409,'بارگذاری قبلی هنوز تعیین تکلیف نشده است؛ صفحه را تازه‌سازی نکن و با آموزگار هماهنگ کن.');
  if(previous[0]?.status==='failed'){
   try{await deleteRecordingObject(previous[0].storage_path);}catch{}
   await db('sc_exam_recordings','id='+eq(previous[0].id),'DELETE');
  }
  const id=randomUUID(),storagePath='sessions/'+publication.id+'/'+attempt.id+'/'+id+'.'+extension;
  const uploadUrl=await createRecordingUploadUrl(storagePath);
  await db('sc_exam_recordings','','POST',{id,publication_id:publication.id,submission_id:attempt.id,storage_path:storagePath,mime_type:mimeType,size_bytes:0,status:'uploading',consent_at:now,consent_scope:scope,created_at:now,is_demo:false});
  return send(res,201,{recordingId:id,uploadUrl,maxBytes:104857600});
 }
 if(action==='recording-complete'&&req.method==='POST'){
  if(!attempt)fail(401,'جلسهٔ آزمون معتبر نیست.');
  if(attempt.submitted_at)fail(409,'آزمون ثبت نهایی شده است.');
  const b=await input(req,4000),size=Number(b.sizeBytes),duration=Number(b.durationSeconds);
  if(typeof b.recordingId!=='string'||!Number.isInteger(size)||size<1024||size>104857600||!Number.isFinite(duration)||duration<1||duration>10800)fail(400,'اندازه یا مدت ویدئو معتبر نیست.');
  const rows=await db('sc_exam_recordings','select=id,publication_id,submission_id,status,storage_path&id='+eq(b.recordingId)+'&submission_id='+eq(attempt.id)+'&publication_id='+eq(publication.id)+'&limit=1');
  const row=rows[0];if(!row)fail(404,'جلسهٔ ضبط پیدا نشد.');
  if(row.status==='ready')return send(res,200,{ok:true,recordingId:row.id});
  // Signing a private download URL also verifies that the uploaded object exists.
  await createRecordingDownloadUrl(row.storage_path,60);
  const updated=await db('sc_exam_recordings','id='+eq(row.id)+'&submission_id='+eq(attempt.id),'PATCH',{size_bytes:size,duration_seconds:Math.round(duration),status:'ready',uploaded_at:Date.now()});
  if(!updated.length)fail(409,'وضعیت بارگذاری ویدئو تغییر کرده است.');
  await db('sc_exam_submissions','id='+eq(attempt.id),'PATCH',{last_activity:Date.now()});
  return send(res,200,{ok:true,recordingId:row.id});
 }
 if(action==='recording-failed'&&req.method==='POST'){
  if(!attempt)fail(401,'جلسهٔ آزمون معتبر نیست.');
  const b=await input(req,2000);
  if(typeof b.recordingId!=='string')fail(400,'شناسهٔ ضبط معتبر نیست.');
  const rows=await db('sc_exam_recordings','select=id,status&id='+eq(b.recordingId)+'&submission_id='+eq(attempt.id)+'&publication_id='+eq(publication.id)+'&limit=1');
  if(!rows[0])fail(404,'جلسهٔ ضبط پیدا نشد.');
  if(rows[0].status!=='ready')await db('sc_exam_recordings','id='+eq(rows[0].id),'PATCH',{status:'failed'});
  return send(res,200,{ok:true});
 }
 if(action==='heartbeat'&&req.method==='POST'){
  if(!attempt)fail(401,'جلسهٔ آزمون معتبر نیست.');
  if(attempt.submitted_at)fail(409,'آزمون ثبت نهایی شده است.');
  const now=Date.now();if(attempt.deadline_at&&now>attempt.deadline_at+60000)fail(410,'مهلت آزمون پایان یافته است.');
  limit(req,'heartbeat',10);
  const updated=await db('sc_exam_submissions','id='+eq(attempt.id)+'&submitted_at=is.null','PATCH',{last_activity:now});
  if(!updated.length)fail(409,'جلسهٔ آزمون بسته شده است.');
  return send(res,200,{ok:true,lastActivity:now});
 }
 if(action==='submit'&&req.method==='POST'){
  limit(req,'submit',18);if(!attempt)fail(401,'جلسهٔ آزمون معتبر نیست؛ آزمون را دوباره آغاز کن.');
  if(attempt.submitted_at)return send(res,200,{ok:true,submitted:true,result:studentResult(attempt,publication)});
  const now=Date.now();if(attempt.deadline_at&&now>attempt.deadline_at+60000)fail(410,'مهلت ثبت پاسخ پایان یافته است؛ با آموزگار هماهنگ کن.');
  const b=await input(req,30000);if(!object(b.answers))fail(400,'ساختار پاسخ‌ها معتبر نیست.');
  const scored=scoreFor(exam,b.answers),elapsed=Math.max(0,Math.min(86400,Math.floor((now-Number(attempt.started_at))/1000))),nextStatus=scored.shortCount?'needs_review':'graded';
  const updated=await db('sc_exam_submissions','id='+eq(attempt.id)+'&submitted_at=is.null','PATCH',{submitted_at:now,answers:scored.cleanAnswers,auto_score:scored.autoScore,manual_score:0,manual_scores:{},status:nextStatus,elapsed_seconds:elapsed,last_activity:now});
  if(!updated.length){const latest=await db('sc_exam_submissions','id='+eq(attempt.id)+'&limit=1');return send(res,200,{ok:true,submitted:true,result:studentResult(latest[0],publication)});}
  const row=updated[0];return send(res,200,{ok:true,submitted:true,result:studentResult(row,publication)});
 }
 fail(404,'درخواست آزمون معتبر نیست.');
}
export async function exams(req,res,path){
 if(path.startsWith('/exams/'))return await publicRoute(req,res,path);
 const u=await requireUser(req,['teacher','admin']),method=req.method;
 const recordingPlay=path.match(/^\/exam-recordings\/([0-9a-f-]{36})\/play-url$/);
 if(recordingPlay&&method==='GET'){
  const id=recordingPlay[1];
  const rows=await db('sc_exam_recordings','select=id,publication_id,storage_path,status&id='+eq(id)+'&limit=1');
  const row=rows[0];if(!row||row.status!=='ready')throw new ApiError(404,'ویدئوی ثبت‌شده پیدا نشد.');
  const pubs=await db('sc_exam_publications','select=owner&id='+eq(row.publication_id)+'&limit=1');
  if(!pubs[0]||(u.role!=='admin'&&Number(pubs[0].owner)!==Number(u.id)))throw new ApiError(404,'ویدئو پیدا نشد.');
  const url=await createRecordingDownloadUrl(row.storage_path,600);
  return send(res,200,{url,expiresIn:600});
 }
 const recordingDelete=path.match(/^\/exam-recordings\/([0-9a-f-]{36})$/);
 if(recordingDelete&&method==='DELETE'){
  const id=recordingDelete[1];
  const rows=await db('sc_exam_recordings','select=id,publication_id,storage_path&id='+eq(id)+'&limit=1');
  const row=rows[0];if(!row)throw new ApiError(404,'ویدئو پیدا نشد.');
  const pubs=await db('sc_exam_publications','select=owner&id='+eq(row.publication_id)+'&limit=1');
  if(!pubs[0]||(u.role!=='admin'&&Number(pubs[0].owner)!==Number(u.id)))throw new ApiError(404,'ویدئو پیدا نشد.');
  await deleteRecordingObject(row.storage_path);
  await db('sc_exam_recordings','id='+eq(id),'DELETE');
  return send(res,200,{ok:true});
 }
 if(path==='/exam-recordings'&&method==='GET'){
  const publications=u.role==='admin'
   ? await db('sc_exam_publications','select=id,exam_id,code&order=updated.desc&limit=1000')
   : await db('sc_exam_publications','select=id,exam_id,code&owner='+eq(u.id)+'&order=updated.desc&limit=1000');
  const publicationIds=publications.map(row=>row.id);
  if(!publicationIds.length)return send(res,200,{recordings:[{id:'demo-sample',examTitle:'نمونهٔ آزمایشی — ساختگی',examCode:'DEMO0000',studentName:'ویدئوی نمایشی (دانش‌آموز واقعی نیست)',className:'نمونهٔ سیستم',status:'ready',mimeType:'video/mp4',sizeBytes:10710,durationSeconds:8,createdAt:1798588800000,isDemo:true,demoUrl:'/demo-exam-recording.mp4'}],total:0,demoCount:1});
  const inFilter=values=>'in.('+values.map(value=>String(value)).join(',')+')';
  const recordings=await db('sc_exam_recordings',
   'select=id,publication_id,submission_id,mime_type,size_bytes,duration_seconds,status,created_at,consent_at,consent_scope,is_demo' +
   '&publication_id='+inFilter(publicationIds)+'&status=neq.deleted&order=created_at.desc&limit=200');
  const submissionIds=[...new Set(recordings.map(row=>row.submission_id))];
  const examIds=[...new Set(publications.map(row=>row.exam_id))];
  const [submissions,exams]=await Promise.all([
   db('sc_exam_submissions','select=id,student_name,class_name&id='+inFilter(submissionIds)),
   db('sc_teacher_exams','select=id,title&id='+inFilter(examIds))
  ]);
  const publicationById=new Map(publications.map(row=>[row.id,row]));
  const submissionById=new Map(submissions.map(row=>[row.id,row]));
  const examById=new Map(exams.map(row=>[row.id,row]));
  const safe=recordings.map(row=>{
   const publication=publicationById.get(row.publication_id);
   const submission=submissionById.get(row.submission_id);
   return {
    id:row.id,examTitle:examById.get(publication?.exam_id)?.title||'آزمون بدون عنوان',isDemo:!!row.is_demo,
    examCode:publication?.code||'',studentName:submission?.student_name||'دانش‌آموز',
    className:submission?.class_name||'',status:row.status,mimeType:row.mime_type,
    sizeBytes:Number(row.size_bytes||0),durationSeconds:row.duration_seconds==null?null:Number(row.duration_seconds),
    createdAt:Number(row.created_at||0),consentAt:Number(row.consent_at||0),consentScope:row.consent_scope,isDemo:!!row.is_demo
   };
  });
  const demo={id:'demo-sample',examTitle:'نمونهٔ آزمایشی — ساختگی',examCode:'DEMO0000',studentName:'ویدئوی نمایشی (دانش‌آموز واقعی نیست)',className:'نمونهٔ سیستم',status:'ready',mimeType:'video/mp4',sizeBytes:10710,durationSeconds:8,createdAt:1798588800000,isDemo:true,demoUrl:'/demo-exam-recording.mp4'};
  const recordings=[demo,...safe];
  return send(res,200,{recordings,total:safe.length,demoCount:1});
 }
 if(path==='/teacher-exams/question-bank'&&method==='GET'){
  const rows=await db('sc_exam_question_bank','select=*&owner='+eq(u.id)+'&order=updated.desc&limit=1000');
  return send(res,200,{questions:rows.map(row=>({id:row.id,subject:row.subject,grade:row.grade,topic:row.topic,question:row.question,tags:row.tags||[],created:row.created,updated:row.updated})),total:rows.length,subjects:SUBJECTS});
 }
 if(path==='/teacher-exams/question-bank/bulk'&&method==='POST'){
  const b=await input(req,100000);
  if(!SUBJECTS.includes(b.subject))throw new ApiError(400,'درس بانک سؤال معتبر نیست.');
  if(!Number.isInteger(b.grade)||b.grade<1||b.grade>9)throw new ApiError(400,'پایهٔ بانک سؤال معتبر نیست.');
  const clean=(raw,min,max,label)=>{if(typeof raw!=='string')throw new ApiError(400,label+' معتبر نیست.');const value=raw.trim();if(value.length<min||value.length>max)throw new ApiError(400,label+' طول معتبر ندارد.');return value;};
  const topic=clean(b.topic??'',0,300,'موضوع'),defaultTags=b.tags??[];
  const cleanTags=tags=>{if(!Array.isArray(tags)||tags.length>8)throw new ApiError(400,'حداکثر ۸ برچسب مجاز است.');return [...new Set(tags.map(tag=>clean(tag,1,30,'برچسب')))]};
  if(!Array.isArray(b.questions)||b.questions.length<1||b.questions.length>50)throw new ApiError(400,'در هر بار می‌توان ۱ تا ۵۰ سؤال ذخیره کرد.');
  const current=await db('sc_exam_question_bank','select=prompt_key&owner='+eq(u.id)+'&limit=5000');
  const known=new Set(current.map(row=>row.prompt_key));const rows=[];let duplicates=0;const now=Date.now();
  for(const raw of b.questions){const question=bankQuestion(raw?.question??raw),key=bankKey(question.prompt),tags=cleanTags(raw?.tags??defaultTags);if(known.has(key)){duplicates++;continue;}known.add(key);rows.push({id:randomUUID(),owner:u.id,subject:b.subject,grade:b.grade,topic,prompt_key:key,question,tags,created:now,updated:now});}
  if(rows.length)await db('sc_exam_question_bank','','POST',rows);
  const all=await db('sc_exam_question_bank','select=id&owner='+eq(u.id)+'&limit=5000');
  return send(res,200,{ok:true,inserted:rows.length,duplicates,total:all.length});
 }
 const bankDelete=path.match(/^\/teacher-exams\/question-bank\/([0-9a-f-]{36})$/);
 if(bankDelete&&method==='DELETE'){
  const deleted=await db('sc_exam_question_bank','id='+eq(bankDelete[1])+'&owner='+eq(u.id),'DELETE');
  if(!deleted.length)throw new ApiError(404,'سؤال بانک پیدا نشد.');
  return send(res,200,{ok:true});
 }
 const m=path.match(/^\/teacher-exams\/([0-9a-f-]{36})(?:\/(publish|publication|results)(?:\/([0-9a-f-]{36})(?:\/(grade))?)?)?$/);
 if(m){
  const [,examId,action,submissionId,gradeAction]=m;
  const examRows=await db('sc_teacher_exams','select=*&id='+eq(examId)+'&owner='+eq(u.id)+'&limit=1'),examRecord=examRows[0];
  if(!examRecord)throw new ApiError(404,'آزمون پیدا نشد.');
  const existingRows=await db('sc_exam_publications','select=*&exam_id='+eq(examId)+'&owner='+eq(u.id)+'&limit=1'),existing=existingRows[0]||null;
  if(action==='publish'&&method==='POST'){
   const b=await input(req,8000),duration=Number(b.durationMinutes??0),startsAt=b.startsAt==null||b.startsAt===''?null:Number(b.startsAt),endsAt=b.endsAt==null||b.endsAt===''?null:Number(b.endsAt);
   if(!Number.isInteger(duration)||duration<0||duration>180)throw new ApiError(400,'مدت آزمون باید از صفر تا ۱۸۰ دقیقه باشد.');
   if((startsAt!==null&&(!Number.isFinite(startsAt)||startsAt<0))||(endsAt!==null&&(!Number.isFinite(endsAt)||endsAt<0))||(startsAt!==null&&endsAt!==null&&endsAt<=startsAt))throw new ApiError(400,'زمان شروع و پایان آزمون معتبر نیست.');
   const now=Date.now(),values={duration_minutes:duration,shuffle_questions:!!b.shuffleQuestions,shuffle_options:!!b.shuffleOptions,show_results:b.showResults!==false,integrity_monitoring:!!b.integrityMonitoring,screen_recording_enabled:!!b.screenRecordingEnabled,start_at:startsAt,end_at:endsAt,exam_body:examRecord.body,active:true,updated:now};
   if(existing){await db('sc_exam_publications','id='+eq(existing.id)+'&owner='+eq(u.id),'PATCH',values);existingRows[0]={...existing,...values};}
   else{
    const code=codeOf(),row={id:randomUUID(),exam_id:examId,owner:u.id,code,...values,created:now};
    try{await db('sc_exam_publications','','POST',row);}catch(e){if(e.status===409)throw new ApiError(409,'کد آزمون تکراری شد؛ دوباره انتشار را بزن.');throw e;}
    existingRows[0]=row;
   }
   const publication=existingRows[0];return send(res,200,{publication:publicPublication(publication),url:'/take-exam/?code='+publication.code});
  }
  if(action==='publication'&&method==='GET'){
   const publication=existing;const count=publication?await db('sc_exam_submissions','select=id&publication_id='+eq(publication.id)+'&status=neq.in_progress&limit=1000'):[];
   return send(res,200,{publication:publication?publicPublication(publication):null,submissions:count.length});
  }
  if(action==='publication'&&method==='PUT'){
   if(!existing)throw new ApiError(404,'این آزمون هنوز منتشر نشده است.');
   const b=await input(req,4000);if(typeof b.active!=='boolean')throw new ApiError(400,'وضعیت انتشار معتبر نیست.');
   await db('sc_exam_publications','id='+eq(existing.id)+'&owner='+eq(u.id),'PATCH',{active:b.active,updated:Date.now()});
   return send(res,200,{ok:true,active:b.active});
  }
  if(action==='results'&&method==='GET'&&!submissionId){
   if(!existing)return send(res,200,{results:[],total:0,active:[],analysis:[]});
   const [results,activeRows,events,answerRows]=await Promise.all([
    db('sc_exam_submissions','select=id,student_name,class_name,submitted_at,auto_score,manual_score,max_score,status,elapsed_seconds,last_activity&publication_id='+eq(existing.id)+'&status=neq.in_progress&order=submitted_at.desc&limit=300'),
    db('sc_exam_submissions','select=id,student_name,class_name,started_at,last_activity,status&publication_id='+eq(existing.id)+'&status=eq.in_progress&order=last_activity.desc&limit=300'),
    db('sc_exam_integrity_events','select=submission_id&publication_id='+eq(existing.id)+'&limit=10000'),
    db('sc_exam_submissions','select=answers&publication_id='+eq(existing.id)+'&status=neq.in_progress&limit=300')
   ]);
   const counts=new Map();for(const event of events)counts.set(event.submission_id,(counts.get(event.submission_id)||0)+1);
   const enriched=results.map(row=>({...row,integrity_events:counts.get(row.id)||0}));
   const active=activeRows.map(row=>({...row,integrity_events:counts.get(row.id)||0}));
   const exam=validateExam(existing.exam_body||examRecord.body);
   const analysis=answerRows.length?exam.questions.map((q,index)=>{
    let answered=0,correct=0;
    for(const row of answerRows){
     const a=row.answers?.[String(index)];
     const has=q.type==='choice'?object(a)&&Number.isInteger(a.choiceId):q.type==='boolean'?typeof a==='boolean':typeof a==='string'&&a.trim().length>0;
     if(has)answered++;
     if(q.type==='choice'&&a?.choiceId===q.correctIndex)correct++;
     if(q.type==='boolean'&&a===q.correctValue)correct++;
     if(q.type==='fill'&&has&&normalizeFillAnswer(a)===normalizeFillAnswer(q.answer))correct++;
    }
    return {index,prompt:q.prompt,type:q.type,skill:q.skill||'',submitted:answerRows.length,answered,correct,accuracy:q.type==='short'?null:Math.round(correct/Math.max(1,answerRows.length)*100)};
   }) : [];
   return send(res,200,{results:enriched,total:enriched.length,active,analysis});
  }
  if(action==='results'&&method==='GET'&&submissionId&&!gradeAction){
   if(!existing)throw new ApiError(404,'لینک آزمون پیدا نشد.');
   const found=await db('sc_exam_submissions','select=*&id='+eq(submissionId)+'&publication_id='+eq(existing.id)+'&limit=1'),row=found[0];
   if(!row||row.status==='in_progress')throw new ApiError(404,'پاسخ ثبت‌شده پیدا نشد.');
   const exam=validateExam(existing.exam_body||examRecord.body),answers=row.answers||{},manualScores=row.manual_scores||{};
   const questions=exam.questions.map((q,index)=>({index,type:q.type,prompt:q.prompt,skill:q.skill||'',cognitiveLevel:q.cognitiveLevel||'apply',answer:q.type==='choice'?answers[String(index)]?.choiceId??null:answers[String(index)]??'',options:q.type==='choice'?q.options:null,correctIndex:q.type==='choice'?q.correctIndex:null,correctValue:q.type==='boolean'?q.correctValue:null,expectedAnswer:q.type==='short'||q.type==='fill'?q.answer:null,points:Number(q.points??1),isCorrect:q.type==='choice'?answers[String(index)]?.choiceId===q.correctIndex:q.type==='boolean'?answers[String(index)]===q.correctValue:q.type==='fill'?!!answers[String(index)]&&normalizeFillAnswer(answers[String(index)])===normalizeFillAnswer(q.answer):null,manualScore:Object.hasOwn(manualScores,String(index))?manualScores[String(index)]:null,explanation:q.explanation||''}));
   const integrityEvents=await db('sc_exam_integrity_events','select=event_type,occurred_at&submission_id='+eq(row.id)+'&order=occurred_at.asc&limit=500');
   return send(res,200,{submission:{id:row.id,studentName:row.student_name,className:row.class_name,submittedAt:row.submitted_at,elapsedSeconds:row.elapsed_seconds,autoScore:row.auto_score,manualScore:row.manual_score,maxScore:row.max_score,status:row.status,integrityEvents,questions}});
  }
  if(action==='results'&&method==='POST'&&submissionId&&gradeAction==='grade'){
   if(!existing)throw new ApiError(404,'لینک آزمون پیدا نشد.');
   const found=await db('sc_exam_submissions','select=*&id='+eq(submissionId)+'&publication_id='+eq(existing.id)+'&limit=1'),row=found[0];
   if(!row||row.status==='in_progress')throw new ApiError(404,'پاسخ ثبت‌شده پیدا نشد.');
   const exam=validateExam(existing.exam_body||examRecord.body),b=await input(req,12000);
   if(!object(b.manualScores))throw new ApiError(400,'نمره‌های تشریحی معتبر نیستند.');
   const indexes=exam.questions.map((q,i)=>q.type==='short'?i:-1).filter(i=>i>=0),scores={};
   for(const index of indexes){const score=b.manualScores[String(index)];if(typeof score!=='number'||!Number.isFinite(score)||score<0||score>Number(exam.questions[index].points??1)||Math.abs(score*4-Math.round(score*4))>1e-8)throw new ApiError(400,'نمره باید بین صفر و بارم سؤال و با گام ۰٫۲۵ باشد.');scores[String(index)]=score;}
   const manualScore=Object.values(scores).reduce((sum,value)=>sum+value,0);
   await db('sc_exam_submissions','id='+eq(row.id)+'&publication_id='+eq(existing.id),'PATCH',{manual_scores:scores,manual_score:manualScore,status:'graded'});
   return send(res,200,{ok:true,manualScore,autoScore:row.auto_score,maxScore:row.max_score,percent:Math.round((Number(row.auto_score)+manualScore)/Math.max(1,Number(row.max_score))*100)});
  }
  throw new ApiError(404,'مسیر نتیجهٔ آزمون پیدا نشد.');
 }
 if(path==='/teacher-exams'&&method==='GET'){
  const rows=await db('sc_teacher_exams','select=id,title,subject,grade,count,revision,created,updated&owner='+eq(u.id)+'&order=updated.desc&limit=100');
  return send(res,200,{user:u,subjects:SUBJECTS,total:rows.length,exams:rows});
 }
 const idMatch=path.match(/^\/teacher-exams\/([0-9a-f-]{36})$/);
 const record=idMatch?(await db('sc_teacher_exams','select=*&id='+eq(idMatch[1])+'&owner='+eq(u.id)+'&limit=1'))[0]:null;
 if(idMatch){
  if(!record)throw new ApiError(404,'آزمون پیدا نشد.');
  if(method==='GET')return send(res,200,{id:record.id,revision:record.revision,exam:record.body,created:record.created,updated:record.updated});
  if(method==='DELETE'){await db('sc_teacher_exams','id='+eq(record.id)+'&owner='+eq(u.id),'DELETE');return send(res,200,{ok:true});}
 }
 if((!idMatch&&path==='/teacher-exams'&&method==='POST')||(idMatch&&method==='PUT')){
  const b=await input(req,110000),exam=validateExam(b.exam),now=Date.now();
  if(idMatch){
   if(b.revision!==record.revision)throw new ApiError(409,'نسخه آزمون تغییر کرده است.');
   const updated=await db('sc_teacher_exams','id='+eq(record.id)+'&owner='+eq(u.id)+'&revision='+eq(b.revision),'PATCH',{title:exam.title,subject:exam.subject,grade:exam.grade,count:exam.count,body:exam,revision:b.revision+1,updated:now});
   if(!updated.length)throw new ApiError(409,'نسخه آزمون تغییر کرده است.');
   // A published exam is an immutable student-facing version. Close its link
   // when the teacher edits the saved exam so new submissions cannot mix with
   // answers collected against the previous question set.
   const activePublication=(await db('sc_exam_publications','select=id,active&exam_id='+eq(record.id)+'&owner='+eq(u.id)+'&limit=1'))[0];
   if(activePublication?.active){
    await db('sc_exam_publications','id='+eq(activePublication.id)+'&owner='+eq(u.id),'PATCH',{active:false,updated:now});
   }
   return send(res,200,{id:record.id,revision:b.revision+1});
  }
  const id=randomUUID();await db('sc_teacher_exams','','POST',{id,owner:u.id,title:exam.title,subject:exam.subject,grade:exam.grade,count:exam.count,body:exam,created:now,updated:now,revision:1});
  return send(res,201,{id,revision:1});
 }
 throw new ApiError(404,'آدرس آزمون‌ساز معتبر نیست.');
}
));
 if(recordingPlay&&method==='GET'){
  const id=recordingPlay[1];
  const rows=await db('sc_exam_recordings','select=id,publication_id,storage_path,status&id='+eq(id)+'&limit=1');
  const row=rows[0];if(!row||row.status!=='ready')throw new ApiError(404,'ویدئوی ثبت‌شده پیدا نشد.');
  const pubs=await db('sc_exam_publications','select=owner&id='+eq(row.publication_id)+'&limit=1');
  if(!pubs[0]||(u.role!=='admin'&&Number(pubs[0].owner)!==Number(u.id)))throw new ApiError(404,'ویدئو پیدا نشد.');
  const url=await createRecordingDownloadUrl(row.storage_path,600);
  return send(res,200,{url,expiresIn:600});
 }
 const recordingDelete=path.match(/^\\/exam-recordings\\/([0-9a-f-]{36})$/);
 if(recordingDelete&&method==='DELETE'){
  const id=recordingDelete[1];
  const rows=await db('sc_exam_recordings','select=id,publication_id,storage_path&id='+eq(id)+'&limit=1');
  const row=rows[0];if(!row)throw new ApiError(404,'ویدئو پیدا نشد.');
  const pubs=await db('sc_exam_publications','select=owner&id='+eq(row.publication_id)+'&limit=1');
  if(!pubs[0]||(u.role!=='admin'&&Number(pubs[0].owner)!==Number(u.id)))throw new ApiError(404,'ویدئو پیدا نشد.');
  await deleteRecordingObject(row.storage_path);
  await db('sc_exam_recordings','id='+eq(id),'DELETE');
  return send(res,200,{ok:true});
 }
 if(path==='/exam-recordings'&&method==='GET'){
  const publications=u.role==='admin'
   ? await db('sc_exam_publications','select=id,exam_id,code&order=updated.desc&limit=1000')
   : await db('sc_exam_publications','select=id,exam_id,code&owner='+eq(u.id)+'&order=updated.desc&limit=1000');
  const publicationIds=publications.map(row=>row.id);
  if(!publicationIds.length)return send(res,200,{recordings:[],total:0});
  const inFilter=values=>'in.('+values.map(value=>String(value)).join(',')+')';
  const recordings=await db('sc_exam_recordings',
   'select=id,publication_id,submission_id,mime_type,size_bytes,duration_seconds,status,created_at,consent_at,consent_scope,is_demo' +
   '&publication_id='+inFilter(publicationIds)+'&status=neq.deleted&order=created_at.desc&limit=200');
  if(!recordings.length)return send(res,200,{recordings:[],total:0});
  const submissionIds=[...new Set(recordings.map(row=>row.submission_id))];
  const examIds=[...new Set(publications.map(row=>row.exam_id))];
  const [submissions,exams]=await Promise.all([
   db('sc_exam_submissions','select=id,student_name,class_name&id='+inFilter(submissionIds)),
   db('sc_teacher_exams','select=id,title&id='+inFilter(examIds))
  ]);
  const publicationById=new Map(publications.map(row=>[row.id,row]));
  const submissionById=new Map(submissions.map(row=>[row.id,row]));
  const examById=new Map(exams.map(row=>[row.id,row]));
  const safe=recordings.map(row=>{
   const publication=publicationById.get(row.publication_id);
   const submission=submissionById.get(row.submission_id);
   return {
    id:row.id,examTitle:examById.get(publication?.exam_id)?.title||'آزمون بدون عنوان',isDemo:!!row.is_demo,
    examCode:publication?.code||'',studentName:submission?.student_name||'دانش‌آموز',
    className:submission?.class_name||'',status:row.status,mimeType:row.mime_type,
    sizeBytes:Number(row.size_bytes||0),durationSeconds:row.duration_seconds==null?null:Number(row.duration_seconds),
    createdAt:Number(row.created_at||0)
   };
  });
  const demo={id:'demo-sample',examTitle:'نمونهٔ آزمایشی — ساختگی',examCode:'DEMO0000',studentName:'ویدئوی نمایشی (دانش‌آموز واقعی نیست)',className:'نمونهٔ سیستم',status:'ready',mimeType:'video/mp4',sizeBytes:10710,durationSeconds:8,createdAt:1798588800000,isDemo:true,demoUrl:'/demo-exam-recording.mp4'};
  const recordings=[demo,...safe];
  return send(res,200,{recordings,total:safe.length,demoCount:1});
 }
 if(path==='/teacher-exams/question-bank'&&method==='GET'){
  const rows=await db('sc_exam_question_bank','select=*&owner='+eq(u.id)+'&order=updated.desc&limit=1000');
  return send(res,200,{questions:rows.map(row=>({id:row.id,subject:row.subject,grade:row.grade,topic:row.topic,question:row.question,tags:row.tags||[],created:row.created,updated:row.updated})),total:rows.length,subjects:SUBJECTS});
 }
 if(path==='/teacher-exams/question-bank/bulk'&&method==='POST'){
  const b=await input(req,100000);
  if(!SUBJECTS.includes(b.subject))throw new ApiError(400,'درس بانک سؤال معتبر نیست.');
  if(!Number.isInteger(b.grade)||b.grade<1||b.grade>9)throw new ApiError(400,'پایهٔ بانک سؤال معتبر نیست.');
  const clean=(raw,min,max,label)=>{if(typeof raw!=='string')throw new ApiError(400,label+' معتبر نیست.');const value=raw.trim();if(value.length<min||value.length>max)throw new ApiError(400,label+' طول معتبر ندارد.');return value;};
  const topic=clean(b.topic??'',0,300,'موضوع'),defaultTags=b.tags??[];
  const cleanTags=tags=>{if(!Array.isArray(tags)||tags.length>8)throw new ApiError(400,'حداکثر ۸ برچسب مجاز است.');return [...new Set(tags.map(tag=>clean(tag,1,30,'برچسب')))]};
  if(!Array.isArray(b.questions)||b.questions.length<1||b.questions.length>50)throw new ApiError(400,'در هر بار می‌توان ۱ تا ۵۰ سؤال ذخیره کرد.');
  const current=await db('sc_exam_question_bank','select=prompt_key&owner='+eq(u.id)+'&limit=5000');
  const known=new Set(current.map(row=>row.prompt_key));const rows=[];let duplicates=0;const now=Date.now();
  for(const raw of b.questions){const question=bankQuestion(raw?.question??raw),key=bankKey(question.prompt),tags=cleanTags(raw?.tags??defaultTags);if(known.has(key)){duplicates++;continue;}known.add(key);rows.push({id:randomUUID(),owner:u.id,subject:b.subject,grade:b.grade,topic,prompt_key:key,question,tags,created:now,updated:now});}
  if(rows.length)await db('sc_exam_question_bank','','POST',rows);
  const all=await db('sc_exam_question_bank','select=id&owner='+eq(u.id)+'&limit=5000');
  return send(res,200,{ok:true,inserted:rows.length,duplicates,total:all.length});
 }
 const bankDelete=path.match(/^\/teacher-exams\/question-bank\/([0-9a-f-]{36})$/);
 if(bankDelete&&method==='DELETE'){
  const deleted=await db('sc_exam_question_bank','id='+eq(bankDelete[1])+'&owner='+eq(u.id),'DELETE');
  if(!deleted.length)throw new ApiError(404,'سؤال بانک پیدا نشد.');
  return send(res,200,{ok:true});
 }
 const m=path.match(/^\/teacher-exams\/([0-9a-f-]{36})(?:\/(publish|publication|results)(?:\/([0-9a-f-]{36})(?:\/(grade))?)?)?$/);
 if(m){
  const [,examId,action,submissionId,gradeAction]=m;
  const examRows=await db('sc_teacher_exams','select=*&id='+eq(examId)+'&owner='+eq(u.id)+'&limit=1'),examRecord=examRows[0];
  if(!examRecord)throw new ApiError(404,'آزمون پیدا نشد.');
  const existingRows=await db('sc_exam_publications','select=*&exam_id='+eq(examId)+'&owner='+eq(u.id)+'&limit=1'),existing=existingRows[0]||null;
  if(action==='publish'&&method==='POST'){
   const b=await input(req,8000),duration=Number(b.durationMinutes??0),startsAt=b.startsAt==null||b.startsAt===''?null:Number(b.startsAt),endsAt=b.endsAt==null||b.endsAt===''?null:Number(b.endsAt);
   if(!Number.isInteger(duration)||duration<0||duration>180)throw new ApiError(400,'مدت آزمون باید از صفر تا ۱۸۰ دقیقه باشد.');
   if((startsAt!==null&&(!Number.isFinite(startsAt)||startsAt<0))||(endsAt!==null&&(!Number.isFinite(endsAt)||endsAt<0))||(startsAt!==null&&endsAt!==null&&endsAt<=startsAt))throw new ApiError(400,'زمان شروع و پایان آزمون معتبر نیست.');
   const now=Date.now(),values={duration_minutes:duration,shuffle_questions:!!b.shuffleQuestions,shuffle_options:!!b.shuffleOptions,show_results:b.showResults!==false,integrity_monitoring:!!b.integrityMonitoring,screen_recording_enabled:!!b.screenRecordingEnabled,start_at:startsAt,end_at:endsAt,exam_body:examRecord.body,active:true,updated:now};
   if(existing){await db('sc_exam_publications','id='+eq(existing.id)+'&owner='+eq(u.id),'PATCH',values);existingRows[0]={...existing,...values};}
   else{
    const code=codeOf(),row={id:randomUUID(),exam_id:examId,owner:u.id,code,...values,created:now};
    try{await db('sc_exam_publications','','POST',row);}catch(e){if(e.status===409)throw new ApiError(409,'کد آزمون تکراری شد؛ دوباره انتشار را بزن.');throw e;}
    existingRows[0]=row;
   }
   const publication=existingRows[0];return send(res,200,{publication:publicPublication(publication),url:'/take-exam/?code='+publication.code});
  }
  if(action==='publication'&&method==='GET'){
   const publication=existing;const count=publication?await db('sc_exam_submissions','select=id&publication_id='+eq(publication.id)+'&status=neq.in_progress&limit=1000'):[];
   return send(res,200,{publication:publication?publicPublication(publication):null,submissions:count.length});
  }
  if(action==='publication'&&method==='PUT'){
   if(!existing)throw new ApiError(404,'این آزمون هنوز منتشر نشده است.');
   const b=await input(req,4000);if(typeof b.active!=='boolean')throw new ApiError(400,'وضعیت انتشار معتبر نیست.');
   await db('sc_exam_publications','id='+eq(existing.id)+'&owner='+eq(u.id),'PATCH',{active:b.active,updated:Date.now()});
   return send(res,200,{ok:true,active:b.active});
  }
  if(action==='results'&&method==='GET'&&!submissionId){
   if(!existing)return send(res,200,{results:[],total:0,active:[],analysis:[]});
   const [results,activeRows,events,answerRows]=await Promise.all([
    db('sc_exam_submissions','select=id,student_name,class_name,submitted_at,auto_score,manual_score,max_score,status,elapsed_seconds,last_activity&publication_id='+eq(existing.id)+'&status=neq.in_progress&order=submitted_at.desc&limit=300'),
    db('sc_exam_submissions','select=id,student_name,class_name,started_at,last_activity,status&publication_id='+eq(existing.id)+'&status=eq.in_progress&order=last_activity.desc&limit=300'),
    db('sc_exam_integrity_events','select=submission_id&publication_id='+eq(existing.id)+'&limit=10000'),
    db('sc_exam_submissions','select=answers&publication_id='+eq(existing.id)+'&status=neq.in_progress&limit=300')
   ]);
   const counts=new Map();for(const event of events)counts.set(event.submission_id,(counts.get(event.submission_id)||0)+1);
   const enriched=results.map(row=>({...row,integrity_events:counts.get(row.id)||0}));
   const active=activeRows.map(row=>({...row,integrity_events:counts.get(row.id)||0}));
   const exam=validateExam(existing.exam_body||examRecord.body);
   const analysis=answerRows.length?exam.questions.map((q,index)=>{
    let answered=0,correct=0;
    for(const row of answerRows){
     const a=row.answers?.[String(index)];
     const has=q.type==='choice'?object(a)&&Number.isInteger(a.choiceId):q.type==='boolean'?typeof a==='boolean':typeof a==='string'&&a.trim().length>0;
     if(has)answered++;
     if(q.type==='choice'&&a?.choiceId===q.correctIndex)correct++;
     if(q.type==='boolean'&&a===q.correctValue)correct++;
     if(q.type==='fill'&&has&&normalizeFillAnswer(a)===normalizeFillAnswer(q.answer))correct++;
    }
    return {index,prompt:q.prompt,type:q.type,skill:q.skill||'',submitted:answerRows.length,answered,correct,accuracy:q.type==='short'?null:Math.round(correct/Math.max(1,answerRows.length)*100)};
   }) : [];
   return send(res,200,{results:enriched,total:enriched.length,active,analysis});
  }
  if(action==='results'&&method==='GET'&&submissionId&&!gradeAction){
   if(!existing)throw new ApiError(404,'لینک آزمون پیدا نشد.');
   const found=await db('sc_exam_submissions','select=*&id='+eq(submissionId)+'&publication_id='+eq(existing.id)+'&limit=1'),row=found[0];
   if(!row||row.status==='in_progress')throw new ApiError(404,'پاسخ ثبت‌شده پیدا نشد.');
   const exam=validateExam(existing.exam_body||examRecord.body),answers=row.answers||{},manualScores=row.manual_scores||{};
   const questions=exam.questions.map((q,index)=>({index,type:q.type,prompt:q.prompt,skill:q.skill||'',cognitiveLevel:q.cognitiveLevel||'apply',answer:q.type==='choice'?answers[String(index)]?.choiceId??null:answers[String(index)]??'',options:q.type==='choice'?q.options:null,correctIndex:q.type==='choice'?q.correctIndex:null,correctValue:q.type==='boolean'?q.correctValue:null,expectedAnswer:q.type==='short'||q.type==='fill'?q.answer:null,points:Number(q.points??1),isCorrect:q.type==='choice'?answers[String(index)]?.choiceId===q.correctIndex:q.type==='boolean'?answers[String(index)]===q.correctValue:q.type==='fill'?!!answers[String(index)]&&normalizeFillAnswer(answers[String(index)])===normalizeFillAnswer(q.answer):null,manualScore:Object.hasOwn(manualScores,String(index))?manualScores[String(index)]:null,explanation:q.explanation||''}));
   const integrityEvents=await db('sc_exam_integrity_events','select=event_type,occurred_at&submission_id='+eq(row.id)+'&order=occurred_at.asc&limit=500');
   return send(res,200,{submission:{id:row.id,studentName:row.student_name,className:row.class_name,submittedAt:row.submitted_at,elapsedSeconds:row.elapsed_seconds,autoScore:row.auto_score,manualScore:row.manual_score,maxScore:row.max_score,status:row.status,integrityEvents,questions}});
  }
  if(action==='results'&&method==='POST'&&submissionId&&gradeAction==='grade'){
   if(!existing)throw new ApiError(404,'لینک آزمون پیدا نشد.');
   const found=await db('sc_exam_submissions','select=*&id='+eq(submissionId)+'&publication_id='+eq(existing.id)+'&limit=1'),row=found[0];
   if(!row||row.status==='in_progress')throw new ApiError(404,'پاسخ ثبت‌شده پیدا نشد.');
   const exam=validateExam(existing.exam_body||examRecord.body),b=await input(req,12000);
   if(!object(b.manualScores))throw new ApiError(400,'نمره‌های تشریحی معتبر نیستند.');
   const indexes=exam.questions.map((q,i)=>q.type==='short'?i:-1).filter(i=>i>=0),scores={};
   for(const index of indexes){const score=b.manualScores[String(index)];if(typeof score!=='number'||!Number.isFinite(score)||score<0||score>Number(exam.questions[index].points??1)||Math.abs(score*4-Math.round(score*4))>1e-8)throw new ApiError(400,'نمره باید بین صفر و بارم سؤال و با گام ۰٫۲۵ باشد.');scores[String(index)]=score;}
   const manualScore=Object.values(scores).reduce((sum,value)=>sum+value,0);
   await db('sc_exam_submissions','id='+eq(row.id)+'&publication_id='+eq(existing.id),'PATCH',{manual_scores:scores,manual_score:manualScore,status:'graded'});
   return send(res,200,{ok:true,manualScore,autoScore:row.auto_score,maxScore:row.max_score,percent:Math.round((Number(row.auto_score)+manualScore)/Math.max(1,Number(row.max_score))*100)});
  }
  throw new ApiError(404,'مسیر نتیجهٔ آزمون پیدا نشد.');
 }
 if(path==='/teacher-exams'&&method==='GET'){
  const rows=await db('sc_teacher_exams','select=id,title,subject,grade,count,revision,created,updated&owner='+eq(u.id)+'&order=updated.desc&limit=100');
  return send(res,200,{user:u,subjects:SUBJECTS,total:rows.length,exams:rows});
 }
 const idMatch=path.match(/^\/teacher-exams\/([0-9a-f-]{36})$/);
 const record=idMatch?(await db('sc_teacher_exams','select=*&id='+eq(idMatch[1])+'&owner='+eq(u.id)+'&limit=1'))[0]:null;
 if(idMatch){
  if(!record)throw new ApiError(404,'آزمون پیدا نشد.');
  if(method==='GET')return send(res,200,{id:record.id,revision:record.revision,exam:record.body,created:record.created,updated:record.updated});
  if(method==='DELETE'){await db('sc_teacher_exams','id='+eq(record.id)+'&owner='+eq(u.id),'DELETE');return send(res,200,{ok:true});}
 }
 if((!idMatch&&path==='/teacher-exams'&&method==='POST')||(idMatch&&method==='PUT')){
  const b=await input(req,110000),exam=validateExam(b.exam),now=Date.now();
  if(idMatch){
   if(b.revision!==record.revision)throw new ApiError(409,'نسخه آزمون تغییر کرده است.');
   const updated=await db('sc_teacher_exams','id='+eq(record.id)+'&owner='+eq(u.id)+'&revision='+eq(b.revision),'PATCH',{title:exam.title,subject:exam.subject,grade:exam.grade,count:exam.count,body:exam,revision:b.revision+1,updated:now});
   if(!updated.length)throw new ApiError(409,'نسخه آزمون تغییر کرده است.');
   // A published exam is an immutable student-facing version. Close its link
   // when the teacher edits the saved exam so new submissions cannot mix with
   // answers collected against the previous question set.
   const activePublication=(await db('sc_exam_publications','select=id,active&exam_id='+eq(record.id)+'&owner='+eq(u.id)+'&limit=1'))[0];
   if(activePublication?.active){
    await db('sc_exam_publications','id='+eq(activePublication.id)+'&owner='+eq(u.id),'PATCH',{active:false,updated:now});
   }
   return send(res,200,{id:record.id,revision:b.revision+1});
  }
  const id=randomUUID();await db('sc_teacher_exams','','POST',{id,owner:u.id,title:exam.title,subject:exam.subject,grade:exam.grade,count:exam.count,body:exam,created:now,updated:now,revision:1});
  return send(res,201,{id,revision:1});
 }
 throw new ApiError(404,'آدرس آزمون‌ساز معتبر نیست.');
}
));
 if(recordingDelete&&method==='DELETE'){
  const id=recordingDelete[1];
  const rows=await db('sc_exam_recordings','select=id,publication_id,storage_path&id='+eq(id)+'&limit=1');
  const row=rows[0];if(!row)throw new ApiError(404,'ویدئو پیدا نشد.');
  const pubs=await db('sc_exam_publications','select=owner&id='+eq(row.publication_id)+'&limit=1');
  if(!pubs[0]||(u.role!=='admin'&&Number(pubs[0].owner)!==Number(u.id)))throw new ApiError(404,'ویدئو پیدا نشد.');
  await deleteRecordingObject(row.storage_path);
  await db('sc_exam_recordings','id='+eq(id),'DELETE');
  return send(res,200,{ok:true});
 }
 if(path==='/exam-recordings'&&method==='GET'){
  const publications=u.role==='admin'
   ? await db('sc_exam_publications','select=id,exam_id,code&order=updated.desc&limit=1000')
   : await db('sc_exam_publications','select=id,exam_id,code&owner='+eq(u.id)+'&order=updated.desc&limit=1000');
  const publicationIds=publications.map(row=>row.id);
  if(!publicationIds.length)return send(res,200,{recordings:[],total:0});
  const inFilter=values=>'in.('+values.map(value=>String(value)).join(',')+')';
  const recordings=await db('sc_exam_recordings',
   'select=id,publication_id,submission_id,mime_type,size_bytes,duration_seconds,status,created_at,consent_at,consent_scope,is_demo' +
   '&publication_id='+inFilter(publicationIds)+'&status=neq.deleted&order=created_at.desc&limit=200');
  if(!recordings.length)return send(res,200,{recordings:[],total:0});
  const submissionIds=[...new Set(recordings.map(row=>row.submission_id))];
  const examIds=[...new Set(publications.map(row=>row.exam_id))];
  const [submissions,exams]=await Promise.all([
   db('sc_exam_submissions','select=id,student_name,class_name&id='+inFilter(submissionIds)),
   db('sc_teacher_exams','select=id,title&id='+inFilter(examIds))
  ]);
  const publicationById=new Map(publications.map(row=>[row.id,row]));
  const submissionById=new Map(submissions.map(row=>[row.id,row]));
  const examById=new Map(exams.map(row=>[row.id,row]));
  const safe=recordings.map(row=>{
   const publication=publicationById.get(row.publication_id);
   const submission=submissionById.get(row.submission_id);
   return {
    id:row.id,examTitle:examById.get(publication?.exam_id)?.title||'آزمون بدون عنوان',isDemo:!!row.is_demo,
    examCode:publication?.code||'',studentName:submission?.student_name||'دانش‌آموز',
    className:submission?.class_name||'',status:row.status,mimeType:row.mime_type,
    sizeBytes:Number(row.size_bytes||0),durationSeconds:row.duration_seconds==null?null:Number(row.duration_seconds),
    createdAt:Number(row.created_at||0)
   };
  });
  const demo={id:'demo-sample',examTitle:'نمونهٔ آزمایشی — ساختگی',examCode:'DEMO0000',studentName:'ویدئوی نمایشی (دانش‌آموز واقعی نیست)',className:'نمونهٔ سیستم',status:'ready',mimeType:'video/mp4',sizeBytes:10710,durationSeconds:8,createdAt:1798588800000,isDemo:true,demoUrl:'/demo-exam-recording.mp4'};
  const recordings=[demo,...safe];
  return send(res,200,{recordings,total:safe.length,demoCount:1});
 }
 if(path==='/teacher-exams/question-bank'&&method==='GET'){
  const rows=await db('sc_exam_question_bank','select=*&owner='+eq(u.id)+'&order=updated.desc&limit=1000');
  return send(res,200,{questions:rows.map(row=>({id:row.id,subject:row.subject,grade:row.grade,topic:row.topic,question:row.question,tags:row.tags||[],created:row.created,updated:row.updated})),total:rows.length,subjects:SUBJECTS});
 }
 if(path==='/teacher-exams/question-bank/bulk'&&method==='POST'){
  const b=await input(req,100000);
  if(!SUBJECTS.includes(b.subject))throw new ApiError(400,'درس بانک سؤال معتبر نیست.');
  if(!Number.isInteger(b.grade)||b.grade<1||b.grade>9)throw new ApiError(400,'پایهٔ بانک سؤال معتبر نیست.');
  const clean=(raw,min,max,label)=>{if(typeof raw!=='string')throw new ApiError(400,label+' معتبر نیست.');const value=raw.trim();if(value.length<min||value.length>max)throw new ApiError(400,label+' طول معتبر ندارد.');return value;};
  const topic=clean(b.topic??'',0,300,'موضوع'),defaultTags=b.tags??[];
  const cleanTags=tags=>{if(!Array.isArray(tags)||tags.length>8)throw new ApiError(400,'حداکثر ۸ برچسب مجاز است.');return [...new Set(tags.map(tag=>clean(tag,1,30,'برچسب')))]};
  if(!Array.isArray(b.questions)||b.questions.length<1||b.questions.length>50)throw new ApiError(400,'در هر بار می‌توان ۱ تا ۵۰ سؤال ذخیره کرد.');
  const current=await db('sc_exam_question_bank','select=prompt_key&owner='+eq(u.id)+'&limit=5000');
  const known=new Set(current.map(row=>row.prompt_key));const rows=[];let duplicates=0;const now=Date.now();
  for(const raw of b.questions){const question=bankQuestion(raw?.question??raw),key=bankKey(question.prompt),tags=cleanTags(raw?.tags??defaultTags);if(known.has(key)){duplicates++;continue;}known.add(key);rows.push({id:randomUUID(),owner:u.id,subject:b.subject,grade:b.grade,topic,prompt_key:key,question,tags,created:now,updated:now});}
  if(rows.length)await db('sc_exam_question_bank','','POST',rows);
  const all=await db('sc_exam_question_bank','select=id&owner='+eq(u.id)+'&limit=5000');
  return send(res,200,{ok:true,inserted:rows.length,duplicates,total:all.length});
 }
 const bankDelete=path.match(/^\/teacher-exams\/question-bank\/([0-9a-f-]{36})$/);
 if(bankDelete&&method==='DELETE'){
  const deleted=await db('sc_exam_question_bank','id='+eq(bankDelete[1])+'&owner='+eq(u.id),'DELETE');
  if(!deleted.length)throw new ApiError(404,'سؤال بانک پیدا نشد.');
  return send(res,200,{ok:true});
 }
 const m=path.match(/^\/teacher-exams\/([0-9a-f-]{36})(?:\/(publish|publication|results)(?:\/([0-9a-f-]{36})(?:\/(grade))?)?)?$/);
 if(m){
  const [,examId,action,submissionId,gradeAction]=m;
  const examRows=await db('sc_teacher_exams','select=*&id='+eq(examId)+'&owner='+eq(u.id)+'&limit=1'),examRecord=examRows[0];
  if(!examRecord)throw new ApiError(404,'آزمون پیدا نشد.');
  const existingRows=await db('sc_exam_publications','select=*&exam_id='+eq(examId)+'&owner='+eq(u.id)+'&limit=1'),existing=existingRows[0]||null;
  if(action==='publish'&&method==='POST'){
   const b=await input(req,8000),duration=Number(b.durationMinutes??0),startsAt=b.startsAt==null||b.startsAt===''?null:Number(b.startsAt),endsAt=b.endsAt==null||b.endsAt===''?null:Number(b.endsAt);
   if(!Number.isInteger(duration)||duration<0||duration>180)throw new ApiError(400,'مدت آزمون باید از صفر تا ۱۸۰ دقیقه باشد.');
   if((startsAt!==null&&(!Number.isFinite(startsAt)||startsAt<0))||(endsAt!==null&&(!Number.isFinite(endsAt)||endsAt<0))||(startsAt!==null&&endsAt!==null&&endsAt<=startsAt))throw new ApiError(400,'زمان شروع و پایان آزمون معتبر نیست.');
   const now=Date.now(),values={duration_minutes:duration,shuffle_questions:!!b.shuffleQuestions,shuffle_options:!!b.shuffleOptions,show_results:b.showResults!==false,integrity_monitoring:!!b.integrityMonitoring,screen_recording_enabled:!!b.screenRecordingEnabled,start_at:startsAt,end_at:endsAt,exam_body:examRecord.body,active:true,updated:now};
   if(existing){await db('sc_exam_publications','id='+eq(existing.id)+'&owner='+eq(u.id),'PATCH',values);existingRows[0]={...existing,...values};}
   else{
    const code=codeOf(),row={id:randomUUID(),exam_id:examId,owner:u.id,code,...values,created:now};
    try{await db('sc_exam_publications','','POST',row);}catch(e){if(e.status===409)throw new ApiError(409,'کد آزمون تکراری شد؛ دوباره انتشار را بزن.');throw e;}
    existingRows[0]=row;
   }
   const publication=existingRows[0];return send(res,200,{publication:publicPublication(publication),url:'/take-exam/?code='+publication.code});
  }
  if(action==='publication'&&method==='GET'){
   const publication=existing;const count=publication?await db('sc_exam_submissions','select=id&publication_id='+eq(publication.id)+'&status=neq.in_progress&limit=1000'):[];
   return send(res,200,{publication:publication?publicPublication(publication):null,submissions:count.length});
  }
  if(action==='publication'&&method==='PUT'){
   if(!existing)throw new ApiError(404,'این آزمون هنوز منتشر نشده است.');
   const b=await input(req,4000);if(typeof b.active!=='boolean')throw new ApiError(400,'وضعیت انتشار معتبر نیست.');
   await db('sc_exam_publications','id='+eq(existing.id)+'&owner='+eq(u.id),'PATCH',{active:b.active,updated:Date.now()});
   return send(res,200,{ok:true,active:b.active});
  }
  if(action==='results'&&method==='GET'&&!submissionId){
   if(!existing)return send(res,200,{results:[],total:0,active:[],analysis:[]});
   const [results,activeRows,events,answerRows]=await Promise.all([
    db('sc_exam_submissions','select=id,student_name,class_name,submitted_at,auto_score,manual_score,max_score,status,elapsed_seconds,last_activity&publication_id='+eq(existing.id)+'&status=neq.in_progress&order=submitted_at.desc&limit=300'),
    db('sc_exam_submissions','select=id,student_name,class_name,started_at,last_activity,status&publication_id='+eq(existing.id)+'&status=eq.in_progress&order=last_activity.desc&limit=300'),
    db('sc_exam_integrity_events','select=submission_id&publication_id='+eq(existing.id)+'&limit=10000'),
    db('sc_exam_submissions','select=answers&publication_id='+eq(existing.id)+'&status=neq.in_progress&limit=300')
   ]);
   const counts=new Map();for(const event of events)counts.set(event.submission_id,(counts.get(event.submission_id)||0)+1);
   const enriched=results.map(row=>({...row,integrity_events:counts.get(row.id)||0}));
   const active=activeRows.map(row=>({...row,integrity_events:counts.get(row.id)||0}));
   const exam=validateExam(existing.exam_body||examRecord.body);
   const analysis=answerRows.length?exam.questions.map((q,index)=>{
    let answered=0,correct=0;
    for(const row of answerRows){
     const a=row.answers?.[String(index)];
     const has=q.type==='choice'?object(a)&&Number.isInteger(a.choiceId):q.type==='boolean'?typeof a==='boolean':typeof a==='string'&&a.trim().length>0;
     if(has)answered++;
     if(q.type==='choice'&&a?.choiceId===q.correctIndex)correct++;
     if(q.type==='boolean'&&a===q.correctValue)correct++;
     if(q.type==='fill'&&has&&normalizeFillAnswer(a)===normalizeFillAnswer(q.answer))correct++;
    }
    return {index,prompt:q.prompt,type:q.type,skill:q.skill||'',submitted:answerRows.length,answered,correct,accuracy:q.type==='short'?null:Math.round(correct/Math.max(1,answerRows.length)*100)};
   }) : [];
   return send(res,200,{results:enriched,total:enriched.length,active,analysis});
  }
  if(action==='results'&&method==='GET'&&submissionId&&!gradeAction){
   if(!existing)throw new ApiError(404,'لینک آزمون پیدا نشد.');
   const found=await db('sc_exam_submissions','select=*&id='+eq(submissionId)+'&publication_id='+eq(existing.id)+'&limit=1'),row=found[0];
   if(!row||row.status==='in_progress')throw new ApiError(404,'پاسخ ثبت‌شده پیدا نشد.');
   const exam=validateExam(existing.exam_body||examRecord.body),answers=row.answers||{},manualScores=row.manual_scores||{};
   const questions=exam.questions.map((q,index)=>({index,type:q.type,prompt:q.prompt,skill:q.skill||'',cognitiveLevel:q.cognitiveLevel||'apply',answer:q.type==='choice'?answers[String(index)]?.choiceId??null:answers[String(index)]??'',options:q.type==='choice'?q.options:null,correctIndex:q.type==='choice'?q.correctIndex:null,correctValue:q.type==='boolean'?q.correctValue:null,expectedAnswer:q.type==='short'||q.type==='fill'?q.answer:null,points:Number(q.points??1),isCorrect:q.type==='choice'?answers[String(index)]?.choiceId===q.correctIndex:q.type==='boolean'?answers[String(index)]===q.correctValue:q.type==='fill'?!!answers[String(index)]&&normalizeFillAnswer(answers[String(index)])===normalizeFillAnswer(q.answer):null,manualScore:Object.hasOwn(manualScores,String(index))?manualScores[String(index)]:null,explanation:q.explanation||''}));
   const integrityEvents=await db('sc_exam_integrity_events','select=event_type,occurred_at&submission_id='+eq(row.id)+'&order=occurred_at.asc&limit=500');
   return send(res,200,{submission:{id:row.id,studentName:row.student_name,className:row.class_name,submittedAt:row.submitted_at,elapsedSeconds:row.elapsed_seconds,autoScore:row.auto_score,manualScore:row.manual_score,maxScore:row.max_score,status:row.status,integrityEvents,questions}});
  }
  if(action==='results'&&method==='POST'&&submissionId&&gradeAction==='grade'){
   if(!existing)throw new ApiError(404,'لینک آزمون پیدا نشد.');
   const found=await db('sc_exam_submissions','select=*&id='+eq(submissionId)+'&publication_id='+eq(existing.id)+'&limit=1'),row=found[0];
   if(!row||row.status==='in_progress')throw new ApiError(404,'پاسخ ثبت‌شده پیدا نشد.');
   const exam=validateExam(existing.exam_body||examRecord.body),b=await input(req,12000);
   if(!object(b.manualScores))throw new ApiError(400,'نمره‌های تشریحی معتبر نیستند.');
   const indexes=exam.questions.map((q,i)=>q.type==='short'?i:-1).filter(i=>i>=0),scores={};
   for(const index of indexes){const score=b.manualScores[String(index)];if(typeof score!=='number'||!Number.isFinite(score)||score<0||score>Number(exam.questions[index].points??1)||Math.abs(score*4-Math.round(score*4))>1e-8)throw new ApiError(400,'نمره باید بین صفر و بارم سؤال و با گام ۰٫۲۵ باشد.');scores[String(index)]=score;}
   const manualScore=Object.values(scores).reduce((sum,value)=>sum+value,0);
   await db('sc_exam_submissions','id='+eq(row.id)+'&publication_id='+eq(existing.id),'PATCH',{manual_scores:scores,manual_score:manualScore,status:'graded'});
   return send(res,200,{ok:true,manualScore,autoScore:row.auto_score,maxScore:row.max_score,percent:Math.round((Number(row.auto_score)+manualScore)/Math.max(1,Number(row.max_score))*100)});
  }
  throw new ApiError(404,'مسیر نتیجهٔ آزمون پیدا نشد.');
 }
 if(path==='/teacher-exams'&&method==='GET'){
  const rows=await db('sc_teacher_exams','select=id,title,subject,grade,count,revision,created,updated&owner='+eq(u.id)+'&order=updated.desc&limit=100');
  return send(res,200,{user:u,subjects:SUBJECTS,total:rows.length,exams:rows});
 }
 const idMatch=path.match(/^\/teacher-exams\/([0-9a-f-]{36})$/);
 const record=idMatch?(await db('sc_teacher_exams','select=*&id='+eq(idMatch[1])+'&owner='+eq(u.id)+'&limit=1'))[0]:null;
 if(idMatch){
  if(!record)throw new ApiError(404,'آزمون پیدا نشد.');
  if(method==='GET')return send(res,200,{id:record.id,revision:record.revision,exam:record.body,created:record.created,updated:record.updated});
  if(method==='DELETE'){await db('sc_teacher_exams','id='+eq(record.id)+'&owner='+eq(u.id),'DELETE');return send(res,200,{ok:true});}
 }
 if((!idMatch&&path==='/teacher-exams'&&method==='POST')||(idMatch&&method==='PUT')){
  const b=await input(req,110000),exam=validateExam(b.exam),now=Date.now();
  if(idMatch){
   if(b.revision!==record.revision)throw new ApiError(409,'نسخه آزمون تغییر کرده است.');
   const updated=await db('sc_teacher_exams','id='+eq(record.id)+'&owner='+eq(u.id)+'&revision='+eq(b.revision),'PATCH',{title:exam.title,subject:exam.subject,grade:exam.grade,count:exam.count,body:exam,revision:b.revision+1,updated:now});
   if(!updated.length)throw new ApiError(409,'نسخه آزمون تغییر کرده است.');
   // A published exam is an immutable student-facing version. Close its link
   // when the teacher edits the saved exam so new submissions cannot mix with
   // answers collected against the previous question set.
   const activePublication=(await db('sc_exam_publications','select=id,active&exam_id='+eq(record.id)+'&owner='+eq(u.id)+'&limit=1'))[0];
   if(activePublication?.active){
    await db('sc_exam_publications','id='+eq(activePublication.id)+'&owner='+eq(u.id),'PATCH',{active:false,updated:now});
   }
   return send(res,200,{id:record.id,revision:b.revision+1});
  }
  const id=randomUUID();await db('sc_teacher_exams','','POST',{id,owner:u.id,title:exam.title,subject:exam.subject,grade:exam.grade,count:exam.count,body:exam,created:now,updated:now,revision:1});
  return send(res,201,{id,revision:1});
 }
 throw new ApiError(404,'آدرس آزمون‌ساز معتبر نیست.');
}
));
 if(recordingPlay&&method==='GET'){
  const id=recordingPlay[1];
  const rows=await db('sc_exam_recordings','select=id,publication_id,storage_path,status&id='+eq(id)+'&limit=1');
  const row=rows[0];if(!row||row.status!=='ready')throw new ApiError(404,'ویدئوی ثبت‌شده پیدا نشد.');
  const pubs=await db('sc_exam_publications','select=owner&id='+eq(row.publication_id)+'&limit=1');
  if(!pubs[0]||(u.role!=='admin'&&Number(pubs[0].owner)!==Number(u.id)))throw new ApiError(404,'ویدئو پیدا نشد.');
  const url=await createRecordingDownloadUrl(row.storage_path,600);
  return send(res,200,{url,expiresIn:600});
 }
 const recordingDelete=path.match(/^\\/exam-recordings\\/([0-9a-f-]{36})$/);
 if(recordingDelete&&method==='DELETE'){
  const id=recordingDelete[1];
  const rows=await db('sc_exam_recordings','select=id,publication_id,storage_path&id='+eq(id)+'&limit=1');
  const row=rows[0];if(!row)throw new ApiError(404,'ویدئو پیدا نشد.');
  const pubs=await db('sc_exam_publications','select=owner&id='+eq(row.publication_id)+'&limit=1');
  if(!pubs[0]||(u.role!=='admin'&&Number(pubs[0].owner)!==Number(u.id)))throw new ApiError(404,'ویدئو پیدا نشد.');
  await deleteRecordingObject(row.storage_path);
  await db('sc_exam_recordings','id='+eq(id),'DELETE');
  return send(res,200,{ok:true});
 }
 if(path==='/exam-recordings'&&method==='GET'){
  const publications=u.role==='admin'
   ? await db('sc_exam_publications','select=id,exam_id,code&order=updated.desc&limit=1000')
   : await db('sc_exam_publications','select=id,exam_id,code&owner='+eq(u.id)+'&order=updated.desc&limit=1000');
  const publicationIds=publications.map(row=>row.id);
  if(!publicationIds.length)return send(res,200,{recordings:[],total:0});
  const inFilter=values=>'in.('+values.map(value=>String(value)).join(',')+')';
  const recordings=await db('sc_exam_recordings',
   'select=id,publication_id,submission_id,mime_type,size_bytes,duration_seconds,status,created_at,consent_at,consent_scope,is_demo' +
   '&publication_id='+inFilter(publicationIds)+'&status=neq.deleted&order=created_at.desc&limit=200');
  if(!recordings.length)return send(res,200,{recordings:[],total:0});
  const submissionIds=[...new Set(recordings.map(row=>row.submission_id))];
  const examIds=[...new Set(publications.map(row=>row.exam_id))];
  const [submissions,exams]=await Promise.all([
   db('sc_exam_submissions','select=id,student_name,class_name&id='+inFilter(submissionIds)),
   db('sc_teacher_exams','select=id,title&id='+inFilter(examIds))
  ]);
  const publicationById=new Map(publications.map(row=>[row.id,row]));
  const submissionById=new Map(submissions.map(row=>[row.id,row]));
  const examById=new Map(exams.map(row=>[row.id,row]));
  const safe=recordings.map(row=>{
   const publication=publicationById.get(row.publication_id);
   const submission=submissionById.get(row.submission_id);
   return {
    id:row.id,examTitle:examById.get(publication?.exam_id)?.title||'آزمون بدون عنوان',isDemo:!!row.is_demo,
    examCode:publication?.code||'',studentName:submission?.student_name||'دانش‌آموز',
    className:submission?.class_name||'',status:row.status,mimeType:row.mime_type,
    sizeBytes:Number(row.size_bytes||0),durationSeconds:row.duration_seconds==null?null:Number(row.duration_seconds),
    createdAt:Number(row.created_at||0)
   };
  });
  const demo={id:'demo-sample',examTitle:'نمونهٔ آزمایشی — ساختگی',examCode:'DEMO0000',studentName:'ویدئوی نمایشی (دانش‌آموز واقعی نیست)',className:'نمونهٔ سیستم',status:'ready',mimeType:'video/mp4',sizeBytes:10710,durationSeconds:8,createdAt:1798588800000,isDemo:true,demoUrl:'/demo-exam-recording.mp4'};
  const recordings=[demo,...safe];
  return send(res,200,{recordings,total:safe.length,demoCount:1});
 }
 if(path==='/teacher-exams/question-bank'&&method==='GET'){
  const rows=await db('sc_exam_question_bank','select=*&owner='+eq(u.id)+'&order=updated.desc&limit=1000');
  return send(res,200,{questions:rows.map(row=>({id:row.id,subject:row.subject,grade:row.grade,topic:row.topic,question:row.question,tags:row.tags||[],created:row.created,updated:row.updated})),total:rows.length,subjects:SUBJECTS});
 }
 if(path==='/teacher-exams/question-bank/bulk'&&method==='POST'){
  const b=await input(req,100000);
  if(!SUBJECTS.includes(b.subject))throw new ApiError(400,'درس بانک سؤال معتبر نیست.');
  if(!Number.isInteger(b.grade)||b.grade<1||b.grade>9)throw new ApiError(400,'پایهٔ بانک سؤال معتبر نیست.');
  const clean=(raw,min,max,label)=>{if(typeof raw!=='string')throw new ApiError(400,label+' معتبر نیست.');const value=raw.trim();if(value.length<min||value.length>max)throw new ApiError(400,label+' طول معتبر ندارد.');return value;};
  const topic=clean(b.topic??'',0,300,'موضوع'),defaultTags=b.tags??[];
  const cleanTags=tags=>{if(!Array.isArray(tags)||tags.length>8)throw new ApiError(400,'حداکثر ۸ برچسب مجاز است.');return [...new Set(tags.map(tag=>clean(tag,1,30,'برچسب')))]};
  if(!Array.isArray(b.questions)||b.questions.length<1||b.questions.length>50)throw new ApiError(400,'در هر بار می‌توان ۱ تا ۵۰ سؤال ذخیره کرد.');
  const current=await db('sc_exam_question_bank','select=prompt_key&owner='+eq(u.id)+'&limit=5000');
  const known=new Set(current.map(row=>row.prompt_key));const rows=[];let duplicates=0;const now=Date.now();
  for(const raw of b.questions){const question=bankQuestion(raw?.question??raw),key=bankKey(question.prompt),tags=cleanTags(raw?.tags??defaultTags);if(known.has(key)){duplicates++;continue;}known.add(key);rows.push({id:randomUUID(),owner:u.id,subject:b.subject,grade:b.grade,topic,prompt_key:key,question,tags,created:now,updated:now});}
  if(rows.length)await db('sc_exam_question_bank','','POST',rows);
  const all=await db('sc_exam_question_bank','select=id&owner='+eq(u.id)+'&limit=5000');
  return send(res,200,{ok:true,inserted:rows.length,duplicates,total:all.length});
 }
 const bankDelete=path.match(/^\/teacher-exams\/question-bank\/([0-9a-f-]{36})$/);
 if(bankDelete&&method==='DELETE'){
  const deleted=await db('sc_exam_question_bank','id='+eq(bankDelete[1])+'&owner='+eq(u.id),'DELETE');
  if(!deleted.length)throw new ApiError(404,'سؤال بانک پیدا نشد.');
  return send(res,200,{ok:true});
 }
 const m=path.match(/^\/teacher-exams\/([0-9a-f-]{36})(?:\/(publish|publication|results)(?:\/([0-9a-f-]{36})(?:\/(grade))?)?)?$/);
 if(m){
  const [,examId,action,submissionId,gradeAction]=m;
  const examRows=await db('sc_teacher_exams','select=*&id='+eq(examId)+'&owner='+eq(u.id)+'&limit=1'),examRecord=examRows[0];
  if(!examRecord)throw new ApiError(404,'آزمون پیدا نشد.');
  const existingRows=await db('sc_exam_publications','select=*&exam_id='+eq(examId)+'&owner='+eq(u.id)+'&limit=1'),existing=existingRows[0]||null;
  if(action==='publish'&&method==='POST'){
   const b=await input(req,8000),duration=Number(b.durationMinutes??0),startsAt=b.startsAt==null||b.startsAt===''?null:Number(b.startsAt),endsAt=b.endsAt==null||b.endsAt===''?null:Number(b.endsAt);
   if(!Number.isInteger(duration)||duration<0||duration>180)throw new ApiError(400,'مدت آزمون باید از صفر تا ۱۸۰ دقیقه باشد.');
   if((startsAt!==null&&(!Number.isFinite(startsAt)||startsAt<0))||(endsAt!==null&&(!Number.isFinite(endsAt)||endsAt<0))||(startsAt!==null&&endsAt!==null&&endsAt<=startsAt))throw new ApiError(400,'زمان شروع و پایان آزمون معتبر نیست.');
   const now=Date.now(),values={duration_minutes:duration,shuffle_questions:!!b.shuffleQuestions,shuffle_options:!!b.shuffleOptions,show_results:b.showResults!==false,integrity_monitoring:!!b.integrityMonitoring,screen_recording_enabled:!!b.screenRecordingEnabled,start_at:startsAt,end_at:endsAt,exam_body:examRecord.body,active:true,updated:now};
   if(existing){await db('sc_exam_publications','id='+eq(existing.id)+'&owner='+eq(u.id),'PATCH',values);existingRows[0]={...existing,...values};}
   else{
    const code=codeOf(),row={id:randomUUID(),exam_id:examId,owner:u.id,code,...values,created:now};
    try{await db('sc_exam_publications','','POST',row);}catch(e){if(e.status===409)throw new ApiError(409,'کد آزمون تکراری شد؛ دوباره انتشار را بزن.');throw e;}
    existingRows[0]=row;
   }
   const publication=existingRows[0];return send(res,200,{publication:publicPublication(publication),url:'/take-exam/?code='+publication.code});
  }
  if(action==='publication'&&method==='GET'){
   const publication=existing;const count=publication?await db('sc_exam_submissions','select=id&publication_id='+eq(publication.id)+'&status=neq.in_progress&limit=1000'):[];
   return send(res,200,{publication:publication?publicPublication(publication):null,submissions:count.length});
  }
  if(action==='publication'&&method==='PUT'){
   if(!existing)throw new ApiError(404,'این آزمون هنوز منتشر نشده است.');
   const b=await input(req,4000);if(typeof b.active!=='boolean')throw new ApiError(400,'وضعیت انتشار معتبر نیست.');
   await db('sc_exam_publications','id='+eq(existing.id)+'&owner='+eq(u.id),'PATCH',{active:b.active,updated:Date.now()});
   return send(res,200,{ok:true,active:b.active});
  }
  if(action==='results'&&method==='GET'&&!submissionId){
   if(!existing)return send(res,200,{results:[],total:0,active:[],analysis:[]});
   const [results,activeRows,events,answerRows]=await Promise.all([
    db('sc_exam_submissions','select=id,student_name,class_name,submitted_at,auto_score,manual_score,max_score,status,elapsed_seconds,last_activity&publication_id='+eq(existing.id)+'&status=neq.in_progress&order=submitted_at.desc&limit=300'),
    db('sc_exam_submissions','select=id,student_name,class_name,started_at,last_activity,status&publication_id='+eq(existing.id)+'&status=eq.in_progress&order=last_activity.desc&limit=300'),
    db('sc_exam_integrity_events','select=submission_id&publication_id='+eq(existing.id)+'&limit=10000'),
    db('sc_exam_submissions','select=answers&publication_id='+eq(existing.id)+'&status=neq.in_progress&limit=300')
   ]);
   const counts=new Map();for(const event of events)counts.set(event.submission_id,(counts.get(event.submission_id)||0)+1);
   const enriched=results.map(row=>({...row,integrity_events:counts.get(row.id)||0}));
   const active=activeRows.map(row=>({...row,integrity_events:counts.get(row.id)||0}));
   const exam=validateExam(existing.exam_body||examRecord.body);
   const analysis=answerRows.length?exam.questions.map((q,index)=>{
    let answered=0,correct=0;
    for(const row of answerRows){
     const a=row.answers?.[String(index)];
     const has=q.type==='choice'?object(a)&&Number.isInteger(a.choiceId):q.type==='boolean'?typeof a==='boolean':typeof a==='string'&&a.trim().length>0;
     if(has)answered++;
     if(q.type==='choice'&&a?.choiceId===q.correctIndex)correct++;
     if(q.type==='boolean'&&a===q.correctValue)correct++;
     if(q.type==='fill'&&has&&normalizeFillAnswer(a)===normalizeFillAnswer(q.answer))correct++;
    }
    return {index,prompt:q.prompt,type:q.type,skill:q.skill||'',submitted:answerRows.length,answered,correct,accuracy:q.type==='short'?null:Math.round(correct/Math.max(1,answerRows.length)*100)};
   }) : [];
   return send(res,200,{results:enriched,total:enriched.length,active,analysis});
  }
  if(action==='results'&&method==='GET'&&submissionId&&!gradeAction){
   if(!existing)throw new ApiError(404,'لینک آزمون پیدا نشد.');
   const found=await db('sc_exam_submissions','select=*&id='+eq(submissionId)+'&publication_id='+eq(existing.id)+'&limit=1'),row=found[0];
   if(!row||row.status==='in_progress')throw new ApiError(404,'پاسخ ثبت‌شده پیدا نشد.');
   const exam=validateExam(existing.exam_body||examRecord.body),answers=row.answers||{},manualScores=row.manual_scores||{};
   const questions=exam.questions.map((q,index)=>({index,type:q.type,prompt:q.prompt,skill:q.skill||'',cognitiveLevel:q.cognitiveLevel||'apply',answer:q.type==='choice'?answers[String(index)]?.choiceId??null:answers[String(index)]??'',options:q.type==='choice'?q.options:null,correctIndex:q.type==='choice'?q.correctIndex:null,correctValue:q.type==='boolean'?q.correctValue:null,expectedAnswer:q.type==='short'||q.type==='fill'?q.answer:null,points:Number(q.points??1),isCorrect:q.type==='choice'?answers[String(index)]?.choiceId===q.correctIndex:q.type==='boolean'?answers[String(index)]===q.correctValue:q.type==='fill'?!!answers[String(index)]&&normalizeFillAnswer(answers[String(index)])===normalizeFillAnswer(q.answer):null,manualScore:Object.hasOwn(manualScores,String(index))?manualScores[String(index)]:null,explanation:q.explanation||''}));
   const integrityEvents=await db('sc_exam_integrity_events','select=event_type,occurred_at&submission_id='+eq(row.id)+'&order=occurred_at.asc&limit=500');
   return send(res,200,{submission:{id:row.id,studentName:row.student_name,className:row.class_name,submittedAt:row.submitted_at,elapsedSeconds:row.elapsed_seconds,autoScore:row.auto_score,manualScore:row.manual_score,maxScore:row.max_score,status:row.status,integrityEvents,questions}});
  }
  if(action==='results'&&method==='POST'&&submissionId&&gradeAction==='grade'){
   if(!existing)throw new ApiError(404,'لینک آزمون پیدا نشد.');
   const found=await db('sc_exam_submissions','select=*&id='+eq(submissionId)+'&publication_id='+eq(existing.id)+'&limit=1'),row=found[0];
   if(!row||row.status==='in_progress')throw new ApiError(404,'پاسخ ثبت‌شده پیدا نشد.');
   const exam=validateExam(existing.exam_body||examRecord.body),b=await input(req,12000);
   if(!object(b.manualScores))throw new ApiError(400,'نمره‌های تشریحی معتبر نیستند.');
   const indexes=exam.questions.map((q,i)=>q.type==='short'?i:-1).filter(i=>i>=0),scores={};
   for(const index of indexes){const score=b.manualScores[String(index)];if(typeof score!=='number'||!Number.isFinite(score)||score<0||score>Number(exam.questions[index].points??1)||Math.abs(score*4-Math.round(score*4))>1e-8)throw new ApiError(400,'نمره باید بین صفر و بارم سؤال و با گام ۰٫۲۵ باشد.');scores[String(index)]=score;}
   const manualScore=Object.values(scores).reduce((sum,value)=>sum+value,0);
   await db('sc_exam_submissions','id='+eq(row.id)+'&publication_id='+eq(existing.id),'PATCH',{manual_scores:scores,manual_score:manualScore,status:'graded'});
   return send(res,200,{ok:true,manualScore,autoScore:row.auto_score,maxScore:row.max_score,percent:Math.round((Number(row.auto_score)+manualScore)/Math.max(1,Number(row.max_score))*100)});
  }
  throw new ApiError(404,'مسیر نتیجهٔ آزمون پیدا نشد.');
 }
 if(path==='/teacher-exams'&&method==='GET'){
  const rows=await db('sc_teacher_exams','select=id,title,subject,grade,count,revision,created,updated&owner='+eq(u.id)+'&order=updated.desc&limit=100');
  return send(res,200,{user:u,subjects:SUBJECTS,total:rows.length,exams:rows});
 }
 const idMatch=path.match(/^\/teacher-exams\/([0-9a-f-]{36})$/);
 const record=idMatch?(await db('sc_teacher_exams','select=*&id='+eq(idMatch[1])+'&owner='+eq(u.id)+'&limit=1'))[0]:null;
 if(idMatch){
  if(!record)throw new ApiError(404,'آزمون پیدا نشد.');
  if(method==='GET')return send(res,200,{id:record.id,revision:record.revision,exam:record.body,created:record.created,updated:record.updated});
  if(method==='DELETE'){await db('sc_teacher_exams','id='+eq(record.id)+'&owner='+eq(u.id),'DELETE');return send(res,200,{ok:true});}
 }
 if((!idMatch&&path==='/teacher-exams'&&method==='POST')||(idMatch&&method==='PUT')){
  const b=await input(req,110000),exam=validateExam(b.exam),now=Date.now();
  if(idMatch){
   if(b.revision!==record.revision)throw new ApiError(409,'نسخه آزمون تغییر کرده است.');
   const updated=await db('sc_teacher_exams','id='+eq(record.id)+'&owner='+eq(u.id)+'&revision='+eq(b.revision),'PATCH',{title:exam.title,subject:exam.subject,grade:exam.grade,count:exam.count,body:exam,revision:b.revision+1,updated:now});
   if(!updated.length)throw new ApiError(409,'نسخه آزمون تغییر کرده است.');
   // A published exam is an immutable student-facing version. Close its link
   // when the teacher edits the saved exam so new submissions cannot mix with
   // answers collected against the previous question set.
   const activePublication=(await db('sc_exam_publications','select=id,active&exam_id='+eq(record.id)+'&owner='+eq(u.id)+'&limit=1'))[0];
   if(activePublication?.active){
    await db('sc_exam_publications','id='+eq(activePublication.id)+'&owner='+eq(u.id),'PATCH',{active:false,updated:now});
   }
   return send(res,200,{id:record.id,revision:b.revision+1});
  }
  const id=randomUUID();await db('sc_teacher_exams','','POST',{id,owner:u.id,title:exam.title,subject:exam.subject,grade:exam.grade,count:exam.count,body:exam,created:now,updated:now,revision:1});
  return send(res,201,{id,revision:1});
 }
 throw new ApiError(404,'آدرس آزمون‌ساز معتبر نیست.');
}
