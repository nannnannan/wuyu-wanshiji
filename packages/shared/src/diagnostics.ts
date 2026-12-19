import { z } from 'zod';
import { AgentRoleSchema } from './agents.ts';

// Only catalog keys cross the log boundary. No free-form strings, request paths, error bodies or stacks.
export const DIAGNOSTIC_GUIDE = {
  INVALID_REQUEST: ['请求内容不合要求', '核对必填项和字数，保留草稿后刷新。'],
  INVALID_CURSOR: ['续读位置失效', '重新打开这一卷，核对最后写入的一段。'],
  INVALID_SETTINGS: ['通道设置无效', '检查接口地址、模型名和角色分派。'],
  FORBIDDEN: ['当前操作不可用', '核对存档状态和操作权限。'],
  FORMAL_NO_DIAL: ['正式存档无法拨钟', '在沙盒存档测试时间变化。'],
  NOT_FOUND: ['记录不存在', '重新读取列表，确认记录还在当前分支。'],
  CONFLICT: ['内容已有变化', '保留草稿，刷新后对照最新内容。'],
  SEALED: ['此段已封存', '回到可以编辑的回合。'],
  SAVE_UNINITIALIZED: ['存档没有起点', '检查存档副本和建档记录。'],
  UPSTREAM_AUTH: ['通道验证失败', '核对所选通道的密钥和模型访问权限。'],
  UPSTREAM_QUOTA: ['模型额度不足', '检查余额、额度和备用通道。'],
  UPSTREAM_UNAVAILABLE: ['模型请求未完成', '检查服务状态、接口协议和模型名。'],
  UPSTREAM_RETRYABLE: ['模型暂时不可用', '稍后重试，频繁出现时检查网络和并发上限。'],
  TURN_INTERRUPTED: ['回合中断', '先核对最后一段，再续写或重试。'],
  UNAVAILABLE: ['本机服务繁忙', '稍后刷新，确认本机服务仍在运行。'],
  INTERNAL_ERROR: ['本机服务出错', '保留当前进度，检查服务终端和可用磁盘空间。'],
  NO_MODEL: ['没有可用的模型', '在角色分派中指定模型，或设置默认通道。'],
  WINDOW: ['提示词超出模型窗口', '查看提示词透镜，缩减长模块或换用更大窗口的模型。'],
  MODEL_PARAM: ['模型拒绝了参数', '核对接口协议、采样和结构化输出选项。'],
  MODEL_PARSE: ['模型返回格式不完整', '检查协议和流式响应，结构化角色可尝试其他输出方式。'],
  MODEL_REFUSED: ['模型未给出正文', '检查输入和所选模型是否适合当前任务。'],
  MODEL_TIMEOUT: ['模型等待超时', '检查通道延迟和角色的等待时间。'],
  OPENING_FALLBACK: ['已改用本地开场', '开场已写入，可以继续游玩。检查主笔模型和回复长度。'],
  EMPTY_REPLY: ['主笔没有留下可用正文', '核对模型格式和输出上限，再重试本回合。'],
  TURN_FAILED: ['回合未写完', '检查之前的模型或窗口报错，核对存档后重试。'],
  NETWORK: ['连不上本机服务', '确认本机服务已启动，再重新连接。'],
  TIMEOUT: ['等待本机响应超时', '先核对操作结果，避免重复建档或提交。'],
  NO_RESPONSE: ['本机返回内容无效', '检查前后端版本和本机服务状态。'],
  CLIENT_ERROR: ['页面运行出错', '保留草稿，刷新后再试。'],
  STREAM: ['正文连接中断', '先续读本回合，确认是否已经落笔。'],
} as const;
export type DiagnosticCode = keyof typeof DIAGNOSTIC_GUIDE;
export const DiagnosticSourceSchema = z.enum(['api','model','story','browser']);
export const DiagnosticCodeSchema = z.enum(Object.keys(DIAGNOSTIC_GUIDE) as [DiagnosticCode,...DiagnosticCode[]]);
export const DiagnosticEventSchema = z.strictObject({
  at: z.iso.datetime(), lastAt: z.iso.datetime(), count: z.int().positive(),
  level: z.enum(['error','warning']), source: DiagnosticSourceSchema, code: DiagnosticCodeSchema,
  role: AgentRoleSchema.optional(), status: z.int().min(100).max(599).optional(),
  upstreamStatus:z.int().min(100).max(599).optional(),
  durationMs: z.int().nonnegative().optional(),
  action: z.enum(['开场','续写','对话','换稿','存档','通道测试','设置','图鉴','记忆','预设','提示词','年度推演','连接','页面','读取','写入']).optional(),
});
export type DiagnosticEvent = z.infer<typeof DiagnosticEventSchema>;
export type DiagnosticInput = Omit<DiagnosticEvent,'at'|'lastAt'|'count'>;
export const DiagnosticLogSchema = z.strictObject({
  persistent:z.boolean(), capacity:z.int().positive(), entries:z.array(DiagnosticEventSchema).max(250),
});
export type DiagnosticLog = z.infer<typeof DiagnosticLogSchema>;
export function addDiagnostic(entries:DiagnosticEvent[], input:DiagnosticInput, now:number, limit=250) {
  const at = new Date(now).toISOString();
  const parsed = DiagnosticEventSchema.safeParse({...input,at,lastAt:at,count:1});
  if(!parsed.success) return;
  const e = parsed.data, last = entries[0];
  const gap = last ? now - Date.parse(last.lastAt) : Infinity;
  if(last && gap >= 0 && gap < 30_000 && last.code===e.code && last.source===e.source && last.action===e.action
    && last.role===e.role && last.level===e.level && last.status===e.status && last.upstreamStatus===e.upstreamStatus){
    entries[0] = {...e,at:last.at,count:last.count+1};
  } else {
    entries.unshift(e);
    if(entries.length>limit) entries.length=limit;
  }
}
