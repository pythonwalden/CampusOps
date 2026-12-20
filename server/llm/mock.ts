import type { ChatRequest, ChatResult, LlmProvider } from '../../shared/llm';

export type MockStep = ChatResult | ((request: ChatRequest) => ChatResult | Promise<ChatResult>) | Error;
export class ScriptedMockProvider implements LlmProvider {
  readonly id='mock'; readonly model='scripted-mock'; private index=0; readonly seen:ChatRequest[]=[];
  constructor(private readonly script:MockStep[]) {}
  async chat(request:ChatRequest):Promise<ChatResult> {
    this.seen.push(structuredClone(request)); const step=this.script[this.index++];
    if(!step) throw new Error('script exhausted'); if(step instanceof Error) throw step;
    return typeof step==='function' ? await step(request) : structuredClone(step);
  }
}
export function assistant(content:string|null,tool_calls:ChatResult['message']['tool_calls']=[],usage={prompt_tokens:12,completion_tokens:8,total_tokens:20}):ChatResult {
  return {message:{role:'assistant',content,...(tool_calls.length?{tool_calls}:{})},usage,model:'scripted-mock',finish_reason:tool_calls.length?'tool_calls':'stop',duration_ms:1};
}
export class RuleMockProvider implements LlmProvider {
  readonly id='mock'; readonly model='rule-mock';
  async chat(request:ChatRequest):Promise<ChatResult> {
    const last=request.messages.at(-1); const text=[...request.messages].reverse().find(m=>m.role==='user')?.content ?? '';
    if(last?.role==='tool') return assistant('我已经检查了工具结果，以上是当前可行方案。');
    if(/跑腿/.test(text) && !/17[:：]?30|截止|前送到/.test(text)) return assistant(null,[{id:`call-${Date.now()}`,type:'function',function:{name:'ask_user',arguments:JSON.stringify({question:'请问希望最晚几点送到？',missing:['deadline']})}}]);
    if(/预约|研讨间/.test(text) && /跑腿/.test(text)) return assistant(null,[{id:`call-${Date.now()}`,type:'function',function:{name:'list_rooms',arguments:JSON.stringify({date:'2026-12-21',start:'16:00',end:'18:00',min_capacity:4,amenities:['outlets']})}}]);
    if(/预约|研讨间/.test(text)) return assistant(null,[{id:`call-${Date.now()}`,type:'function',function:{name:'list_my_reservations',arguments:'{}'}}]);
    return assistant('我可以协助校园场地预约和跑腿发布。请提供具体需求。');
  }
}
