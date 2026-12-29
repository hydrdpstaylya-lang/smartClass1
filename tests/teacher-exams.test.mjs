import test from 'node:test'
import assert from 'node:assert/strict'
import {parseExam,validateSpec} from '../server/teacher-exams.mjs'

const spec={title:'آزمون علوم',topic:'چرخه آب',subject:'علوم',grade:7,count:2,kind:'mixed',difficulty:'medium',reference:''}
const payload={questions:[
 {type:'choice',prompt:'آب در اثر گرما چه تغییری می‌کند؟',options:['تبخیر می‌شود','منجمد می‌شود','ناپدید می‌شود','سنگ می‌شود'],correctIndex:0,explanation:'گرما باعث تبدیل آب مایع به بخار می‌شود.',skill:'تغییر حالت ماده',cognitiveLevel:'analyze'},
 {type:'short',prompt:'نام تبدیل بخار آب به قطره‌های آب چیست؟',answer:'میعان',explanation:'با سرد شدن بخار، قطره‌های آب تشکیل می‌شوند.',skill:'چرخه آب',cognitiveLevel:'understand'}
]}

test('parses plain JSON exam responses',()=> {
 const exam=parseExam(JSON.stringify(payload),spec)
 assert.equal(exam.questions.length,2)
 assert.equal(exam.questions[0].correctIndex,0)
})

test('parses fenced JSON exam responses',()=> {
 const exam=parseExam('```json\n'+JSON.stringify(payload)+'\n```',spec)
 assert.equal(exam.questions[1].answer,'میعان')
})

test('parses JSON surrounded by model preamble text',()=> {
 const exam=parseExam('آزمون آماده است:\n'+JSON.stringify(payload)+'\nموفق باشی.',spec)
 assert.equal(exam.questions[0].options.length,4)
})

test('rejects a response with the wrong question count',()=> {
 assert.throws(()=>parseExam(JSON.stringify({questions:[payload.questions[0]]}),spec))
})

test('retains cognitive skills in normalized questions',()=> {
 const exam=parseExam(JSON.stringify(payload),spec)
 assert.equal(exam.questions[0].skill,'تغییر حالت ماده')
 assert.equal(exam.questions[0].cognitiveLevel,'analyze')
 assert.equal(exam.questions[1].cognitiveLevel,'understand')
})

test('accepts advanced 20-question and A4 settings',()=> {
 const advanced=validateSpec({...spec,count:20,difficulty:'olympiad',thinkingStyle:'multi-step',printFont:'vazirmatn',pageMargin:'wide',pageBorder:'double',questionColumns:2,showMetadataTable:true,showBlueprint:true})
 assert.equal(advanced.count,20)
 assert.equal(advanced.difficulty,'olympiad')
 assert.equal(advanced.thinkingStyle,'multi-step')
 assert.equal(advanced.pageBorder,'double')
 assert.equal(advanced.questionColumns,2)
})

test('rejects invalid design settings and question counts',()=> {
 assert.throws(()=>validateSpec({...spec,count:21}))
 assert.throws(()=>validateSpec({...spec,pageBorder:'neon'}))
 assert.throws(()=>validateSpec({...spec,thinkingStyle:'random'}))
})

test('parses true-false and fill-in questions',()=> {
 const booleanSpec={...spec,kind:'boolean'}
 const booleanExam=parseExam(JSON.stringify({questions:[
  {type:'boolean',prompt:'آب در دمای معمولی می‌تواند مایع باشد؟',correctValue:true,explanation:'آب در دمای معمولی مایع است.'},
  {type:'boolean',prompt:'یخ شکل گازی آب است؟',correctValue:false,explanation:'یخ حالت جامد آب است.'}
 ]}),booleanSpec)
 assert.equal(booleanExam.questions[0].correctValue,true)
 const fillExam=parseExam(JSON.stringify({questions:[
  {type:'fill',prompt:'تبدیل بخار به قطره‌های آب چه نام دارد؟',answer:'میعان'},
  {type:'fill',prompt:'تبدیل آب مایع به بخار چه نام دارد؟',answer:'تبخیر'}
 ]}),{...spec,kind:'fill'})
 assert.equal(fillExam.questions[1].type,'fill')
})
