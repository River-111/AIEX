import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { SymbolCode } from '@/shared/binance/types';
import type { NewsItem } from '@/shared/news-feed/newsStore';
import type { Position } from '@/shared/paper-engine/paperStore';
import type { SymbolConsensus } from '@/shared/smart-money/smartMoneyStore';

export type DeepSeekModel = 'deepseek-chat' | 'deepseek-reasoner';
export type DeepSeekAction = 'LONG' | 'SHORT' | 'HOLD' | 'CLOSE_POSITION';

export interface DeepSeekDecision {
  action: DeepSeekAction;
  confidence: number; // 0 - 100
  rawConfidence?: number | null;
  confidenceReason?: string;
  marketEvidence?: string[];
  /** AI 结合信号确定性与当前波动率建议的基准杠杆（2~20，最终仍受风控硬上限约束） */
  suggestedLeverage?: number;
  headline: string;
  reasons: string[];
  invalidation: string;
  model: DeepSeekModel;
  latencyMs: number;
  createdAt: number;
}

export interface DeepSeekContextInput {
  symbol: SymbolCode;
  lastPrice: number;
  priceChange24hPct?: number;
  fundingRate?: number;
  rawAtrPct: number;
  atrSwingPct: number;
  bidImbalancePct: number;
  avg5: number;
  avg20: number;
  activeNews: NewsItem | null;
  smartMoney: SymbolConsensus | null;
  symbolPositions: Position[];
}

interface DeepSeekState {
  apiKey: string;
  model: DeepSeekModel;
  enabled: boolean;
  status: 'idle' | 'calling' | 'ok' | 'error';
  lastError: string | null;
  lastLatencyMs: number | null;
  totalCalls: number;

  setApiKey: (key: string) => void;
  setModel: (model: DeepSeekModel) => void;
  setEnabled: (enabled: boolean) => void;
  clearKey: () => void;
}

export const useDeepSeekStore = create<DeepSeekState>()(
  persist(
    (set) => ({
      apiKey: '',
      model: 'deepseek-chat',
      enabled: true,
      status: 'idle',
      lastError: null,
      lastLatencyMs: null,
      totalCalls: 0,

      setApiKey: (apiKey) =>
        set({
          apiKey: apiKey.trim(),
          enabled: apiKey.trim().length > 0,
          lastError: null,
        }),
      setModel: (model) => set({ model }),
      setEnabled: (enabled) => set({ enabled }),
      clearKey: () => set({ apiKey: '', enabled: false, status: 'idle', lastError: null }),
    }),
    {
      name: 'ai-futures-deepseek-v1',
      partialize: (s) => ({
        apiKey: s.apiKey,
        model: s.model,
        enabled: s.enabled,
      }),
    }
  )
);

/** 内存缓存（5 分钟内同一币种+同一条新闻+同一持仓状态不重复消耗 Token） */
const decisionCache = new Map<string, { expiresAt: number; decision: DeepSeekDecision }>();
const pendingDecisions = new Map<string, Promise<DeepSeekDecision | null>>();
let configVersion = 0;
const CACHE_TTL_MS = 5 * 60_000;

useDeepSeekStore.subscribe((next, prev) => {
  if (next.apiKey === prev.apiKey && next.model === prev.model && next.enabled === prev.enabled) return;
  configVersion++;
  pendingDecisions.clear();
  decisionCache.clear();
  useDeepSeekStore.setState({ status: 'idle', lastError: null, lastLatencyMs: null });
});

export function isDeepSeekReady(): boolean {
  const s = useDeepSeekStore.getState();
  return s.enabled && s.apiKey.trim().length > 0;
}

/** 测试 DeepSeek API Key 连通性 */
export async function testDeepSeekConnection(
  apiKey: string,
  model: DeepSeekModel
): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  const t0 = performance.now();
  try {
    const res = await fetch('/proxy-deepseek/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 32,
        temperature: 0,
        messages: [{ role: 'user', content: 'Reply with OK only.' }],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return { ok: false, error: `HTTP ${res.status}: ${errText.slice(0, 120)}` };
    }
    return { ok: true, latencyMs: Math.round(performance.now() - t0) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '网络请求失败，请检查代理或网络连通性',
    };
  }
}

/**
 * 调用 DeepSeek 大模型对「突发新闻 + Hyperliquid 聪明钱 + 币安实时盘面 + 当前持仓」做语义级研判
 * 注意：DeepSeek 只输出交易意图与逻辑理由；具体仓位、杠杆与 ATR 止损由刚性风控代码计算。
 */
export async function analyzeWithDeepSeek(
  input: DeepSeekContextInput,
  forceRefresh = false
): Promise<DeepSeekDecision | null> {
  const store = useDeepSeekStore.getState();
  if (!store.enabled || !store.apiKey.trim()) return null;

  const news = input.activeNews;
  const cacheKey = JSON.stringify([
    input.symbol, input.lastPrice, input.rawAtrPct, input.atrSwingPct, input.bidImbalancePct,
    input.avg5, input.avg20, input.priceChange24hPct, input.fundingRate,
    news && [news.id, news.importance, news.sentiment, !!news.aiScored],
    input.symbolPositions.map(p => [p.id, p.side, p.size, p.entryPrice, p.leverage]),
    input.smartMoney && [input.smartMoney.dominantSide, input.smartMoney.consensusPct, input.smartMoney.longCount, input.smartMoney.shortCount],
  ]);
  const pending = pendingDecisions.get(cacheKey);
  if (pending) return pending;

  const now = Date.now();
  for (const [key, entry] of decisionCache) {
    if (entry.expiresAt <= now) decisionCache.delete(key);
  }
  const hit = decisionCache.get(cacheKey);
  if (!forceRefresh && hit) return hit.decision;

  const version = configVersion;
  const request = fetchDecision(input, store).then(decision => {
    if (version !== configVersion) return null;
    pendingDecisions.delete(cacheKey);
    decisionCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, decision });
    useDeepSeekStore.setState(s => ({
      status: pendingDecisions.size ? 'calling' : 'ok',
      lastError: null,
      lastLatencyMs: decision.latencyMs,
      totalCalls: s.totalCalls + 1,
    }));
    return decision;
  }, (err: unknown) => {
    if (version === configVersion) {
      pendingDecisions.delete(cacheKey);
      useDeepSeekStore.setState({
        status: pendingDecisions.size ? 'calling' : 'error',
        lastError: err instanceof Error ? err.message : 'DeepSeek 调用失败',
      });
    }
    return null;
  });
  pendingDecisions.set(cacheKey, request);
  useDeepSeekStore.setState({ status: 'calling', lastError: null });
  return request;
}

async function fetchDecision(input: DeepSeekContextInput, store: DeepSeekState): Promise<DeepSeekDecision> {
  const t0 = performance.now();

  const systemPrompt = `你是机构级加密货币永续合约量化交易决策官。
你的职责是综合「突发新闻语义」「Hyperliquid 顶级聪明钱链上持仓」「币安实时盘面结构」和「用户当前持仓」，给出克制、专业、客观的交易意图判断。
严格原则：
1. 仔细辨别新闻的真实语义（包括否定词、转折词、预期差、是否已被计价），不要被表面字眼误导；
2. 如果新闻与加密市场无关、属于无关噪音、或者信号互相矛盾，必须果断输出 action="HOLD"（观望不开单）；
3. 如果用户当前持有与重大利空/利好明显反向的仓位且风险极大，可输出 action="CLOSE_POSITION" 建议平仓避险；
4. 请结合信号确定性、消息面冲击力度与当前 ATR 波动率，给出克制的建议基准杠杆 suggestedLeverage（整数 3~15：震荡/分歧/高波动给 3~6，趋势明朗且共识强给 8~15；下游风控引擎仍会按止损强平缓冲与用户上限做硬裁剪），不要计算具体下单数量；
5. 必须且仅输出合法 JSON 对象，字段如下：
{
  "action": "LONG" | "SHORT" | "HOLD" | "CLOSE_POSITION",
  "confidence": 60到95之间的整数,
  "confidenceReason": "用输入中的具体数值说明支持该评分的证据和限制把握的因素，50字内，不虚构权重、概率或缺失数据",
  "suggestedLeverage": 3到15之间的整数,
  "headline": "不超过28个字的中文核心结论",
  "reasons": ["不超过36字的中文依据1（语义+盘面）", "不超过36字的中文依据2（聪明钱/持仓维度）"],
  "invalidation": "不超过32字的中文逻辑证伪条件"
}`;

  const newsBlock = input.activeNews
    ? `标题(原文): ${input.activeNews.title}\n标题(中文): ${input.activeNews.titleZh ?? '无'}\n来源: ${input.activeNews.source} | 影响指数: ${input.activeNews.importance}/100 | 初评情绪: ${input.activeNews.sentiment}`
    : '当前无特定突发快讯';

  const smBlock =
    input.smartMoney && input.smartMoney.dominantSide !== 'NEUTRAL'
      ? `Hyperliquid 顶级交易员 ${input.smartMoney.consensusPct}% ${
          input.smartMoney.dominantSide === 'LONG' ? '做多' : '做空'
        } (${input.smartMoney.longCount}多/${input.smartMoney.shortCount}空)`
      : '暂无明显聪明钱单边共识';

  const posBlock =
    input.symbolPositions.length > 0
      ? input.symbolPositions
          .map(
            (p) =>
              `${p.side === 'LONG' ? '多单' : '空单'} ${p.size}，开仓均价 ${p.entryPrice}，${p.leverage}x`
          )
          .join('；')
      : '当前空仓';

  const percent = (value: number | undefined, digits: number, scale = 1) =>
    value !== undefined && Number.isFinite(value) ? (value * scale).toFixed(digits) + '%' : '暂无';
  const userPrompt = `标的: ${input.symbol}
最新价: ${input.lastPrice} | 24h涨跌: ${percent(input.priceChange24hPct, 2)} | 资金费率: ${percent(input.fundingRate, 4, 100)}
短周期均价: 5m=${input.avg5.toPrecision(7)} vs 20m=${input.avg20.toPrecision(7)} | 10档买盘占比: ${input.bidImbalancePct}% | 1m ATR14: ${input.rawAtrPct}% | ATR波段基准: ${input.atrSwingPct}%
【当前情报】
${newsBlock}
【聪明钱动向】
${smBlock}
【用户当前持仓】
${posBlock}

请输出严格 JSON 决策。`;

  const body: Record<string, unknown> = {
    model: store.model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    max_tokens: 480,
  };
  // deepseek-chat 支持 temperature 与 json_object；deepseek-reasoner 不强制传 temperature
  if (store.model === 'deepseek-chat') {
    body.temperature = 0.2;
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch('/proxy-deepseek/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${store.apiKey.trim()}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`DeepSeek HTTP ${res.status}: ${errText.slice(0, 100)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawContent = json.choices?.[0]?.message?.content ?? '';
  const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('DeepSeek 未返回有效 JSON');

  const parsed = JSON.parse(jsonMatch[0]) as {
    action?: string;
    confidence?: number;
    confidenceReason?: string;
    suggestedLeverage?: number;
    headline?: string;
    reasons?: string[];
    invalidation?: string;
  };

  const validActions: DeepSeekAction[] = ['LONG', 'SHORT', 'HOLD', 'CLOSE_POSITION'];
  const action: DeepSeekAction = validActions.includes(parsed.action as DeepSeekAction)
    ? (parsed.action as DeepSeekAction)
    : 'HOLD';

  const rawSuggestedLev = Number(parsed.suggestedLeverage);
  const suggestedLeverage =
    Number.isFinite(rawSuggestedLev) && rawSuggestedLev >= 2
      ? Math.max(2, Math.min(20, Math.round(rawSuggestedLev)))
      : undefined;

  const latencyMs = Math.round(performance.now() - t0);
  const rawConfidence = Number(parsed.confidence);
  const decision: DeepSeekDecision = {
    confidenceReason: typeof parsed.confidenceReason === 'string' ? parsed.confidenceReason.trim().slice(0, 120) : undefined,
    rawConfidence: Number.isFinite(rawConfidence) && rawConfidence ? rawConfidence : null,
    marketEvidence: [
      `研判价 ${input.lastPrice} · 5 / 20 分钟均价 ${input.avg5.toPrecision(7)} / ${input.avg20.toPrecision(7)} · 前十档买盘 ${input.bidImbalancePct}%`,
      `1 分钟 ATR14 ${input.rawAtrPct}% · 24h 涨跌 ${percent(input.priceChange24hPct, 2)} · 资金费率 ${percent(input.fundingRate, 4, 100)}`,
      smBlock + ' · ' + posBlock,
    ],
    action,
    confidence: Math.max(50, Math.min(96, Math.round(rawConfidence || 72))),
    suggestedLeverage,
    headline: parsed.headline?.trim() || 'DeepSeek 已完成盘面与情报研判',
    reasons:
      Array.isArray(parsed.reasons) && parsed.reasons.length > 0
        ? parsed.reasons.slice(0, 3).map(String)
        : ['已结合实时新闻语义、盘口与聪明钱综合评估'],
    invalidation: parsed.invalidation?.trim() || '若关键结构被反向跌破或出现相反重磅消息则失效',
    model: store.model,
    latencyMs,
    createdAt: Date.now(),
  };

  return decision;
}

export interface HeadlineEnrichment {
  zh: string;
  impact: number; // 10 - 98
  rawImpact?: number | null;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  reason: string;
}

/**
 * 使用 DeepSeek-chat 一次性批量完成「中文专业编译 + 波动影响指数 (0-100) + 真实语义多空 + 一句话评语」
 * 1 次请求同时处理多条中/英文快讯与经济日历，零额外请求开销。
 */
export async function enrichHeadlinesWithDeepSeek(
  titles: string[]
): Promise<Record<string, HeadlineEnrichment> | null> {
  const store = useDeepSeekStore.getState();
  if (!store.enabled || !store.apiKey.trim() || titles.length === 0) return null;

  const uniqueTitles = Array.from(new Set(titles)).slice(0, 26);
  const indexed: Record<string, string> = {};
  uniqueTitles.forEach((t, i) => {
    indexed[String(i)] = t;
  });

  try {
    const res = await fetch('/proxy-deepseek/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${store.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        temperature: 0.15,
        response_format: { type: 'json_object' },
        max_tokens: 2400,
        messages: [
          {
            role: 'system',
            content: `你是资深加密与全球宏观财经快讯主编兼量化分析师。
请对输入 JSON 中每条标题（可能是英文或中文），同时输出专业中文编译与对加密货币（BTC/ETH）短期价格波动的真实影响评估。
评分标准（impact，10-98 整数）：
- 82-98：核弹级催化（美联储利率决议/CPI超预期/SEC重大监管/现货ETF巨额流向/主网或算法安全危机/头部交易所暴雷）
- 65-81：高波动事件（重要宏观数据/巨头增持或抛售/英伟达与美股大幅波动/关键政策表态）
- 45-64：中等行业动态（生态合作/项目融资/常规市场评论）
- 10-44：低影响噪音（无关八卦/小币种琐事/纯科普软文）
必须返回相同数字键名的合法 JSON 对象，每个值格式为：
{"zh":"简洁专业的中文标题(若原文已是中文可保留或微润色)","impact":整数,"sentiment":"BULLISH"|"BEARISH"|"NEUTRAL","reason":"不超过22字的中文评分依据"}`,
          },
          {
            role: 'user',
            content: JSON.stringify(indexed),
          },
        ],
      }),
    });

    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = json.choices?.[0]?.message?.content ?? '';
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;

    const parsed = JSON.parse(match[0]) as Record<
      string,
      { zh?: string; impact?: number; sentiment?: string; reason?: string }
    >;
    const mapped: Record<string, HeadlineEnrichment> = {};
    uniqueTitles.forEach((orig, i) => {
      const entry = parsed[String(i)];
      if (!entry) return;
      const zh = entry.zh?.trim() || orig;
      const impact = Math.min(98, Math.max(10, Math.round(Number(entry.impact) || 50)));
      const sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
        entry.sentiment === 'BULLISH' || entry.sentiment === 'BEARISH'
          ? entry.sentiment
          : 'NEUTRAL';
      const reason = entry.reason?.trim() || 'DeepSeek 综合语义与市场关联度评估';
      const raw = Number(entry.impact);
      mapped[orig] = { zh, impact, sentiment, reason, rawImpact: Number.isFinite(raw) && raw ? raw : null };
    });
    return Object.keys(mapped).length > 0 ? mapped : null;
  } catch {
    return null;
  }
}
