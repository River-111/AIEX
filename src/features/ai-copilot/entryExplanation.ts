import type { Position, TradeRecord } from '@/shared/paper-engine/paperStore';

type Account = {
  positions: Pick<Position, 'id' | 'symbol' | 'side' | 'openedAt'>[];
  tradeHistory: TradeRecord[];
};

export function entryExplanation(
  question: string,
  { positions, tradeHistory }: Account,
  selection: { selected: { id: string } | null; entryFillId?: string },
  language: 'zh' | 'en',
) {
  const q = question.toUpperCase();
  const asksScore = /置信度|资讯打分|冲击分|信号评分|CONFIDENCE/.test(q)
    && /怎么|如何|为啥|为什么|依据|原因|怎么算|来源|WHY|HOW/.test(q)
    && /这笔|这单|该笔|持仓|成交|THIS TRADE/.test(q);
  const asksEntry = /为什么|为啥|怎么会|原因|依据|理由|逻辑|WHY|RATIONALE/.test(q)
    && /开仓|开[多空]|做[多空]|[多空]单|建仓|入场|加仓|开了|OPENED|ENTRY|SHORT|LONG/.test(q);
  if ((!asksScore && !asksEntry)
    || /应该|该不该|要不要|能不能|可以|建议|为什么不|为啥不|没有开|不开|不能|平仓原因|如果|假如|所有|全部|对比|比较|SHOULD|WOULD/.test(q)) return;

  const en = language === 'en';
  const short = /[开做]空|空单|SHORT/.test(q);
  const long = /[开做]多|多单|LONG/.test(q);
  if (short && long) return;
  const side = short ? 'SHORT' : long ? 'LONG' : undefined;
  const text = q.replace(/比特币/g, 'BTC').replace(/以太坊/g, 'ETH').replace(/SOLANA/g, 'SOL');
  const pointing = /这笔|着笔|这单|该笔|刚才|成交记录|THIS TRADE/.test(q);
  const current = /持仓|在仓|未平|CURRENT POSITION/.test(q);
  if (!pointing && !current && /昨天|前天|上次|上一笔|历史|已平|YESTERDAY|LAST TRADE/.test(q)) return;
  const symbols = new Set([...positions, ...tradeHistory].map(item => item.symbol));
  const tokens = text.match(/[A-Z0-9]+(?:\/USDT)?/g) ?? [];
  const explicit = [...symbols].filter(symbol => tokens.some(token =>
    token.replace('/', '') === symbol || token === symbol.replace(/USDT$/, '')));
  if (explicit.length > 1) return;
  const missing = en ? 'No matching opening fill. Select the exact entry in trade history.'
    : '没有找到对应的开仓成交。请在成交记录中打开该笔「AI 开仓依据」后再问。';
  const unknownTicker = tokens.some(t => t.endsWith('USDT') || /^(BTC|ETH|SOL)$/.test(t)
    || (/[一-龥]/.test(q) && /^[A-Z]{2,12}$/.test(t) && !/^(AI|ETF|ATR|RSI|EMA|MACD|DEEPSEEK)$/.test(t)));
  if (!explicit.length && unknownTicker) return missing;
  const matches = (symbol: string) => !explicit.length || explicit.includes(symbol);
  const ambiguous = en ? 'Select a position or open the exact entry in trade history first.'
    : '请先点选目标持仓，或在成交记录中打开对应的「AI 开仓依据」，再问这笔。';
  const viewed = tradeHistory.find(f => f.id === selection.entryFillId);
  let fill: TradeRecord | undefined;
  if ((pointing || !explicit.length) && selection.entryFillId && (!viewed || matches(viewed.symbol))) {
    if (!viewed || !viewed.action.startsWith('OPEN_') || (side && viewed.action !== 'OPEN_' + side)) return missing;
    if (current && !positions.some(p => p.id === viewed.positionId && p.symbol === viewed.symbol && viewed.action === 'OPEN_' + p.side)) {
      return en ? 'The viewed fill is not linked to a current position. ' + ambiguous : '刚查看的成交未关联当前持仓。' + ambiguous;
    }
    fill = viewed;
  } else {
    if (/成交记录/.test(q)) return ambiguous;
    const candidates = positions.filter(p => matches(p.symbol) && (!side || p.side === side));
    const selected = candidates.find(p => p.id === selection.selected?.id);
    if (!explicit.length && selection.selected && !selected) return ambiguous;
    if (!selected && candidates.length > 1) return ambiguous;
    const target = selected ?? candidates[0];
    if (!target) return missing;
    const entries = tradeHistory.filter(f => f.positionId === target.id && f.symbol === target.symbol
      && f.action === 'OPEN_' + target.side);
    if (/加仓/.test(q)) return ambiguous;
    // Records are newest first. Never substitute an add-on if the first fill has expired.
    fill = entries.reverse().find(f => f.timestamp === target.openedAt);
  }
  if (!fill) return missing;
  const decision = fill.aiDecision;
  const sizing = decision?.sizing;
  const direction = fill.action === 'OPEN_SHORT' ? (en ? 'Short' : '开空') : (en ? 'Long' : '开多');
  const stamp = new Date(fill.timestamp).toLocaleString(en ? 'en-GB' : 'zh-CN', { hour12: false });
  const trace = decision?.trace;
  const signal = trace?.trigger;
  const evidence = decision?.directionEvidence?.filter(Boolean) ?? [];
  return [
    `**${fill.symbol} · ${direction} · ${en ? 'Entry record' : '成交记录'}**`,
    `${stamp} · ${fill.size} ${fill.symbol.replace(/USDT$/, '')} @ ${fill.price} USDT${fill.leverage ? ' · ' + fill.leverage + '×' : ''}`,
    decision && `${decision.planLabel} · ${en ? 'Confidence' : '信号置信度'} ${decision.confidence}/100`,
    signal && `${signal.kind} · ${signal.source} · ${signal.title}（${signal.impact}/10）`,
    asksScore && signal?.details.join('\n'),
    trace ? `${trace.engine} · ${trace.scoring.join(' ')}` : decision && (en ? 'Score breakdown unavailable.' : '未保存当时的评分明细，无法反推分数。'),
    evidence.length ? evidence.filter(line => line !== signal?.title).map(line => '- ' + line).join('\n') : [
      fill.note || fill.triggerTitle,
      en ? 'Full entry evidence was not saved.' : '这笔成交未保存完整的开仓依据。',
    ].filter(Boolean).join('\n'),
    asksScore ? trace?.direction.join('\n') : trace?.automatic?.checks.join('\n'),
    sizing?.method === 'risk' && `${en ? 'Planned risk' : '计划风险预算'} ${sizing.riskBudgetUsd} USDT · ${en ? 'Stop-based leverage cap' : '止损安全杠杆上限'} ${sizing.stopCap}×`,
    [
      fill.stopLoss && `${en ? 'Initial stop' : '初始止损'} ${fill.stopLoss}`,
      fill.partialTpPrice && `${en ? 'Partial target' : '分批止盈'} ${fill.partialTpPrice}`,
      fill.takeProfit && `${en ? 'Final target' : '最终止盈'} ${fill.takeProfit}`,
    ].filter(Boolean).join(' · '),
    decision?.invalidation && `**${en ? 'Invalidation' : '原始失效条件'}**　${decision.invalidation}`,
  ].filter(Boolean).join('\n\n');
}
