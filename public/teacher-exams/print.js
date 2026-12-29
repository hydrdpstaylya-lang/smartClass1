const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fa=n=>Number(n).toLocaleString('fa-IR');
const letters=['الف','ب','پ','ت'];
const levels={remember:'یادآوری',understand:'درک و فهم',apply:'کاربرد',analyze:'تحلیل',evaluate:'ارزشیابی',create:'تفکر خلاق'};
const typeLabels={choice:'چهارگزینه‌ای',short:'پاسخ تشریحی',boolean:'درست / نادرست',fill:'جای خالی'};
export function printDocument(exam,{answers=false}={}){
 const font=exam.printFont==='tahoma'?'Tahoma,Arial,sans-serif':'Vazirmatn,Tahoma,sans-serif';
 const margin=({compact:10,normal:14,wide:18})[exam.pageMargin]||14;
 const border=({none:'none',thin:'1px solid #64776b',double:'3px double #435d4b',classic:'2px solid #647c65'})[exam.pageBorder]||'1px solid #64776b';
 const borderInset=exam.pageBorder==='double'?'7mm':exam.pageBorder==='classic'?'5mm':'4mm';
 const meta=exam.showMetadataTable===false?'':`<table class="meta-table" aria-label="مشخصات آزمون"><tbody>
 <tr><th>نام و نام خانوادگی</th><td>....................................</td><th>کلاس</th><td>....................</td><th>تاریخ</th><td>................</td></tr>
 <tr><th>مدت آزمون</th><td>................</td><th>نمره</th><td>................</td><th>تعداد سؤال</th><td>${fa(exam.questions.length)}</td></tr>
 </tbody></table>`;
 const blueprint=exam.showBlueprint===false?'':`<table class="blueprint-table"><caption>جدول مهارت‌ها و سطح شناختی آزمون</caption><thead><tr><th>ردیف</th><th>مهارت مورد سنجش</th><th>سطح شناختی</th><th>بارم</th></tr></thead><tbody>${exam.questions.map((q,i)=>`<tr><td>${fa(i+1)}</td><td>${escape(q.skill||exam.topic)}</td><td>${escape(levels[q.cognitiveLevel]||'کاربرد')}</td><td>${fa(q.points??1)}</td></tr>`).join('')}</tbody></table>`;
 const questions=exam.questions.map((q,i)=>{
  const answer=q.type==='choice'?`${letters[q.correctIndex]}) ${q.options[q.correctIndex]}`:q.type==='boolean'?(q.correctValue?'درست':'نادرست'):q.answer;
  const questionContent=q.type==='choice'?`<ol class="options">${q.options.map((o,j)=>`<li><span>${letters[j]})</span> ${escape(o)}</li>`).join('')}</ol>`:q.type==='boolean'?'<ol class="options boolean-options"><li>الف) درست</li><li>ب) نادرست</li></ol>':q.type==='fill'?'<div class="fill-space"></div>':'<div class="answer-space"></div>';
  return `<section class="question"><div class="question-meta"><span>سؤال ${fa(i+1)} · ${typeLabels[q.type]||'سؤال'}</span><span>${escape(q.skill||exam.topic)} · ${escape(levels[q.cognitiveLevel]||'کاربرد')} · ${fa(q.points??1)} نمره</span></div><h2><b>${fa(i+1)}.</b> ${escape(q.prompt)}</h2>${answers?`<p class="answer"><b>پاسخ:</b> ${escape(answer)}</p>${q.explanation?`<p class="explanation">${escape(q.explanation)}</p>`:''}`:questionContent}</section>`;
 }).join('');
 const columns=Number(exam.questionColumns)===2?'two-columns':'one-column';
 return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(exam.title)}${answers?' — پاسخ‌نامه':''}</title><style>
 @font-face{font-family:Vazirmatn;src:url('/fonts/vazirmatn.woff2') format('woff2');font-display:swap}
 *{box-sizing:border-box}html{color-scheme:light}body{margin:0;background:#f0f3f0;color:#1c3025;font-family:${font};font-size:12px;line-height:2;-webkit-print-color-adjust:exact;print-color-adjust:exact}
 @page{size:A4;margin:${margin}mm}
 .sheet{position:relative;width:210mm;min-height:297mm;margin:20px auto;padding:${margin}mm;background:#fff;box-shadow:0 10px 35px #203c2918}
 .sheet:after{content:"";position:absolute;inset:${borderInset};border:${border};pointer-events:none}
 .sheet-header{text-align:center;border-bottom:1.5px solid #405b48;padding:0 0 13px;margin:0 0 14px}
 .sheet-kicker{font-size:9px;color:#778a79;letter-spacing:.2px}
 h1{font-size:20px;line-height:1.7;margin:4px 0 3px;color:#203d2d}
 .sheet-subtitle{font-size:10px;color:#758778;margin:0}
 .meta-table,.blueprint-table{width:100%;border-collapse:collapse;margin:12px 0 16px;table-layout:fixed}
 .meta-table th,.meta-table td,.blueprint-table th,.blueprint-table td{border:1px solid #aebcaf;padding:5px 7px;text-align:right;vertical-align:middle}
 .meta-table th,.blueprint-table th{background:#edf3ed;font-weight:700;color:#365342}
 .meta-table th{font-size:9px;white-space:nowrap}.meta-table td{font-size:9px;color:#43594a}
 .blueprint-table caption{text-align:right;font-size:10px;font-weight:700;color:#405c48;margin-bottom:6px}
 .blueprint-table th,.blueprint-table td{font-size:9px}.blueprint-table th:first-child,.blueprint-table td:first-child{text-align:center;width:12mm}.blueprint-table th:last-child,.blueprint-table td:last-child{text-align:center;width:16mm}
 .question-list{display:grid;gap:0 18px}.question-list.two-columns{grid-template-columns:repeat(2,minmax(0,1fr))}
 .question{break-inside:avoid;page-break-inside:avoid;padding:12px 0;border-bottom:1px dashed #d9e2d9;min-width:0}
 .question-meta{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:8px;color:#829281;margin-bottom:4px}
 h2{font-size:12px;font-weight:600;line-height:2.1;margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
 h2 b{color:#54765d;margin-left:4px}
 .options{list-style:none;padding:7px 17px 0 0;margin:0;display:grid;grid-template-columns:1fr 1fr;gap:4px 12px}
 .options li{font-size:10px;display:flex;gap:6px;white-space:pre-wrap;overflow-wrap:anywhere}.options li span{color:#608167;font-weight:700}
 .answer-space{height:20mm;margin-top:8px;border-bottom:1px dotted #b7c5b8}
 .fill-space{height:9mm;margin-top:5px;border-bottom:1px dotted #b7c5b8}
 .answer{font-size:10px;color:#315b3c;background:#f0f5ed;padding:7px 9px;margin:8px 0 0;white-space:pre-wrap}
 .explanation{font-size:9px;color:#697b6d;margin:5px 0 0;white-space:pre-wrap}
 .sheet-footer{border-top:1px solid #d8e2d8;padding-top:8px;margin-top:18px;text-align:center;color:#788879;font-size:9px}
 @media screen{body{padding:10px}.sheet{max-width:100%;overflow:hidden}}
 @media print{body{background:#fff}.sheet{width:auto;min-height:0;margin:0;padding:0;box-shadow:none}.sheet:after{position:fixed;inset:-${Math.max(0,margin-4)}mm;}}
 @media(max-width:800px){.sheet{width:100%;min-height:0;padding:18px}.question-list.two-columns{grid-template-columns:1fr}.meta-table th,.meta-table td{padding:4px 3px;font-size:8px}}
 </style></head><body><main class="sheet"><header class="sheet-header"><div class="sheet-kicker">${answers?'پاسخ‌نامهٔ آموزگار':'برگهٔ رسمی آزمون · SmartClass'}</div><h1>${escape(exam.title)}</h1><p class="sheet-subtitle">${escape(exam.subject)} · پایهٔ ${fa(exam.grade)} · ${fa(exam.questions.length)} سؤال</p></header>${meta}${blueprint}<div class="question-list ${columns}">${questions}</div><footer class="sheet-footer">${answers?'پاسخ‌های پیشنهادی برای بازبینی آموزگار':'با دقت بخوان و با آرامش پاسخ بده.'} · SmartClass</footer></main></body></html>`;
}
export function exportText(exam){
 const items=exam.questions.map((q,i)=>`${fa(i+1)}. ${q.prompt}\n${q.type==='choice'?q.options.map((o,j)=>`${letters[j]}) ${o}`).join('\n'):q.type==='boolean'?'الف) درست\nب) نادرست':'پاسخ: ………………………'}`).join('\n\n');
 const key=exam.questions.map((q,i)=>`${fa(i+1)}. ${q.type==='choice'?`${letters[q.correctIndex]}) ${q.options[q.correctIndex]}`:q.type==='boolean'?(q.correctValue?'درست':'نادرست'):q.answer}${q.explanation?'\n'+q.explanation:''}`).join('\n\n');
 return `${exam.title}\n${exam.subject} · پایهٔ ${fa(exam.grade)}\nموضوع: ${exam.topic}\n\n${items}\n\n────────────────\nپاسخ‌نامهٔ آموزگار\n────────────────\n${key}`;
}
