// 与模型服务之间的消息类型（OpenAI chat completions 形状）。纯类型，不含运行时依赖。

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ToolDefinition {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

/** 一次模型调用返回的内容（已做过结构校验） */
export interface ChatResult {
  message: ChatMessage;
  usage: ChatUsage;
  model: string | null;
  finish_reason: string | null;
  duration_ms: number;
}

export type LlmErrorKind =
  | 'not_configured'
  | 'auth'
  | 'not_found'
  | 'rate_limited'
  | 'upstream'
  | 'network'
  | 'timeout'
  | 'protocol'
  | 'budget';

export class LlmError extends Error {
  constructor(
    public readonly kind: LlmErrorKind,
    message: string,
    public readonly retryable: boolean,
    public readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

export interface ChatRequest {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  maxTokens?: number;
}

export interface LlmProvider {
  readonly id: string;
  readonly model: string;
  chat(req: ChatRequest): Promise<ChatResult>;
}
