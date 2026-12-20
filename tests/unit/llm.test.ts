import { describe, expect, it } from 'vitest';
import { OpenAICompatibleProvider } from '../../server/llm/openai';
import { LlmError } from '../../shared/llm';

describe('OpenAI compatible provider', () => {
  it('sends chat completions request and validates response shape', async () => {
    let authorization='';
    const provider=new OpenAICompatibleProvider({baseUrl:'http://llm.test/v1/',apiKey:'secret-value',model:'demo',fetcher:async (_url,init)=>{authorization=new Headers(init?.headers).get('Authorization') ?? '';return Response.json({model:'demo',choices:[{message:{role:'assistant',content:'ok'},finish_reason:'stop'}],usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3}});}});
    const result=await provider.chat({messages:[{role:'user',content:'hello'}],tools:[]});
    expect(authorization).toBe('Bearer secret-value'); expect(result.message.content).toBe('ok'); expect(result.usage.total_tokens).toBe(3);
  });
  it.each([[401,'auth'],[429,'rate_limited'],[503,'upstream']] as const)('classifies status %i',async(status,kind)=>{
    const p=new OpenAICompatibleProvider({baseUrl:'http://x',apiKey:'secret',model:'m',fetcher:async()=>new Response('secret-value',{status})});
    await expect(p.chat({messages:[],tools:[]})).rejects.toMatchObject({kind});
  });
  it('never reflects credentials or upstream response bodies in errors',async()=>{
    const p=new OpenAICompatibleProvider({baseUrl:'http://x',apiKey:'TOP-SECRET',model:'m',fetcher:async()=>new Response('TOP-SECRET',{status:401})});
    try { await p.chat({messages:[],tools:[]}); throw new Error('expected failure'); } catch(e) { expect(e).toBeInstanceOf(LlmError); expect((e as Error).message).not.toContain('TOP-SECRET'); }
  });
  it('times out and retries a network error only once',async()=>{
    let calls=0; const p=new OpenAICompatibleProvider({baseUrl:'http://x',apiKey:'s',model:'m',fetcher:async()=>{calls++;throw new Error('private');}});
    await expect(p.chat({messages:[],tools:[]})).rejects.toMatchObject({kind:'network'}); expect(calls).toBe(2);
  });
  it('aborts a slow request and reports timeout without exposing fetch details',async()=>{
    let calls=0;const p=new OpenAICompatibleProvider({baseUrl:'http://x',apiKey:'s',model:'m',timeoutMs:2,fetcher:async(_url,init)=>{calls++;return await new Promise<Response>((_resolve,reject)=>init?.signal?.addEventListener('abort',()=>reject(new Error('request secret'))));}});
    await expect(p.chat({messages:[],tools:[]})).rejects.toMatchObject({kind:'timeout'});expect(calls).toBe(2);
  });
  it('rejects malformed success responses',async()=>{
    const p=new OpenAICompatibleProvider({baseUrl:'http://x',apiKey:'s',model:'m',fetcher:async()=>Response.json({choices:[]})});
    await expect(p.chat({messages:[],tools:[]})).rejects.toMatchObject({kind:'protocol'});
  });
  it('accepts a tool-call turn when the gateway omits content',async()=>{
    const p=new OpenAICompatibleProvider({baseUrl:'http://x',apiKey:'s',model:'m',fetcher:async()=>Response.json({choices:[{message:{role:'assistant',tool_calls:[{id:'call_1',type:'function',function:{name:'list_rooms',arguments:'{}'}}]},finish_reason:'tool_calls'}]})});
    const result=await p.chat({messages:[],tools:[]});
    expect(result.message.content).toBeNull();
    expect(result.message.tool_calls?.[0]?.function.name).toBe('list_rooms');
  });
});
