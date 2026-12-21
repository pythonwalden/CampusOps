import type { ChatMessage, ChatRequest, ChatResult, LlmProvider, ToolCall } from '../../shared/llm';
import { LlmError } from '../../shared/llm';

export interface OpenAIOptions {
  baseUrl?: string; apiKey?: string; model?: string; timeoutMs?: number; fetcher?: typeof fetch;
  /** 每次真正发出上游 HTTP 请求前调用（包括自动重试）；抛错则不联网。 */
  beforeRequest?: () => void;
}
export class OpenAICompatibleProvider implements LlmProvider {
  readonly id = 'openai'; readonly model: string;
  private readonly baseUrl: string; private readonly apiKey: string; private readonly timeoutMs: number; private readonly fetcher: typeof fetch; private readonly beforeRequest?: () => void;
  constructor(options: OpenAIOptions = {}) {
    this.baseUrl=options.baseUrl ?? process.env.LLM_BASE_URL ?? ''; this.apiKey=options.apiKey ?? process.env.LLM_API_KEY ?? '';
    this.model=options.model ?? process.env.LLM_MODEL ?? ''; this.timeoutMs=options.timeoutMs ?? 30000; this.fetcher=options.fetcher ?? fetch;
    this.beforeRequest=options.beforeRequest;
  }
  async chat(req: ChatRequest): Promise<ChatResult> {
    if (!this.baseUrl || !this.apiKey || !this.model) throw new LlmError('not_configured','模型服务尚未配置',false);
    const url=`${this.baseUrl.replace(/\/$/,'')}/chat/completions`, start=Date.now();
    let last: unknown;
    for (let attempt=0;attempt<2;attempt++) {
      // 放在 try 之前：额度不足的 LlmError('budget') 不能被误判为网络错误或再重试。
      this.beforeRequest?.();
      const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),this.timeoutMs);
      try {
        const body: Record<string, unknown> = { model: this.model, messages: req.messages };
        // 纯问答（例如“小航”）不传工具；部分网关不接受空的 tools: []。
        if (req.tools.length > 0) { body.tools = req.tools; body.tool_choice = 'auto'; }
        const response=await this.fetcher(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${this.apiKey}`},body:JSON.stringify(body),signal:controller.signal});
        if(response.status===401||response.status===403) throw new LlmError('auth','模型服务认证失败',false,response.status);
        if(response.status===404) throw new LlmError('not_found','模型端点或模型不存在',false,404);
        if(response.status===429) throw new LlmError('rate_limited','模型服务限流，请稍后重试',true,429);
        if(response.status>=500) throw new LlmError('upstream','模型服务暂时不可用',true,response.status);
        if(!response.ok) throw new LlmError('protocol','模型服务请求失败',false,response.status);
        let payload: unknown; try { payload=await response.json(); } catch { throw new LlmError('protocol','模型服务返回了无效 JSON',false); }
        const obj=payload as {choices?:Array<{message?:{role?:string;content?:unknown;tool_calls?:Array<{id?:string;type?:string;function?:{name?:string;arguments?:string}}>};finish_reason?:string}>;usage?:{prompt_tokens?:number;completion_tokens?:number;total_tokens?:number};model?:string};
        const m=obj?.choices?.[0]?.message;
        // OpenAI-compatible gateways may omit `content` entirely on a pure tool-call turn.
        if(!m || m.role!=='assistant' || (m.content!==undefined && m.content!==null && typeof m.content!=='string') || (m.tool_calls!==undefined && !Array.isArray(m.tool_calls))) throw new LlmError('protocol','模型服务响应结构无效',false);
        const calls:ToolCall[]=(m.tool_calls ?? []).map(x=>({id:String(x.id ?? ''),type:'function',function:{name:String(x.function?.name ?? ''),arguments:String(x.function?.arguments ?? '')}}));
        if(calls.some(x=>!x.id||!x.function.name)) throw new LlmError('protocol','模型工具调用结构无效',false);
        const message:ChatMessage={role:'assistant',content:(m.content ?? null) as string|null,...(calls.length?{tool_calls:calls}:{})};
        return {message,usage:{prompt_tokens:obj.usage?.prompt_tokens ?? 0,completion_tokens:obj.usage?.completion_tokens ?? 0,total_tokens:obj.usage?.total_tokens ?? 0},model:obj.model ?? this.model,finish_reason:obj.choices?.[0]?.finish_reason ?? null,duration_ms:Date.now()-start};
      } catch(e) {
        if(e instanceof LlmError) { if(e.retryable && attempt===0) {last=e;continue;} throw e; }
        if(controller.signal.aborted) { last=new LlmError('timeout','模型服务请求超时',true); if(attempt===0) continue; throw last; }
        last=new LlmError('network','无法连接模型服务',true); if(attempt===0) continue; throw last;
      } finally { clearTimeout(timer); }
    }
    throw last instanceof LlmError ? last : new LlmError('network','无法连接模型服务',true);
  }
}
