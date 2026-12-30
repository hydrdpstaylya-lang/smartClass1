import {printDocument,exportText} from './print.js';
const $=id=>document.getElementById(id),fa=n=>Number(n).toLocaleString('fa-IR');
const form=$('config'),grades=['اول','دوم','سوم','چهارم','پنجم','ششم','هفتم','هشتم','نهم'];
const cognitiveLabels={remember:'یادآوری',understand:'درک و فهم',apply:'کاربرد',analyze:'تحلیل',evaluate:'ارزشیابی',create:'تفکر خلاق'};
const typeLabels={choice:'چهارگزینه‌ای',short:'پاسخ تشریحی',boolean:'درست / نادرست',fill:'جای خالی'};
let user=null,draft=null,savedId=null,revision=0,dirty=false,editing=false,showAnswers=false,busy=false,pending=false,controller=null,exams=[],publication=null,bankQuestions=[],resultsRefreshTimer=null;
const bankSelected=new Set();
const elem=(tag,options={})=>{const node=document.createElement(tag);for(const [key,value]of Object.entries(options))if(key==='text')node.textContent=value;else if(key==='class')node.className=value;else node[key]=value;return node;};
function notify(text,error=false){$('message').textContent=text;$('message').classList.toggle('error',error);$('message').hidden=!text;}
function lock(message){
 controller?.abort();draft=null;savedId=null;user=null;exams=[];dirty=false;$('document').replaceChildren();$('document').hidden=true;$('history').close();$('history-list').replaceChildren();$('identity').textContent='ورود به حساب آموزگار';$('workbench').hidden=true;$('history-open').disabled=true;
 const box=$('access');box.hidden=false;box.replaceChildren(elem('p',{text:message}),elem('a',{text:'ورود به حساب SmartClass',href:'/#profile',target:'_top'}));
}
async function api(route='',body,method=body===undefined?'GET':'POST',signal){
 const response=await fetch('/api/teacher-exams'+route,{method,signal:signal||AbortSignal.timeout(100000),credentials:'same-origin',headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 let data;try{data=await response.json();}catch{throw Error('پاسخ سرور قابل خواندن نبود. سرور را با START-CLOUDFLARE.cmd اجرا کن.');}
 if(!response.ok){if(response.status===401||response.status===403)lock(data.error||'دسترسی آموزگار لازم است.');throw Error(data.error||'درخواست انجام نشد.');}return data;
}
function updateControls(){
 for(const id of ['edit','save','export','print-key','print-student'])$(id).disabled=busy||pending||!draft;
 $('online-publish').hidden=!draft;$('publish-online').disabled=busy||pending||!draft;
 $('results-open').disabled=busy||pending||!savedId||!publication;
 $('disable-publication').disabled=busy||pending||!savedId||!publication||!publication.active;
 $('new-exam').disabled=busy||pending||!draft;$('history-open').disabled=busy||pending||!user;$('generate').disabled=busy||pending||!user;
 $('bank-open').disabled=busy||pending||!user;
 $('bank-save-current').disabled=busy||pending||!draft;
 $('bank-export').disabled=busy||pending||bankQuestions.length===0;
 $('bank-import-open').disabled=busy||pending;
 $('bank-add-selected').disabled=busy||pending||bankSelected.size<2;
 $('edit').setAttribute('aria-pressed',String(editing));$('edit').textContent=editing?'پایان ویرایش':'ویرایش سؤال‌ها';
 $('document-status').textContent=draft?(dirty?'ویرایش ذخیره‌نشده':savedId?'ذخیره‌شده':'پیش‌نویس'):'پیش‌نمایش';
 $('save').textContent=savedId?(dirty?'ذخیرهٔ تغییرات':'ذخیره‌شده در حساب'):'ذخیره در حساب';
 $('save').disabled=busy||pending||!draft||(!!savedId&&!dirty);
 $('loading').hidden=!busy;$('cancel').hidden=!busy;$('generate-label').textContent=busy?'در حال ساخت آزمون…':'ساخت آزمون هوشمند';
 for(const input of form.querySelectorAll('input,select,textarea'))input.disabled=busy||pending;
 for(const input of document.querySelectorAll('.question-editor input,.question-editor textarea,.question-editor select,.title-editor,#history-list button'))input.disabled=busy||pending;
}
function changed(){dirty=true;updateControls();}
function field(label,value,onInput,{maxLength=600,rows=2}={}){
 const node=elem('label',{class:'field',text:label}),input=elem('textarea',{value,maxLength,rows});input.addEventListener('input',()=>{onInput(input.value);changed();});node.append(input);return node;
}
function render(){
 const doc=$('document');doc.replaceChildren();doc.hidden=!draft;$('empty').hidden=!!draft;if(!draft){updateControls();return;}
 doc.classList.remove('paper-border-none','paper-border-thin','paper-border-double','paper-border-classic');
 doc.classList.add('paper-border-'+(draft.pageBorder||'thin'));
 doc.style.setProperty('--paper-font-family',draft.printFont==='tahoma'?'Tahoma,sans-serif':'Vazirmatn,Tahoma,sans-serif');
 doc.style.setProperty('--paper-padding',({compact:'27px 30px',normal:'38px 42px',wide:'48px 50px'})[draft.pageMargin]||'38px 42px');
 const head=elem('header',{class:'paper-heading'});head.append(elem('span',{text:'آزمون کلاسی · پیش‌نویس آموزگار'}));
 if(editing){const title=elem('input',{class:'title-editor',value:draft.title,maxLength:120});title.setAttribute('aria-label','ویرایش عنوان آزمون');title.oninput=()=>{draft.title=title.value;changed();};head.append(title);}else head.append(elem('h2',{text:draft.title}));
 head.append(elem('p',{text:`${draft.subject} · پایهٔ ${grades[draft.grade-1]} · ${fa(draft.count)} سؤال`}));
 doc.append(head);
 if(draft.showMetadataTable!==false){const table=elem('table',{class:'paper-meta-table'}),body=elem('tbody');const addRow=pairs=>{const tr=elem('tr');for(const pair of pairs)tr.append(elem('th',{text:pair[0]}),elem('td',{text:pair[1]}));body.append(tr);};addRow([['نام و نام خانوادگی','................................'],['کلاس','................'],['تاریخ','...............']]);addRow([['مدت آزمون','...............'],['نمره','...............'],['تعداد سؤال',fa(draft.questions.length)]]);table.append(body);doc.append(table);}
 const toggle=elem('label',{class:'answers-switch'}),check=elem('input',{type:'checkbox',checked:showAnswers});check.onchange=()=>{showAnswers=check.checked;render();};toggle.append(check,elem('span',{text:'نمایش پاسخ‌ها در پیش‌نمایش آموزگار'}));doc.append(toggle);
 if(draft.showBlueprint!==false){const table=elem('table',{class:'blueprint-table'}),caption=elem('caption',{text:'جدول مهارت‌ها و سطح شناختی آزمون'}),thead=elem('thead'),headRow=elem('tr');['ردیف','مهارت مورد سنجش','سطح شناختی','بارم'].forEach(label=>headRow.append(elem('th',{text:label})));thead.append(headRow);const tbody=elem('tbody');draft.questions.forEach((question,index)=>{const tr=elem('tr');[fa(index+1),question.skill||draft.topic,cognitiveLabels[question.cognitiveLevel]||'کاربرد',fa(question.points??1)].forEach(value=>tr.append(elem('td',{text:value})));tbody.append(tr);});table.append(caption,thead,tbody);doc.append(table);}
 const questionList=elem('div',{class:'preview-question-list'});questionList.classList.toggle('two-columns',Number(draft.questionColumns)===2);
 draft.questions.forEach((question,index)=>{
  const row=elem('section',{class:'question'});row.append(elem('span',{class:'question-kind',text:`سؤال ${fa(index+1)} · ${typeLabels[question.type]||question.type} · ${fa(question.points??1)} نمره`}));row.append(elem('small',{class:'question-skill',text:(question.skill||draft.topic)+' · '+(cognitiveLabels[question.cognitiveLevel]||'کاربرد')}));
  if(editing){
   const editor=elem('div',{class:'question-editor'});editor.append(field('صورت سؤال',question.prompt,value=>question.prompt=value));
   if(question.type==='choice'){
    question.options.forEach((option,j)=>{const label=elem('label',{class:'option-editor',text:['الف','ب','پ','ت'][j]}),input=elem('input',{value:option,maxLength:220});input.setAttribute('aria-label',`گزینهٔ ${['الف','ب','پ','ت'][j]} سؤال ${fa(index+1)}`);input.oninput=()=>{question.options[j]=input.value;changed();};label.append(input);editor.append(label);});
    const label=elem('label',{class:'field',text:'گزینهٔ درست'}),select=elem('select');question.options.forEach((_option,j)=>select.append(elem('option',{value:String(j),text:['الف','ب','پ','ت'][j]})));select.value=String(question.correctIndex);select.onchange=()=>{question.correctIndex=Number(select.value);changed();};label.append(select);editor.append(label);
   }else if(question.type==='boolean'){const label=elem('label',{class:'field',text:'پاسخ درست'}),select=elem('select');select.append(elem('option',{value:'true',text:'درست'}),elem('option',{value:'false',text:'نادرست'}));select.value=String(question.correctValue);select.onchange=()=>{question.correctValue=select.value==='true';changed();};label.append(select);editor.append(label);}
   else editor.append(field(question.type==='fill'?'پاسخ جای خالی':'پاسخ نمونه',question.answer,value=>question.answer=value,{maxLength:1000}));
   editor.append(field('توضیح پاسخ (اختیاری)',question.explanation,value=>question.explanation=value));editor.append(field('مهارت مورد سنجش',question.skill||draft.topic,value=>question.skill=value,{maxLength:120}));
   const pointsLabel=elem('label',{class:'field',text:'بارم سؤال (۰٫۲۵ تا ۱۰)'}),pointsInput=elem('input',{type:'number',min:'0.25',max:'10',step:'0.25',value:String(question.points??1)});
   pointsInput.oninput=()=>{question.points=Number(pointsInput.value);changed();};pointsLabel.append(pointsInput);editor.append(pointsLabel);
   const level=elem('label',{class:'field',text:'سطح شناختی'}),levelSelect=elem('select');Object.entries(cognitiveLabels).forEach(([value,label])=>levelSelect.append(elem('option',{value,text:label})));levelSelect.value=question.cognitiveLevel||'apply';levelSelect.onchange=()=>{question.cognitiveLevel=levelSelect.value;changed();};level.append(levelSelect);editor.append(level);row.append(editor);
  }else{
   const heading=elem('div',{class:'question-top'});heading.append(elem('span',{class:'question-no',text:fa(index+1)+'.'}),elem('h3',{text:question.prompt}));row.append(heading);
   if(question.type==='choice'){const options=elem('ol',{class:'options'});question.options.forEach((option,j)=>{const item=elem('li');item.append(elem('span',{class:'option-letter',text:['الف','ب','پ','ت'][j]}),elem('span',{text:option}));options.append(item);});row.append(options);}
   else if(question.type==='boolean'){const options=elem('ol',{class:'options'});['درست','نادرست'].forEach((label,j)=>{const item=elem('li');item.append(elem('span',{class:'option-letter',text:j===0?'الف':'ب'}),elem('span',{text:label}));options.append(item);});row.append(options);}else row.append(elem('div',{class:'answer-space'}));
   if(showAnswers){const answerText=question.type==='choice'?`${['الف','ب','پ','ت'][question.correctIndex]}) ${question.options[question.correctIndex]}`:question.type==='boolean'?(question.correctValue?'درست':'نادرست'):question.answer;const answer=elem('div',{class:'teacher-answer',text:'پاسخ: '+answerText});if(question.explanation)answer.append(elem('small',{text:question.explanation}));row.append(answer);}
  }
  questionList.append(row);
 });
 doc.append(questionList);
 $('output-note').textContent=draft.reference?'سؤال‌ها از متن مرجع درخواست شده‌اند؛ تطبیق نهایی با آموزگار است.':'پاسخ‌نامه جدا از برگهٔ دانش‌آموز چاپ می‌شود.';updateControls();
}
function spec(){const values=new FormData(form);return {title:values.get('title'),topic:values.get('topic'),subject:values.get('subject'),grade:Number(values.get('grade')),count:Number(values.get('count')),difficulty:values.get('difficulty'),kind:values.get('kind'),reference:values.get('reference'),thinkingStyle:values.get('thinkingStyle'),printFont:values.get('printFont'),pageMargin:values.get('pageMargin'),pageBorder:values.get('pageBorder'),questionColumns:Number(values.get('questionColumns')),showMetadataTable:values.get('showMetadataTable')==='on',showBlueprint:values.get('showBlueprint')==='on'};}
function applySpec(exam){const defaults={thinkingStyle:'balanced',printFont:'vazirmatn',pageMargin:'normal',pageBorder:'thin',questionColumns:1,showMetadataTable:true,showBlueprint:true};const value={...defaults,...exam};for(const name of ['title','topic','subject','grade','count','difficulty','reference','thinkingStyle','printFont','pageMargin','pageBorder','questionColumns'])form.elements.namedItem(name).value=String(value[name]??'');form.elements.namedItem('showMetadataTable').checked=value.showMetadataTable!==false;form.elements.namedItem('showBlueprint').checked=value.showBlueprint!==false;form.querySelector(`input[name="kind"][value="${exam.kind}"]`).checked=true;$('source-count').textContent=fa((exam.reference||'').length)+' / ۶۰۰۰';}
function mayReplace(){return !dirty||!draft||confirm('آزمون فعلی تغییر ذخیره‌نشده دارد. بدون ذخیره ادامه می‌دهی؟');}
form.addEventListener('submit',async event=>{
 event.preventDefault();if(busy||pending||!form.reportValidity()||!mayReplace())return;
 const settings=spec();controller=new AbortController();const active=controller;const timeout=setTimeout(()=>active.abort(),100000);busy=true;notify('');updateControls();
 try{const result=await api('/generate',settings,'POST',active.signal);if(active.signal.aborted)return;draft=result.exam;savedId=null;revision=0;publication=null;dirty=true;editing=false;showAnswers=false;renderPublication();render();notify('آزمون ساخته شد. سؤال‌ها و پاسخ‌ها را مرور کن؛ هر بخش قابل ویرایش است.');document.querySelector('.document-area')?.scrollIntoView({behavior:'smooth',block:'start'});}
 catch(error){if(error.name==='AbortError'||error.name==='TimeoutError')notify('دریافت پاسخ متوقف شد. برگهٔ قبلی را حفظ کردیم؛ می‌توانی با تعداد سؤال کمتر دوباره امتحان کنی.',true);else notify(error.message,true);}
 finally{clearTimeout(timeout);busy=false;controller=null;updateControls();}
});
$('cancel').onclick=()=>controller?.abort();
$('edit').onclick=()=>{editing=!editing;render();};
$('new-exam').onclick=()=>{if(!mayReplace())return;if(resultsRefreshTimer){clearInterval(resultsRefreshTimer);resultsRefreshTimer=null;}draft=null;savedId=null;revision=0;publication=null;dirty=false;editing=false;showAnswers=false;notify('');renderPublication();render();form.elements.namedItem('topic').focus();};
form.elements.namedItem('reference').addEventListener('input',event=>$('source-count').textContent=fa(event.target.value.length)+' / ۶۰۰۰');

function loadBrowserScript(url,globalName){
 if(window[globalName])return Promise.resolve(window[globalName]);
 return new Promise((resolve,reject)=>{
  const existing=document.querySelector('script[data-smartclass-loader="'+globalName+'"]');
  if(existing){existing.addEventListener('load',()=>resolve(window[globalName]),{once:true});existing.addEventListener('error',()=>reject(Error('بارگذاری ابزار استخراج فایل ناموفق بود.')),{once:true});return;}
  const script=document.createElement('script');script.src=url;script.async=true;script.crossOrigin='anonymous';script.dataset.smartclassLoader=globalName;
  script.onload=()=>window[globalName]?resolve(window[globalName]):reject(Error('ابزار استخراج فایل در دسترس نیست.'));
  script.onerror=()=>reject(Error('ارتباط با کتابخانهٔ استخراج فایل برقرار نشد.'));
  document.head.append(script);
 });
}
async function extractReferenceFile(file){
 const status=$('source-file-status'),reference=form.elements.namedItem('reference');
 if(!file)return;
 if(file.size>20*1024*1024){status.textContent='حجم فایل باید کمتر از ۲۰ مگابایت باشد.';return;}
 if(reference.value.trim()&&!confirm('متن فعلی با محتوای فایل جایگزین شود؟'))return;
 const extension=file.name.toLowerCase().split('.').pop();
 status.textContent='در حال استخراج متن فایل…';
 try{
  let extracted='';
  if(extension==='txt'||extension==='md')extracted=await file.text();
  else if(extension==='docx'){
   const mammoth=await loadBrowserScript('https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js','mammoth');
   const result=await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()});
   extracted=result.value||'';
  }else if(extension==='pdf'){
   const pdfjs=await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.min.mjs');
   pdfjs.GlobalWorkerOptions.workerSrc='https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs';
   const pdf=await pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
   const pageLimit=Math.min(pdf.numPages,40),parts=[];
   for(let pageNumber=1;pageNumber<=pageLimit;pageNumber++){
    const page=await pdf.getPage(pageNumber),content=await page.getTextContent();
    parts.push(content.items.map(item=>(typeof item.str==='string'?item.str:'')+(item.hasEOL?'\n':' ')).join(''));
   }
   extracted=parts.join('\n');
   if(pdf.numPages>pageLimit)status.textContent='فقط ۴۰ صفحهٔ نخست استخراج شد؛ متن را بازبینی کن.';
  }else throw Error('این قالب فایل پشتیبانی نمی‌شود. PDF، DOCX، TXT یا MD انتخاب کن.');
  extracted=extracted.replace(/\u0000/g,'').replace(/[ \t]+\n/g,'\n').trim();
  if(!extracted)throw Error('متن قابل استخراج پیدا نشد. ممکن است PDF اسکن‌شده یا تصویری باشد.');
  const truncated=extracted.length>6000;
  reference.value=extracted.slice(0,6000);
  $('source-count').textContent=fa(reference.value.length)+' / ۶۰۰۰';
  reference.dispatchEvent(new Event('input',{bubbles:true}));
  status.textContent=truncated?'۶۰۰۰ نویسهٔ نخست وارد شد؛ متن را کوتاه و بازبینی کن.':'متن فایل با موفقیت استخراج شد؛ پیش از ساخت آزمون آن را مرور کن.';
 }catch(error){
  status.textContent=error.message||'استخراج فایل انجام نشد.';
 }
}

$('source-file').addEventListener('change',event=>{
 const file=event.target.files?.[0];
 void extractReferenceFile(file);
 event.target.value='';
});
async function refreshHistory(){const result=await api();if(user&&result.user.id!==user.id){lock('حساب کاربری عوض شده است؛ آزمون‌ساز را دوباره باز کن.');throw Error('حساب کاربری تغییر کرده است.');}user=result.user;exams=result.exams;$('saved-count').textContent=fa(result.total);return result;}
function historyMessage(text){let node=$('history-message');if(!node){node=elem('p',{id:'history-message',class:'message error'});$('history-list').before(node);}node.textContent=text;node.hidden=!text;}
function renderHistory(){
 const list=$('history-list');list.replaceChildren();
 if(!exams.length){list.append(elem('p',{class:'history-empty',text:'هنوز آزمونی ذخیره نکرده‌ای. پس از ساخت و بازبینی، «ذخیره در حساب» را بزن.'}));return;}
 for(const item of exams){
  const row=elem('div',{class:'history-item'}),open=elem('button',{class:'history-open',type:'button'});open.append(elem('b',{text:item.title}),elem('small',{text:`${item.subject} · پایهٔ ${grades[item.grade-1]} · ${fa(item.count)} سؤال · ${new Date(item.updated).toLocaleDateString('fa-IR')}`}));
  open.onclick=async()=>{if(pending||!mayReplace())return;pending=true;updateControls();try{const data=await api('/'+item.id);draft=data.exam;savedId=data.id;revision=data.revision;dirty=false;editing=false;showAnswers=false;applySpec(draft);await loadPublication();render();$('history').close();notify('آزمون ذخیره‌شده باز شد.');}catch(error){historyMessage(error.message);}finally{pending=false;updateControls();}};
  const remove=elem('button',{class:'text-button',text:'حذف',type:'button'});remove.setAttribute('aria-label','حذف آزمون '+item.title);remove.onclick=async()=>{if(pending)return;if(!confirm(`آزمون «${item.title}» از حساب تو حذف شود؟`))return;pending=true;updateControls();try{await api('/'+item.id,undefined,'DELETE');if(savedId===item.id){savedId=null;revision=0;publication=null;dirty=!!draft;renderPublication();updateControls();}await refreshHistory();renderHistory();}catch(error){historyMessage(error.message);}finally{pending=false;updateControls();}};
  row.append(open,remove);list.append(row);
 }
}
$('bank-open').onclick=()=>void openQuestionBank();
$('bank-close').onclick=()=>$('question-bank').close();
$('question-bank').addEventListener('close',()=> $('bank-open').focus());
for(const id of ['bank-search','bank-subject','bank-grade','bank-type'])$(id).addEventListener(id==='bank-search'?'input':'change',renderBankList);
$('bank-save-current').onclick=()=>void saveCurrentToBank();
$('bank-export').onclick=exportQuestionBank;
$('bank-import-open').onclick=()=>$('bank-import-file').click();
$('bank-import-file').addEventListener('change',event=>{const file=event.target.files?.[0];void importQuestionBank(file);event.target.value='';});
$('bank-add-selected').onclick=useSelectedBankQuestions;
$('history-open').onclick=async()=>{if(pending||busy)return;pending=true;updateControls();try{await refreshHistory();renderHistory();historyMessage('');$('history').showModal();}catch(error){notify(error.message,true);}finally{pending=false;updateControls();}};
$('history-close').onclick=()=>$('history').close();
$('history').addEventListener('close',()=>$('history-open').focus());
$('save').onclick=async()=>{
 if(!draft||busy||pending)return;pending=true;updateControls();notify('');
 try{await saveDraft();await loadPublication();notify('آزمون در حساب تو ذخیره شد.');}
 catch(error){notify(error.message,true);}finally{pending=false;updateControls();}
};
async function saveDraft(){
 const data=await api(savedId?'/'+savedId:'',{exam:draft,revision},savedId?'PUT':'POST');
 savedId=data.id;revision=data.revision;dirty=false;await refreshHistory();return data;
}
function toLocalDateTime(value){
 if(!value)return '';
 const date=new Date(Number(value));
 if(!Number.isFinite(date.getTime()))return '';
 const pad=n=>String(n).padStart(2,'0');
 return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())+'T'+pad(date.getHours())+':'+pad(date.getMinutes());
}
function fromLocalDateTime(value){
 if(!value)return null;
 const timestamp=new Date(value).getTime();
 return Number.isFinite(timestamp)?timestamp:NaN;
}
function renderPublication(){
 const section=$('online-publish');section.hidden=!draft;
 $('publication-result').hidden=!publication;
 $('results-open').disabled=busy||pending||!savedId||!publication;
 $('disable-publication').disabled=busy||pending||!savedId||!publication||!publication.active;
 $('publish-online').disabled=busy||pending||!draft;
 if(publication){
  $('online-duration').value=String(publication.durationMinutes||0);
  $('online-start').value=toLocalDateTime(publication.startsAt);
  $('online-end').value=toLocalDateTime(publication.endsAt);
  $('shuffle-questions').checked=!!publication.shuffleQuestions;
  $('shuffle-options').checked=!!publication.shuffleOptions;
  $('show-results').checked=!!publication.showResults;
  $('integrity-monitoring').checked=!!publication.integrityMonitoring;
  $('screen-recording').checked=!!publication.screenRecordingEnabled;
  $('publication-code').textContent=publication.code;
  $('exam-link').value=location.origin+'/take-exam/?code='+publication.code;
  const now=Date.now();
  const scheduleState=publication.startsAt&&publication.startsAt>now?'شروع در '+new Date(publication.startsAt).toLocaleString('fa-IR')+' برنامه‌ریزی شده است.':publication.endsAt&&publication.endsAt<=now?'مهلت آزمون تمام شده است.':'';
  $('publication-status').textContent=(!publication.active?'این آزمون بسته شده است؛ برای فعال‌سازی دوباره، انتشار را بزن.':scheduleState||('لینک آزمون فعال است. مدت: '+(publication.durationMinutes?fa(publication.durationMinutes)+' دقیقه':'بدون محدودیت زمانی')))+(publication.integrityMonitoring?' گزارش تمرکز فعال است.':' گزارش تمرکز غیرفعال است.')+(publication.screenRecordingEnabled?' درخواست ضبط صفحه برای دانش‌آموز فعال است.':' ضبط صفحه غیرفعال است.');
  $('disable-publication').textContent=publication.active?'بستن آزمون':'آزمون بسته است';
 }
}
async function loadPublication(){
 if(!savedId){publication=null;renderPublication();return;}
 try{
  const data=await api('/'+savedId+'/publication');
  publication=data.publication||null;
  renderPublication();
 }catch(error){publication=null;renderPublication();notify(error.message,true);}
}
$('publish-online').onclick=async()=>{
 if(!draft||busy||pending)return;
 pending=true;updateControls();notify('');
 try{
  if(!savedId||dirty)await saveDraft();
  const settings={
   durationMinutes:Number($('online-duration').value),
   startsAt:fromLocalDateTime($('online-start').value),
   endsAt:fromLocalDateTime($('online-end').value),
   shuffleQuestions:$('shuffle-questions').checked,
   shuffleOptions:$('shuffle-options').checked,
   showResults:$('show-results').checked,
   integrityMonitoring:$('integrity-monitoring').checked,
   screenRecordingEnabled:$('screen-recording').checked
  };
  const data=await api('/'+savedId+'/publish',settings,'POST');
  publication=data.publication;renderPublication();
  $('publication-result').hidden=false;
  notify('لینک آزمون آنلاین ساخته شد. کد را برای دانش‌آموزان بفرست.');
 }catch(error){notify(error.message,true);}
 finally{pending=false;updateControls();renderPublication();}
};
$('copy-exam-link').onclick=async()=>{
 const value=$('exam-link').value;
 try{await navigator.clipboard.writeText(value);notify('لینک آزمون کپی شد.');}
 catch{ $('exam-link').focus();$('exam-link').select();notify('لینک انتخاب شد؛ آن را کپی کن.');}
};
$('disable-publication').onclick=async()=>{
 if(!savedId||!publication||pending)return;
 if(!confirm('شرکت دانش‌آموزان در این آزمون متوقف شود؟'))return;
 pending=true;updateControls();
 try{
  await api('/'+savedId+'/publication',{active:false},'PUT');
  publication={...publication,active:false};renderPublication();notify('آزمون آنلاین بسته شد.');
 }catch(error){notify(error.message,true);}
 finally{pending=false;updateControls();}
};
function renderResults(items,active=[],analysis=[]){
 const box=$('exam-results');box.replaceChildren();box.hidden=false;
 const heading=elem('div',{class:'results-heading'});
 heading.append(elem('b',{text:'پاسخ‌های ثبت‌شده'}),elem('span',{text:fa(items.length)+' پاسخ'}));
 const refreshButton=elem('button',{class:'button small',type:'button',text:'به‌روزرسانی وضعیت'});
 refreshButton.onclick=()=>void loadResults().catch(error=>notify(error.message,true));
 const exportButton=elem('button',{class:'button small',type:'button',text:'دریافت گزارش CSV'});
 exportButton.disabled=!items.length;exportButton.onclick=()=>downloadResultsCsv(items);
 heading.append(refreshButton,exportButton);box.append(heading);
 const graded=items.filter(item=>item.status==='graded');
 const pendingReview=items.filter(item=>item.status==='needs_review').length;
 const totalFocusEvents=items.reduce((sum,item)=>sum+Number(item.integrity_events||0),0);
 const average=graded.length?graded.reduce((sum,item)=>sum+(Number(item.auto_score||0)+Number(item.manual_score||0))/Math.max(1,Number(item.max_score||0))*100,0)/graded.length:null;
 const metrics=elem('div',{class:'result-metrics'});
 for(const [label,value] of [['شرکت‌کنندگان ثبت‌نهایی',fa(items.length)],['نیازمند تصحیح',fa(pendingReview)],['رویدادهای پایش',fa(totalFocusEvents)],['میانگین نمرهٔ نهایی',average===null?'—':fa(Math.round(average))+'٪']]){
  const card=elem('div',{class:'result-metric'});card.append(elem('small',{text:label}),elem('strong',{text:value}));metrics.append(card);
 }
 box.append(metrics);
 const live=elem('section',{class:'live-roster'});
 const liveHeading=elem('div',{class:'results-heading'});
 liveHeading.append(elem('b',{text:'جلسه‌های شروع‌شده و هنوز ثبت‌نشده'}),elem('span',{text:fa(active.length)+' نفر'}));
 live.append(liveHeading);
 live.append(elem('p',{class:'muted monitoring-disclaimer',text:'آخرین فعالیت با ذخیره پاسخ، رخداد تمرکز یا ضربان اتصال به‌روزرسانی می‌شود. رخدادهای تمرکز صرفاً برای بررسی معلم‌اند و به‌تنهایی اثبات تقلب نیستند.'}));
 if(!active.length)live.append(elem('p',{class:'muted',text:'در حال حاضر جلسهٔ ثبت‌نشده‌ای وجود ندارد.'}));
 active.forEach(item=>{
  const row=elem('article',{class:'live-student-row'});
  const info=elem('div',{class:'online-result-info'});
  info.append(elem('b',{text:item.student_name}),elem('small',{text:(item.class_name||'بدون نام کلاس')+' · شروع: '+new Date(item.started_at).toLocaleTimeString('fa-IR')}));
  const lastAt=Number(item.last_activity||item.started_at);
  const age=Math.max(0,Math.floor((Date.now()-lastAt)/1000));
  const activity=item.integrity_events||0;
  const meta=elem('div',{class:'live-student-meta'});
  meta.append(elem('span',{class:'live-event-count',text:'آخرین فعالیت: '+(age<60?fa(age)+' ثانیه پیش':fa(Math.floor(age/60))+' دقیقه پیش')}));
  meta.append(elem('small',{class:'muted',text:fa(activity)+' رویداد پایش ثبت‌شده'}));
  row.append(info,meta);live.append(row);
 });
 box.append(live);
 if(analysis.length){
  const section=elem('section',{class:'question-analysis'});
  const title=elem('div',{class:'results-heading'});
  title.append(elem('b',{text:'تحلیل عملکرد سؤال‌ها'}),elem('span',{text:'از پاسخ‌های ثبت‌نهایی‌شده'}));section.append(title);
  analysis.forEach(item=>{
   const row=elem('article',{class:'analysis-row'});
   row.append(elem('b',{text:'سؤال '+fa(item.index+1)+': '+item.prompt}));
   const summary=item.accuracy===null?'پاسخ تشریحی · نیازمند بررسی معلم':
    fa(item.answered||0)+' پاسخ داده‌شده از '+fa(item.submitted||0)+' · '+fa(item.correct||0)+' پاسخ صحیح · دقت '+fa(item.accuracy)+'٪';
   row.append(elem('small',{class:'muted',text:summary}));
   if(item.accuracy!==null){
    const track=elem('div',{class:'analysis-track'}),bar=elem('span');
    bar.style.width=Math.max(0,Math.min(100,item.accuracy))+'%';track.append(bar);row.append(track);
   }
   section.append(row);
  });
  box.append(section);
 }
 if(!items.length){box.append(elem('p',{class:'muted',text:'هنوز دانش‌آموزی پاسخ‌هایش را ثبت نکرده است.'}));return;}
 items.forEach(item=>{
  const row=elem('article',{class:'online-result-row'});
  const info=elem('div',{class:'online-result-info'});
  info.append(elem('b',{text:item.student_name}),elem('small',{text:(item.class_name||'بدون نام کلاس')+' · '+(item.submitted_at?new Date(item.submitted_at).toLocaleString('fa-IR'):'ثبت شده')}));
  if(Number(item.integrity_events||0)>0)info.append(elem('small',{class:'integrity-count',text:fa(item.integrity_events)+' رویداد پایش ثبت‌شده'}));
  const score=elem('span',{class:'online-result-score',text:item.status==='needs_review'?'نیازمند تصحیح':fa(Number(item.auto_score||0)+Number(item.manual_score||0))+' از '+fa(item.max_score)});
  const open=elem('button',{class:'button small',text:'بررسی پاسخ‌ها',type:'button'});
  open.onclick=()=>void openSubmission(item.id);
  row.append(info,score,open);box.append(row);
 });
}
function csvCell(value){
 const text=String(value??'');return '"'+text.replace(/"/g,'""')+'"';
}
function downloadResultsCsv(items){
 const rows=[['نام دانش‌آموز','کلاس','زمان ثبت','نمرهٔ خودکار','نمرهٔ تشریحی','حداکثر نمره','وضعیت','رخدادهای تمرکز','مدت پاسخ‌گویی (ثانیه)']];
 for(const item of items){
  const status=item.status==='needs_review'?'نیازمند تصحیح':item.status==='graded'?'تصحیح‌شده':'در حال انجام';
  rows.push([item.student_name,item.class_name,item.submitted_at?new Date(item.submitted_at).toLocaleString('fa-IR'):'',item.auto_score,item.manual_score,item.max_score,status,item.integrity_events||0,item.elapsed_seconds]);
 }
 const csv='\\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\\r\\n');
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
 const link=elem('a',{href:url,download:'SmartClass-exam-results.csv'});link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1200);
}
async function loadResults(){
 if(!savedId)return;
 const data=await api('/'+savedId+'/results');
 renderResults(data.results||[],data.active||[],data.analysis||[]);
 $('result-detail').hidden=true;
}
async function openSubmission(id){
 if(pending)return;
 pending=true;updateControls();
 try{
  const data=await api('/'+savedId+'/results/'+id),submission=data.submission;
  const box=$('result-detail');box.replaceChildren();box.hidden=false;
  const title=elem('div',{class:'results-heading'});
  title.append(elem('b',{text:'کارنامهٔ '+submission.studentName}),elem('span',{text:submission.className||'بدون نام کلاس'}));box.append(title);
  box.append(elem('p',{class:'muted',text:'زمان پاسخ‌گویی: '+fa(Math.floor(submission.elapsedSeconds/60))+' دقیقه · نمرهٔ خودکار: '+fa(submission.autoScore)+' از '+fa(submission.maxScore)}));
  const integrityEvents=Array.isArray(submission.integrityEvents)?submission.integrityEvents:[];
  const eventCounts=integrityEvents.reduce((counts,event)=>{counts[event.event_type]=(counts[event.event_type]||0)+1;return counts;},{});
  const integrityCard=elem('section',{class:'integrity-report'});
  integrityCard.append(elem('b',{text:'گزارش تمرکز آزمون'}));
  integrityCard.append(elem('p',{text:integrityEvents.length?('مجموع '+fa(integrityEvents.length)+' رخداد ثبت شده است؛ این گزارش به‌تنهایی اثبات تقلب نیست.'):'هیچ رخداد تمرکزی ثبت نشده است.'}));
  if(integrityEvents.length){
   integrityCard.append(elem('small',{text:'پنهان‌شدن تب: '+fa(eventCounts.tab_hidden||0)+' · خروج پنجره از حالت فعال: '+fa(eventCounts.window_blur||0)}));
   integrityCard.append(elem('small',{text:'قطع اتصال: '+fa(eventCounts.connection_lost||0)+' · بازگشت اتصال: '+fa(eventCounts.connection_restored||0)}));
   const eventList=elem('ul',{class:'integrity-event-list'});
   for(const event of integrityEvents){const label=event.event_type==='tab_hidden'?'تب آزمون پنهان شد':event.event_type==='window_blur'?'پنجره از حالت فعال خارج شد':event.event_type==='connection_lost'?'اتصال اینترنت قطع شد':event.event_type==='connection_restored'?'اتصال اینترنت بازگشت':'رویداد پایش';eventList.append(elem('li',{text:label+' · '+new Date(Number(event.occurred_at)).toLocaleString('fa-IR')}));}
   integrityCard.append(eventList);
  }
  box.append(integrityCard);
  const manualScores={};
  let shortCount=0;
  submission.questions.forEach(q=>{
   const row=elem('article',{class:'graded-question'});
   row.append(elem('b',{text:(q.index+1)+'. '+q.prompt}));
   if(q.skill||q.cognitiveLevel)row.append(elem('small',{class:'muted',text:[q.skill,q.cognitiveLevel].filter(Boolean).join(' · ')}));
   if(q.type==='choice'){
    const options=Array.isArray(q.options)?q.options:[];
    const chosen=q.answer===null?'بدون پاسخ':(options[q.answer]||'گزینه انتخاب‌شده');
    const correct=options[q.correctIndex]||'';
    row.append(elem('p',{text:'پاسخ دانش‌آموز: '+chosen}));
    row.append(elem('p',{class:'correct-answer',text:'پاسخ درست: '+correct}));
    row.append(elem('small',{class:'muted',text:q.isCorrect?'پاسخ دانش‌آموز صحیح است.':'پاسخ دانش‌آموز نادرست است.'}));
   }else if(q.type==='boolean'){
    const chosen=q.answer===true?'درست':q.answer===false?'نادرست':'بدون پاسخ';
    const correct=q.correctValue===true?'درست':'نادرست';
    row.append(elem('p',{text:'پاسخ دانش‌آموز: '+chosen}));
    row.append(elem('p',{class:'correct-answer',text:'پاسخ درست: '+correct}));
    row.append(elem('small',{class:'muted',text:q.isCorrect?'پاسخ دانش‌آموز صحیح است.':'پاسخ دانش‌آموز نادرست است.'}));
   }else if(q.type==='fill'){
    row.append(elem('p',{text:'پاسخ دانش‌آموز: '+(q.answer||'بدون پاسخ')}));
    row.append(elem('p',{class:'correct-answer',text:'پاسخ مورد انتظار: '+q.expectedAnswer}));
    row.append(elem('small',{class:'muted',text:q.isCorrect?'پاسخ جای خالی صحیح است.':'پاسخ جای خالی نادرست است.'}));
   }else{
    shortCount++;
    row.append(elem('p',{text:'پاسخ دانش‌آموز: '+(q.answer||'بدون پاسخ')}));
    row.append(elem('p',{class:'correct-answer',text:'پاسخ نمونه: '+q.expectedAnswer}));
    const label=elem('label',{class:'field',text:'نمرهٔ این پاسخ (از ۰ تا '+fa(q.points??1)+')'});
    const input=elem('input',{type:'number',min:'0',max:String(q.points??1),step:'0.25',value:String(q.manualScore===null?0:q.manualScore)});
    input.addEventListener('input',()=>{manualScores[String(q.index)]=Number(input.value);});
    manualScores[String(q.index)]=q.manualScore===null?0:Number(q.manualScore);
    label.append(input);row.append(label);
   }
   if(q.explanation)row.append(elem('small',{class:'muted',text:q.explanation}));
   box.append(row);
  });
  if(shortCount){
   const grade=elem('button',{class:'button primary',text:'ثبت نمره‌های تشریحی',type:'button'});
   grade.onclick=async()=>{
    for(const input of box.querySelectorAll('input[type="number"]')){
     if(input.value===''||Number(input.value)<0||Number(input.value)>Number(input.max)){notify('نمرهٔ پاسخ باید بین صفر و بارم همان سؤال باشد.',true);return;}
    }
    grade.disabled=true;
    try{
     await api('/'+savedId+'/results/'+id+'/grade',{manualScores},'POST');
     notify('نمرهٔ تشریحی ثبت شد.');
     await loadResults();
     await openSubmission(id);
    }catch(error){notify(error.message,true);grade.disabled=false;}
   };
   box.append(grade);
  }else{
   box.append(elem('p',{class:'correct-answer',text:'تصحیح خودکار کامل شده است.'}));
  }
 }catch(error){notify(error.message,true);}
 finally{pending=false;updateControls();}
}
$('results-open').onclick=async()=>{
 if(!savedId||!publication||pending)return;
 pending=true;updateControls();
 try{
  await loadResults();
  if(resultsRefreshTimer)clearInterval(resultsRefreshTimer);
  resultsRefreshTimer=setInterval(()=>{
   if(!pending&&savedId&&publication&&!$('exam-results').hidden&&$('result-detail').hidden){
    void loadResults().catch(error=>notify(error.message,true));
   }
  },15000);
 }catch(error){notify(error.message,true);}
 finally{pending=false;updateControls();}
};


function bankMatches(item){
 const search=$('bank-search').value.trim().toLocaleLowerCase('fa');
 const subject=$('bank-subject').value,grade=$('bank-grade').value,type=$('bank-type').value;
 const question=item.question;
 const haystack=[question.prompt,item.topic,...(item.tags||[])].join(' ').toLocaleLowerCase('fa');
 return (!search||haystack.includes(search))&&(!subject||item.subject===subject)&&(!grade||String(item.grade)===grade)&&(!type||question.type===type);
}
function renderBankList(){
 const list=$('bank-list');list.replaceChildren();
 const filtered=bankQuestions.filter(bankMatches);
 $('bank-status').textContent=filtered.length+' سؤال نمایش داده می‌شود · '+bankSelected.size+' سؤال انتخاب شده';
 if(!filtered.length){list.append(elem('p',{class:'history-empty',text:bankQuestions.length?'با این فیلترها سؤالی پیدا نشد.':'بانک سؤال هنوز خالی است؛ سؤال‌های آزمون فعلی را ذخیره کن.'}));updateControls();return;}
 for(const item of filtered){
  const row=elem('article',{class:'bank-item'});
  const label=elem('label',{class:'bank-choice'});
  const check=elem('input',{type:'checkbox',checked:bankSelected.has(item.id)});
  check.onchange=()=>{if(check.checked)bankSelected.add(item.id);else bankSelected.delete(item.id);renderBankList();};
  const textBox=elem('span',{class:'bank-question-text'});
  textBox.append(elem('b',{text:item.question.prompt}),elem('small',{text:(item.subject||'بدون درس')+' · پایهٔ '+fa(item.grade)+' · '+(typeLabels[item.question.type]||item.question.type)}));
  label.append(check,textBox);
  const remove=elem('button',{class:'text-button',text:'حذف',type:'button'});
  remove.setAttribute('aria-label','حذف سؤال '+item.question.prompt);
  remove.onclick=async()=>{if(pending)return;if(!confirm('این سؤال از بانک آموزگار حذف شود؟'))return;pending=true;updateControls();try{await api('/question-bank/'+item.id,undefined,'DELETE');bankQuestions=bankQuestions.filter(x=>x.id!==item.id);bankSelected.delete(item.id);renderBankList();}catch(error){notify(error.message,true);}finally{pending=false;updateControls();}};
  row.append(label,remove);list.append(row);
 }
 updateControls();
}
async function openQuestionBank(){
 if(!user||pending||busy)return;
 pending=true;updateControls();
 try{
  const data=await api('/question-bank');bankQuestions=data.questions||[];bankSelected.clear();
  const subject=$('bank-subject');subject.replaceChildren(elem('option',{value:'',text:'همهٔ درس‌ها'}));
  (data.subjects||[]).forEach(item=>subject.append(elem('option',{value:item,text:item})));
  const grade=$('bank-grade');grade.replaceChildren(elem('option',{value:'',text:'همهٔ پایه‌ها'}));
  grades.forEach((value,index)=>grade.append(elem('option',{value:String(index+1),text:'پایهٔ '+value})));
  $('bank-search').value='';subject.value='';grade.value='';$('bank-type').value='';
  renderBankList();$('question-bank').showModal();
 }catch(error){notify(error.message,true);}
 finally{pending=false;updateControls();}
}
function arrangeBankQuestions(items){
 const allowed=new Set(['choice','short','boolean','fill']);
 if(items.some(item=>!allowed.has(item.question.type)))throw Error('این بانک شامل نوع سؤال پشتیبانی‌نشده است.');
 return items.map(item=>item.question);
}
async function saveCurrentToBank(){
 if(!draft||pending)return;
 pending=true;updateControls();
 try{
  const data=await api('/question-bank/bulk',{subject:draft.subject,grade:draft.grade,topic:draft.topic,questions:draft.questions},'POST');
  const refreshed=await api('/question-bank');bankQuestions=refreshed.questions||[];renderBankList();
  $('bank-status').textContent=data.inserted+' سؤال جدید ذخیره شد؛ '+data.duplicates+' مورد تکراری بود.';
 }catch(error){notify(error.message,true);}
 finally{pending=false;updateControls();}
}
function exportQuestionBank(){
 if(!bankQuestions.length){$('bank-status').textContent='بانک سؤال خالی است.';return;}
 const payload={format:'smartclass-question-bank',version:1,exportedAt:new Date().toISOString(),questions:bankQuestions};
 const url=URL.createObjectURL(new Blob(['\\uFEFF'+JSON.stringify(payload,null,2)],{type:'application/json;charset=utf-8'}));
 const link=elem('a',{href:url,download:'SmartClass-question-bank.json'});link.click();setTimeout(()=>URL.revokeObjectURL(url),1200);
 $('bank-status').textContent='فایل پشتیبان بانک سؤال آماده شد.';
}
async function importQuestionBank(file){
 if(!file)return;
 if(file.size>2_000_000){$('bank-status').textContent='حجم فایل باید کمتر از ۲ مگابایت باشد.';return;}
 let parsed;
 try{parsed=JSON.parse(await file.text());}catch{$('bank-status').textContent='فایل JSON قابل‌خواندن نیست.';return;}
 const source=Array.isArray(parsed)?parsed:parsed?.questions;
 if(!Array.isArray(source)||!source.length||source.length>500){$('bank-status').textContent='فایل باید شامل ۱ تا ۵۰۰ سؤال باشد.';return;}
 const fallbackSubject=$('bank-subject').value||draft?.subject||form.elements.namedItem('subject').value;
 const fallbackGrade=Number($('bank-grade').value||draft?.grade||form.elements.namedItem('grade').value);
 const grouped=new Map();
 for(const item of source){
  const question=item?.question??item;
  const subject=item?.subject||fallbackSubject,grade=Number(item?.grade||fallbackGrade),topic=String(item?.topic??'');
  if(!subject||!Number.isInteger(grade)||grade<1||grade>9){$('bank-status').textContent='برای سؤال‌های فاقد مشخصات، درس و پایه را از فیلترها انتخاب کن.';return;}
  const key=[subject,grade,topic].join('::');
  if(!grouped.has(key))grouped.set(key,{subject,grade,topic,questions:[]});
  grouped.get(key).questions.push({question,tags:Array.isArray(item?.tags)?item.tags:[]});
 }
 pending=true;updateControls();$('bank-status').textContent='در حال درون‌ریزی '+fa(source.length)+' سؤال…';
 let inserted=0,duplicates=0;
 try{
  for(const group of grouped.values()){
   for(let i=0;i<group.questions.length;i+=50){
    const batch=group.questions.slice(i,i+50);
    const result=await api('/question-bank/bulk',{subject:group.subject,grade:group.grade,topic:group.topic,questions:batch},'POST');
    inserted+=Number(result.inserted||0);duplicates+=Number(result.duplicates||0);
   }
  }
  const refreshed=await api('/question-bank');bankQuestions=refreshed.questions||[];bankSelected.clear();renderBankList();
  $('bank-status').textContent=inserted+' سؤال وارد شد؛ '+duplicates+' سؤال تکراری نادیده گرفته شد.';
 }catch(error){$('bank-status').textContent='درون‌ریزی کامل نشد: '+error.message;}
 finally{pending=false;updateControls();}
}
function useSelectedBankQuestions(){
 const selected=bankQuestions.filter(item=>bankSelected.has(item.id));
 if(selected.length<2||selected.length>20){$('bank-status').textContent='برای ساخت آزمون، ۲ تا ۲۰ سؤال انتخاب کن.';return;}
 let questions;
 try{questions=arrangeBankQuestions(selected);}catch(error){$('bank-status').textContent=error.message;return;}
 const subject=selected[0].subject,grade=selected[0].grade;
 if(selected.some(item=>item.subject!==subject||item.grade!==grade)){$('bank-status').textContent='برای یک آزمون، فقط سؤال‌های یک درس و یک پایه را انتخاب کن.';return;}
 const types=questions.map(question=>question.type),uniqueTypes=[...new Set(types)];
 const kind=uniqueTypes.length===1?uniqueTypes[0]:'mixed';
 const base=draft||{...spec(),title:'آزمون از بانک سؤال',reference:''};
 draft={...base,subject,grade,count:questions.length,kind,questions};
 applySpec(draft);dirty=true;editing=false;showAnswers=false;render();
 $('question-bank').close();notify('سؤال‌های انتخاب‌شده به آزمون اضافه شدند. آزمون را مرور و ذخیره کن.');
}
async function verifyAccount(){const response=await fetch('/api/account/me',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000)});const data=await response.json();if(!data.user||data.user.id!==user?.id||!['teacher','admin'].includes(data.user.role)){lock('دسترسی حساب عوض شده است؛ دوباره با حساب آموزگار وارد شو.');throw Error('برای دریافت خروجی، حساب فعال آموزگار لازم است.');}}
async function print(answers){
 if(!draft||busy||pending)return;pending=true;updateControls();
 try{await verifyAccount();const markup=printDocument(draft,{answers});document.querySelector('.print-frame')?.remove();const frame=elem('iframe',{class:'print-frame',title:answers?'چاپ پاسخ‌نامه':'چاپ برگهٔ دانش‌آموز'});document.body.append(frame);frame.contentDocument.open();frame.contentDocument.write(markup);frame.contentDocument.close();await frame.contentDocument.fonts.ready;frame.contentWindow.focus();frame.contentWindow.print();}
 catch(error){notify(error.message,true);}finally{pending=false;updateControls();}
}
$('print-key').onclick=()=>void print(true);$('print-student').onclick=()=>void print(false);
$('export').onclick=async()=>{if(!draft||pending||busy)return;pending=true;updateControls();try{await verifyAccount();const blob=new Blob(['\uFEFF'+exportText(draft)],{type:'text/plain;charset=utf-8'}),url=URL.createObjectURL(blob),link=elem('a',{href:url,download:'SmartClass-Exam.txt'});link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(error){notify(error.message,true);}finally{pending=false;updateControls();}};
window.addEventListener('smartclass:exam-lock',()=>lock('برای دیدن آزمون‌ها دوباره وارد حساب آموزگار شو.'));
window.addEventListener('message',event=>{if(event.origin===location.origin&&event.source===parent&&event.data?.type==='smartclass:exam-lock')lock('برای دیدن آزمون‌ها دوباره وارد حساب آموزگار شو.');});
window.addEventListener('focus',()=>{if(user)void verifyAccount().catch(error=>notify(error.message,true));});
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
async function init(){
 try{const data=await refreshHistory();for(const subject of data.subjects)form.elements.namedItem('subject').append(elem('option',{value:subject,text:subject}));grades.forEach((grade,i)=>form.elements.namedItem('grade').append(elem('option',{value:String(i+1),text:grade})));for(let i=2;i<=20;i++)form.elements.namedItem('count').append(elem('option',{value:String(i),text:fa(i)+' سؤال'}));form.elements.namedItem('grade').value='3';form.elements.namedItem('count').value='5';$('identity').textContent=user.name+' · '+(user.role==='admin'?'مدیر':'آموزگار');$('workbench').hidden=false;$('access').hidden=true;updateControls();}
 catch(error){if(!user)lock(error.message);else notify(error.message,true);}
}
void init();
