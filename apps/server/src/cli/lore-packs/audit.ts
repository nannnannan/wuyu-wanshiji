import { appendFileSync, lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError } from '../index.ts';
import type { BatchAudit, Gate, ValidateReport } from '../../domain/lore/repository.ts';
import { gateStatus, issuePlace } from './report.ts';

const cell = (text: string) => text.replace(/[\r\n\t]+/gu, ' ').replace(/[<>&|\\]/gu, (mark) =>
  ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '|': '&#124;', '\\': '&#92;' })[mark]!);
const sources = { global: '全局', batch: '批次', canon_mapping: '正典映射' } as const;
const gates = [1, 2, 3, 4, 5, 6] as const satisfies readonly Gate[];

/** The only timestamp is in the run heading. Input details have already been redacted by the validator. */
export function formatAudit(report: ValidateReport, batch: BatchAudit, at: string): string {
  const lines = ['', '## ' + at + ' · ' + report.mode + ' · ' + (report.milestone ?? '不限里程碑'), '',
    '### 六关结果', '', '| 关 | 状态 |', '| --- | --- |'];
  const selected = new Map(report.gates.map((row) => [row.gate, row]));
  for (const gate of gates) lines.push('| ' + gate + ' | ' + gateStatus(selected.get(gate)) + ' |');
  lines.push('', '### 问题清单', '', '| 级别 | 代码 | 定位 | 说明 |', '| --- | --- | --- | --- |');
  const issues = report.issues.filter((row) => row.batch === null || row.batch === batch.batch || row.code === 'upstream_invalid');
  for (const row of issues) lines.push('| ' + row.severity + ' | ' + row.code + ' | ' + cell(issuePlace(row))
    + ' | ' + cell(row.message) + ' |');
  if (!issues.length) lines.push('| — | — | — | 无 |');
  lines.push('', '### 本次引用的 lint_allow', '', '| 来源 | 规则 | 词 | 条目 | 理由 |', '| --- | --- | --- | --- | --- |');
  for (const { source, rule, term, entry_id, reason } of batch.allowances) {
    lines.push('| ' + [sources[source], rule, term, entry_id ?? '—', reason].map(cell).join(' | ') + ' |');
  }
  if (!batch.allowances.length) lines.push('| — | — | — | — | 无 |');
  lines.push('', '### 里程碑累计条数与配额', '', '| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |',
    '| --- | --- | ---: | ---: |');
  for (const stage of batch.quotas) lines.push('| ' + stage.milestone + ' | ' + (stage.completed ? '已声明完成' : '未声明完成')
    + ' | ' + stage.entries + ' / ' + stage.targetEntries + ' | ' + stage.shards + ' / ' + stage.targetShards + ' |');
  lines.push('', '| 里程碑 | 配额 | 桶组 | 实际 | 目标 |', '| --- | --- | --- | ---: | ---: |');
  for (const stage of batch.quotas) for (const { kind, bucket, actual, target } of stage.distributions) {
    lines.push('| ' + stage.milestone + ' | ' + kind + ' | ' + cell(bucket) + ' | ' + actual
      + ' | ' + (target === null ? '—' : Number(target.toFixed(2))) + ' |');
  }
  return lines.join('\n') + '\n';
}

function existing(path: string) {
  try { return lstatSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
export function appendAudits(report: ValidateReport, sections: readonly BatchAudit[], at = new Date().toISOString()) {
  const outputs = sections.map((section) => ({
    dir: join(section.directory, 'review'),
    file: join(section.directory, 'review', section.batch + '_audit.md'),
    text: formatAudit(report, section, at),
  }));
  for (const { dir, file } of outputs) {
    const directory = existing(dir);
    const previous = existing(file);
    if (directory && !directory.isDirectory() || previous && !previous.isFile()) {
      throw new UsageError('审计目标必须为本批 review 目录和普通 Markdown 文件');
    }
  }
  for (const { dir, file, text } of outputs) {
    mkdirSync(dir, { recursive: true });
    appendFileSync(file, text, 'utf8');
  }
}
