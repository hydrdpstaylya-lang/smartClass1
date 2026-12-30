import test from 'node:test'
import assert from 'node:assert/strict'
import {buildCloudflarePayload,cloudflareErrorMessage} from '../server-vercel/ai.mjs'
import {CLOUDFLARE_MODEL} from '../server/ai-provider.mjs'

test('AI exam generation uses the faster Cloudflare Flash model and disables hidden reasoning',()=>{
 const messages=[{role:'system',content:'exam'},{role:'user',content:'build questions'}]
 const payload=buildCloudflarePayload(CLOUDFLARE_MODEL,messages,true)
 assert.equal(payload.model,'@cf/zai-org/glm-4.7-flash')
 assert.equal(payload.messages,messages)
 assert.equal(payload.reasoning_effort,'low')
 assert.deepEqual(payload.chat_template_kwargs,{enable_thinking:false})
 assert.deepEqual(payload.options,{rejectIfBusy:true})
 assert.equal(payload.max_completion_tokens,6000)
 assert.equal(payload.stream,false)
})

test('other Cloudflare models fail fast when capacity is unavailable without Qwen-only settings',()=>{
 const payload=buildCloudflarePayload('@cf/google/gemma-4-26b-a4b-it',[],true)
 assert.deepEqual(payload.options,{rejectIfBusy:true})
 assert.equal('reasoning_effort' in payload,false)
 assert.equal('chat_template_kwargs' in payload,false)
})

test('Cloudflare capacity and daily allocation errors are shown clearly',()=>{
 assert.match(cloudflareErrorMessage(429,[{code:3040}]),/شلوغ/)
 assert.match(cloudflareErrorMessage(429,[{code:3036}]),/سهمیهٔ روزانه/)
})

test('Cloudflare model permission, plan and timeout errors are actionable',()=>{
 assert.match(cloudflareErrorMessage(403,[{code:5035}]),/پلن/)
 assert.match(cloudflareErrorMessage(403,[{code:5018}]),/مجوز/)
 assert.match(cloudflareErrorMessage(408,[{code:3007}]),/زمان/)
})
