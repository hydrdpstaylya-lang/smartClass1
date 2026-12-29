import test from 'node:test'
import assert from 'node:assert/strict'
import {parseExam} from '../server/teacher-exams.mjs'

const spec={title:'آزمون علوم',topic:'چرخه آب',subject:'علوم',grade:7,count:2,kind:'mixed',difficulty:'medium',reference:''}
const payload={questions:[
 {type:'choice',prompt:'آب در اثر گرما چه تغییری می‌کند؟',options:['تبخیر می‌شود','منجمد می‌شود','ناپدید می‌شود','سنگ می‌شود'],correctIndex:0,explanation:'گرما باعث تبدیل آب مایع به بخار می‌شود.'},
 {type:'short',prompt:'نام تبدیل بخار آب به قطره‌های آب چیست؟',answer:'میعان',explanation:'با سرد شدن بخار، قطره‌های آب تشکیل می‌شوند.'}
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
