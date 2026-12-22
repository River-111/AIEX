import { formatPrice } from '@/shared/lib/cn';
import type { AiEntryDecision, TradeRecord } from '@/shared/paper-engine/paperStore';

// Headlines and model replies are quoted data, even when pasted into another Markdown editor.
function quoted(text: string) {
  const plain = text.replace(/\s+/g, ' ').trim().replace(/[\\*`_\[\]<>|~&]/g, char =>
    String.fromCharCode(char.charCodeAt(0) + 0xfee0));
  return '「' + (plain.length > 96 ? plain.slice(0, 95) + '…' : plain) + '」';
}

// Existing snapshots store the three signed contributions in one line, not separate fields.
// Only translate a recognized line. Never reconstruct it from current market data.
function directionText(decision: AiEntryDecision) {
  const { trace, directionEvidence } = decision;
  const evidence = directionEvidence.filter(line => line && line !== trace?.trigger?.title);
  if (decision.sizing.method === 'hedge') return '这笔单和原持仓方向相反，目的是抵消一部分价格波动。';
  const rule = evidence.find(line => /^(方向分|规则方向评分) /.test(line));
  const parts = rule?.match(/动量 (-?\d+(?:\.\d+)?)、盘口(?:贡献)? (-?\d+(?:\.\d+)?)、(?:信号|情报贡献) (-?\d+(?:\.\d+)?)/);
  if (parts) {
    const [trend, book, news] = parts.slice(1).map(Number);
    const facts = [
      trend > 0 ? '最近 5 分钟的均价高于 20 分钟均价' : trend < 0 ? '最近 5 分钟的均价低于 20 分钟均价' : '',
      book > 0 ? '前十档买单量更大' : book < 0 ? '前十档卖单量更大' : '',
      news > 0 ? '触发信号偏多' : news < 0 ? '触发信号偏空' : '',
    ].filter(Boolean);
    if (facts.length) {
      const factors = [trend, book, news];
      const mixed = Math.min(...factors) < 0 && Math.max(...factors) > 0;
      const strongest = factors.map(Math.abs);
      const top = Math.max(...strongest);
      const main = ['短期价格走势', '买卖挂单量的差距', '触发信号'][strongest.indexOf(top)];
      return facts.join('，') + '。' + (mixed && strongest.indexOf(top) === strongest.lastIndexOf(top)
        ? `几个信号有分歧，其中${main}对方向的影响最大。` : '');
    }
  }
  const reason = evidence[0];
  return reason ? `当时记录的判断是${quoted(reason)}。` : '';
}

function scoreText(decision: AiEntryDecision) {
  const { trace, confidence } = decision;
  if (!trace) return `这笔记录只保留了 **${confidence} 分** 的结果，无法核对当时的打分过程和门槛。`;
  const { scoring, automatic } = trace;
  const model = scoring[0]?.match(/^DeepSeek 自评 ([\d.-]+) 分.*，得到 (\d+) 分/);
  const base = scoring[0]?.match(/^基础分 (\d+)/);
  const initial = scoring[2]?.match(/得到 (\d+) 分/)?.[1];
  const reason = scoring.find(line => line.startsWith('模型评分说明 · '))?.slice('模型评分说明 · '.length);
  const bonus = scoring.find(line => line.startsWith('最终 '))?.match(/^最终 (\d+) \+ 6/);
  let origin = '';
  if (model) origin = `DeepSeek 自评 ${model[1]} 分${reason ? '，理由是' + quoted(reason) : ''}。`
    + (model[1] === model[2] ? '' : `系统按评分范围取整后采用 ${model[2]} 分。`);
  else if (scoring[0]?.startsWith('模型未返回有效置信度')) origin = '模型没有给出有效分数，系统采用了默认的 72 分。';
  else if (base && initial) origin = `本地规则从 ${base[1]} 分起算，结合多空信号的强弱得到 ${initial} 分。`;
  if (bonus) origin += `大户持仓整体同向，按规则可加 6 分${Number(bonus[1]) + 6 > confidence ? '，但总分最高为 96 分' : ''}。`;
  if (!automatic) return origin + `这笔方案得了 **${confidence} 分**，由用户一键确认，不受自动交易门槛限制。`;
  const gap = confidence - automatic.minimum;
  const comparison = gap === 0 ? '正好达到' : gap > 0 ? '高于' : '低于';
  return origin + `最终得分为 **${confidence} 分**，${comparison}当时的开仓门槛 **${automatic.minimum} 分**。`;
}

export function priceLossAtStop(record: TradeRecord) {
  if (record.stopLoss == null) return;
  const distance = (record.price - record.stopLoss) * (record.action === 'OPEN_LONG' ? 1 : -1);
  if (distance > 0) return (distance * record.size).toFixed(2);
}

export function entrySummary(record: TradeRecord) {
  const decision = record.aiDecision;
  const signal = decision?.trace?.trigger;
  const auto = decision?.trace?.automatic;
  const long = record.action === 'OPEN_LONG';
  const price = (value: number) => formatPrice(value, record.symbol);
  const order = auto ? (auto.orderType === 'LIMIT' ? '系统挂出限价单，等到价格合适时' : '系统用市价单') : '这笔订单';
  const hedge = decision?.sizing.method === 'hedge';
  const loss = priceLossAtStop(record);
  const trigger = signal
    ? `${signal.kind}${quoted(signal.title)}${auto?.signalMinimum != null
      ? `的冲击分为 ${signal.impact}/10，达到 ${auto.signalMinimum} 分的筛选门槛` : '触发了这次分析'}。`
    : '';
  const reason = decision ? directionText(decision) : '';
  const note = record.note || record.triggerTitle;
  return [
    `## ${record.symbol} · 模拟${long ? '做多' : '做空'}`,
    `${order}以 **${price(record.price)} USDT** 成交，数量为 **${record.size} ${record.symbol.replace(/USDT$/, '')}**。`,
    `**为什么${hedge ? '对冲' : long ? '做多' : '做空'}？** ${trigger}${reason || (note ? '当时的备注是' + quoted(note) + '。' : '这笔成交没有保存具体理由。')}`,
    decision && `**分数怎么看？** ${scoreText(decision)}置信度衡量信号强度，不能当作胜率。`,
    loss != null && record.stopLoss != null && `**如果判断错了呢？** 若价格${long ? '跌到' : '涨到'} **${price(record.stopLoss)} USDT** 并按这个止损价全部平仓，预计亏损 **${loss} USDT**，未计手续费和滑点。`,
    record.takeProfit != null && `**什么时候止盈？** ${record.partialTpPrice != null ? '计划先在 ' + price(record.partialTpPrice) + ' USDT 平掉一半，' : ''}最终目标价为 **${price(record.takeProfit)} USDT**。`,
  ].filter(Boolean).join('\n\n');
}
