import type { DeepSeekDecision } from '@/shared/llm/deepseekStore';
import type { NewsItem } from '@/shared/news-feed/newsStore';
import type { EntryTrace } from '@/shared/paper-engine/paperStore';

export function triggerEvidence(item: NewsItem): EntryTrace['trigger'] {
  const kind = item.id.startsWith('tech-') ? '技术指标' : item.id.startsWith('sig-') ? '行情异动'
    : item.id.startsWith('cal-focus-') ? '经济日历' : '快讯';
  const method = item.aiScored ? 'DeepSeek 语义评分' : kind === '快讯' ? '本地规则求和（限制在 18–99）' : '按触发类型赋分';
  const sentiment = { BULLISH: '偏多', BEARISH: '偏空', NEUTRAL: '中性' }[item.sentiment];
  return {
    kind, title: item.titleZh || item.title, source: item.source, publishedAt: item.publishedAt,
    impact: item.impactScore,
    details: [
      `${method} · ${item.importance} ÷ 10 = ${item.impactScore} 分 · ${sentiment}`,
      item.impactBreakdown,
      ...(item.scoringDetails ?? []),
      ...(item.titleZh && item.titleZh !== item.title ? ['原文 · ' + item.title] : []),
    ].filter(Boolean),
  };
}

export function modelScore(model: DeepSeekDecision) {
  const raw = model.rawConfidence;
  if (raw === null) return '模型未返回有效置信度，系统使用默认值 72 分。';
  return `DeepSeek 自评 ${raw ?? model.confidence} 分，取整并限制在 50–96 分，得到 ${model.confidence} 分。模型未提供可复算的分项权重。`;
}
