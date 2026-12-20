import type { ChatRequest, ChatResult, LlmProvider } from '../../shared/llm';
import { addDays, todayStr } from '../clock';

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
  constructor(private readonly now:()=>Date=()=>new Date()){}
  async chat(request:ChatRequest):Promise<ChatResult> {
    const last=request.messages.at(-1); const text=[...request.messages].reverse().find(m=>m.role==='user')?.content ?? '';
    const original=request.messages.filter(m=>m.role==='user').map(m=>m.content??'').join(' '), date=addDays(todayStr(this.now()),1);
    if(last?.role==='tool') {
      let data: {rooms?:Array<{id:string}>;staged?:boolean}={};try{data=JSON.parse(last.content??'{}') as typeof data;}catch{}
      if(data.staged) return assistant('方案已整理好，请确认后执行。');
      const calls:NonNullable<ChatResult['message']['tool_calls']>=[];
      if(data.rooms?.length && /预约|研讨间/.test(original)) calls.push({id:`call-${Date.now()}-r`,type:'function',function:{name:'reserve_room',arguments:JSON.stringify({room_id:data.rooms[0]!.id,date,start:'16:00',end:'18:00',party_size:4,purpose:'小组讨论'})}});
      if(data.rooms?.length && /跑腿/.test(original)) calls.push({id:`call-${Date.now()}-e`,type:'function',function:{name:'create_errand',arguments:JSON.stringify({pickup:'图书馆',dropoff:'A03 公寓',item:'一份材料',reward_yuan:6,deadline:`${date}T17:30`})}});
      if(calls.length) return assistant(null,calls);
      if(!data.rooms?.length && /就.{0,8}(四点|4 点|4点|16:00)|改.{0,8}(四点|4 点|4点|16:00)/.test(original)) return assistant(null,[{id:`call-${Date.now()}`,type:'function',function:{name:'list_rooms',arguments:JSON.stringify({date,start:'16:00',end:'18:00',min_capacity:4,amenities:['outlets']})}}]);
      return assistant(`查询结果：${JSON.stringify(data)}。当前没有可以登记的完整方案。`);
    }
    if(last?.role==='user' && /重新安排/.test(text) && /研讨间/.test(original)) return assistant(null,[{id:`call-${Date.now()}`,type:'function',function:{name:'list_rooms',arguments:JSON.stringify({date,start:'16:00',end:'18:00',min_capacity:4,amenities:['outlets']})}}]);
    if(/跑腿/.test(text) && !/17[:：]?30|截止|前送到/.test(text)) return assistant(null,[{id:`call-${Date.now()}`,type:'function',function:{name:'ask_user',arguments:JSON.stringify({question:'请问希望最晚几点送到？',missing:['deadline']})}}]);
    if(last?.role==='user' && request.messages.filter(m=>m.role==='user').length>1 && /跑腿/.test(original) && /17[:：]?30|16[:：]?00|18[:：]?00|截止|前送到/.test(text)) return assistant(null,[{id:`call-${Date.now()}`,type:'function',function:{name:'create_errand',arguments:JSON.stringify({pickup:'图书馆',dropoff:'A03',item:'一份材料',reward_yuan:6,deadline:`${date}T17:30`})}}]);
    if(/预约|研讨间/.test(text) && /跑腿/.test(text)) return assistant(null,[{id:`call-${Date.now()}`,type:'function',function:{name:'list_rooms',arguments:JSON.stringify({date,start:'15:00',end:'17:00',min_capacity:4,amenities:['outlets']})}}]);
    if(/研讨间|场地/.test(text)) return assistant(null,[{id:`call-${Date.now()}`,type:'function',function:{name:'list_rooms',arguments:JSON.stringify({date,start:/16[:：]?00|四点/.test(text)?'16:00':'15:00',end:/16[:：]?00|四点/.test(text)?'18:00':'17:00',min_capacity:4,amenities:/插座/.test(text)?['outlets']:[]})}}]);
    if(/预约/.test(text)) return assistant(null,[{id:`call-${Date.now()}`,type:'function',function:{name:'list_my_reservations',arguments:'{}'}}]);
    return assistant('我可以协助校园场地预约和跑腿发布。请提供具体需求。');
  }
}
