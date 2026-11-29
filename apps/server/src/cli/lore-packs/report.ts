import type { Issue, ValidateReport } from '../../domain/lore/repository.ts';

export function gateStatus(row: ValidateReport['gates'][number] | undefined): string {
  if (!row) return '未选择';
  if (row.skipped === 'pending_p3') return '跳过（第 6 关待 P3）';
  if (row.skipped === 'upstream_invalid') return '未运行（上游未通过）';
  if (row.skipped === 'prerequisites_failed') return '未运行（前置关卡未通过）';
  return row.ok ? '通过' : '未通过';
}
export function issuePlace(problem: Issue): string {
  return [problem.batch, problem.shard, problem.entry_id, problem.field].filter(Boolean).join(' / ') || '全局';
}
export function formatValidationReport(report: ValidateReport): string {
  const lines = [
    '词条包质检' + (report.ok ? '通过' : '未通过') + '（' + report.mode + ' · ' + (report.milestone ?? '不限里程碑') + '）',
    '批次 ' + report.stats.batches + '，词条 ' + report.stats.entries + '，有效槽位 ' + report.stats.slotsBound,
    ...(report.stats.fts_p95_ms === undefined ? [] : ['公开全文检索 p95 ' + report.stats.fts_p95_ms + ' ms']),
    ...report.gates.map((row) => '第 ' + row.gate + ' 关 ' + gateStatus(row) + (row.skipped ? '' : '（' + row.ms + ' ms）')),
    ...report.issues.map((problem) => '[' + problem.severity + '] ' + problem.code + ' · ' + issuePlace(problem) + ' · ' + problem.message),
  ];
  return lines.join('\n') + '\n';
}
export function validationExitCode(report: ValidateReport): 0 | 1 | 2 {
  if (report.issues.some(({ code }) => code === 'upstream_invalid')) return 2;
  return report.ok ? 0 : 1;
}
