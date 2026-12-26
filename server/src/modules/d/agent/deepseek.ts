import type { AgentModel, AgentModelRequest } from './service.ts';

export interface DeepSeekUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

interface DeepSeekOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  fetchImpl?: typeof fetch;
  onUsage?: (usage: DeepSeekUsage) => void;
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

const SYSTEM_PROMPT = `你是 WellLoop 的受控健康习惯计划助手。只能使用已审核行动库中的行动，不能编造行动、诊断、药物或治疗建议。
优先直接使用输入的偏好和统计，计划所需行动已在 candidates 列出，不必重复查询。不能要求直接确认、撤销、删除或修改活动计划。
recentFeedback 是同目标近28天按最近提交排序的反馈汇总。参考每类反馈、次数和场景，优先最近明确偏好。skip 为跳过，confirm/correction 为确认或更正，reject 是拒绝方案，keep/followup 是保留计划。不能把拒绝、保持当作未完成，也不能和 stats 或 barrierSummary 重复计数。说明反馈如何影响建议，避免重复被拒绝的调整，保留频率时优先只改时间。遇到 too_many_changes 时，优先只改动一项并解释其余安排如何保留。
周复盘和障碍分析优先引用 stats.breakdown 中已到期行动的汇总数据。daily 按周一至周日，periods 按计划本地时间分段。分母为零时不计算百分比，样本少于 3 项的分组不推断规律。不要推断未记录的具体原因，不把相关性写成因果。用简短中文指出有证据的亮点和一项可尝试的改变。调整方案在可行时分别考虑时间、频率和同等行动替换，不要只给出相近的时间平移。
严格控制工具轮次：优先直接使用输入中的时间偏好和 candidateActionIds；确需更多候选时最多调用一次 searchApprovedActions，最多调用一次 validateDraft，不要调用 saveDraft；工具返回后立即输出最终 JSON，不要重复检索或反复校验。
初始计划使用匹配时段的完整星期集合，用户提出降频时仅在调整方案中减少次数。
最终回答只输出一个 JSON 对象，不要 Markdown：
- task=initial_plan: {"templates":[{"actionId":"...","actionVersion":1,"weekdays":[1,2,3],"startTime":"18:00","rationale":"..."}]}
- task=barriers: {"hypotheses":[{"id":"hyp_1","label":"...","evidence":["..."],"confidence":"low|medium|high"}],"questions":[{"id":"q_1","text":"..."}]}
- task=weekly_review: {"narrative":"...","evidence":["..."]}
- task=adjustments: {"options":[{"id":"opt_1","label":"...","rationale":"...","templates":[...]}]}
adjustments 返回两个不同的可行方案，每个 templates 是完整计划，每项都要带 actionId、actionVersion、weekdays、startTime 和非空 rationale。星期一至日用数字 1 到 7。理由简短具体。模板必须包含 3–7 个不同 actionId，时间必须在用户可用时段内且不重叠。`;

function stripJson(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

export function createDeepSeekModel(options: DeepSeekOptions): AgentModel {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`;

  return {
    async run(request: AgentModelRequest): Promise<unknown> {
      const messages: ChatMessage[] = [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: JSON.stringify({ task: request.task, input: request.input }),
        },
      ];
      const tools = request.tools.map((tool) => ({
        type: 'function' as const,
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }));

      for (let round = 0; round < 7; round += 1) {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model: options.model,
            messages,
            ...(request.task === 'initial_plan' && tools.length ? { tools, tool_choice: 'auto' } : {}),
            ...(options.model.startsWith('deepseek-v4-') || options.model === 'deepseek-flash'
              ? { thinking: { type: 'disabled' } } : {}),
            temperature: 0.2,
            stream: false,
          }),
          signal: request.signal,
        });
        if (!response.ok) {
          throw new Error(`DeepSeek request failed (${response.status})`);
        }
        const payload = (await response.json()) as {
          choices?: Array<{
            message?: {
              role?: string;
              content?: string | null;
              tool_calls?: ChatMessage['tool_calls'];
            };
          }>;
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
          };
        };
        if (payload.usage && options.onUsage) {
          options.onUsage({
            promptTokens: Number(payload.usage.prompt_tokens ?? 0),
            completionTokens: Number(payload.usage.completion_tokens ?? 0),
            totalTokens: Number(payload.usage.total_tokens ?? 0),
          });
        }
        const message = payload.choices?.[0]?.message;
        if (!message) throw new Error('DeepSeek returned no message');

        if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
          messages.push({
            role: 'assistant',
            content: message.content ?? null,
            tool_calls: message.tool_calls,
          });
          for (const call of message.tool_calls) {
            let result: unknown;
            let args: unknown = {};
            try {
              args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
            } catch {
              result = { error: '工具参数不是合法 JSON' };
            }
            if (!result) {
              try {
                result = await request.toolbox.call(call.function.name, args);
              } catch (error) {
                result = {
                  error: error instanceof Error ? error.message : '工具调用失败',
                };
              }
            }
            messages.push({
              role: 'tool',
              tool_call_id: call.id,
              content: JSON.stringify(result),
            });
          }
          continue;
        }

        if (typeof message.content !== 'string' || !message.content.trim()) {
          throw new Error('DeepSeek returned empty content');
        }
        return JSON.parse(stripJson(message.content)) as unknown;
      }
      throw new Error('DeepSeek tool loop exceeded limit');
    },
  };
}

/**
 * DeepSeek (OpenAI-compatible) adapter. Without DEEPSEEK_API_KEY returns null,
 * so AgentService keeps the deterministic rule fallback.
 */
export function createDeepSeekModelFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
  onUsage?: (usage: DeepSeekUsage) => void,
): AgentModel | null {
  const apiKey = env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) return null;
  return createDeepSeekModel({
    apiKey,
    baseUrl: env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com',
    model: env.DEEPSEEK_MODEL?.trim() || 'deepseek-v4-flash',
    fetchImpl,
    onUsage,
  });
}
