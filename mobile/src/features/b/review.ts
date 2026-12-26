import type { AdjustmentOptionView, EventView, ReviewView, WeekStats } from '@wellloop/contracts/types';
import { hasChoices, sampleTier } from './rules.ts';

export function normalizeReview(view: ReviewView, stats: WeekStats): ReviewView {
  if (view?.stats?.weekStart !== stats.weekStart || view.stats.evidenceRevision !== stats.evidenceRevision ||
      view.stats.validRecordCount !== stats.validRecordCount || !Array.isArray(view.narrative) ||
      !Array.isArray(view.questions) || (view.confirmedSummary !== null && typeof view.confirmedSummary !== 'string')) {
    throw new Error('复盘依据已变化，请重新加载。');
  }
  const analysisId = typeof view.analysisId === 'string' && view.analysisId.trim() ? view.analysisId : null;
  const narrative = view.narrative.filter(n => n && typeof n.id === 'string' &&
    typeof n.text === 'string' && n.text.trim() && ['agent', 'rule_template'].includes(n.source) &&
    (n.kind === 'observation' || n.kind === 'suggestion' ||
      (n.kind === 'barrier_hypothesis' && analysisId && (n.source === 'agent' || n.source === 'rule_template'))));
  if (!narrative.length) throw new Error('智能解读不可用');
  const questions = narrative.some(n => n.kind === 'barrier_hypothesis')
    ? view.questions.filter(q => typeof q === 'string').slice(0, 2) : [];
  return { stats, narrative, questions, confirmedSummary: view.confirmedSummary, analysisId };
}

export async function buildReview(stats: WeekStats, weekly: () => Promise<ReviewView>): Promise<ReviewView> {
  const view: ReviewView = { stats, narrative: [], questions: [], confirmedSummary: null, analysisId: null };
  if (sampleTier(stats.validRecordCount) !== 'analysis') return view;
  try {
    return normalizeReview(await weekly(), stats);
  } catch {
    view.narrative.push({ id: 'raw', source: 'raw_stats', kind: 'raw_stats', text: '当前仅提供本周统计。' });
    return view;
  }
}

function validOption(o: AdjustmentOptionView) {
  return o?.valid === true && typeof o.id === 'string' && !!o.id.trim() &&
    typeof o.title === 'string' && typeof o.rationale === 'string' && !!o.rationale.trim() &&
    typeof o.requiresExplicitConfirm === 'boolean' &&
    Array.isArray(o.risks) && o.risks.every(r => typeof r === 'string') &&
    Array.isArray(o.changes) && o.changes.length > 0 &&
    o.changes.every(c => c && [c.field, c.before, c.after].every(v => typeof v === 'string' && v.trim())) &&
    o.changes.some(c => c.before !== c.after);
}

export function comparable(options: AdjustmentOptionView[]) {
  if (!Array.isArray(options)) return [];
  const valid = options.filter(validOption);
  const diffs = valid.map(o => JSON.stringify(o.changes.map(c => [c.field, c.before, c.after]).sort()));
  return hasChoices(valid) && new Set(diffs).size === valid.length ? valid : [];
}

export function checkedEvents(items: EventView[]) {
  if (!Array.isArray(items) || items.some(item =>
    typeof item?.id !== 'string' || !item.id.trim() ||
    !['pending', 'deferred', 'resolved'].includes(item.status) ||
    typeof item.title !== 'string' || typeof item.detail !== 'string' ||
    typeof item.createdAt !== 'string') || new Set(items.map(item => item.id)).size !== items.length) {
    throw new Error('待办数据异常，请重新加载。');
  }
  return items;
}

export function eventReceipt(item: EventView, id: string, status: 'deferred' | 'resolved') {
  checkedEvents([item]);
  if (item.id !== id || item.status !== status) throw new Error('待办状态未确认，请重新加载。');
  return item;
}
