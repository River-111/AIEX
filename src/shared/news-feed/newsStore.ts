import { useLocaleStore, type Locale } from '@/shared/i18n/localeStore';
import { create } from 'zustand';
import type { SymbolCode } from '@/shared/binance/types';
import {
  enrichHeadlinesWithDeepSeek,
  type HeadlineEnrichment,
  isDeepSeekReady,
} from '@/shared/llm/deepseekStore';

export type NewsSentiment = 'BEARISH' | 'BULLISH' | 'NEUTRAL';
export type NewsCategory = 'ALL' | 'CRYPTO' | 'MACRO';
export type VolatilityTier = 'EXTREME' | 'HIGH' | 'MODERATE' | 'LOW';
export type NewsLanguage = Locale;

export interface NewsItem {
  id: string;
  tag: 'LIVE' | 'CRYPTO' | 'MACRO';
  category: Exclude<NewsCategory, 'ALL'>;
  title: string;
  summary?: string;
  /** 中文译文标题（若原标题为英文则通过真实翻译接口填充） */
  titleZh?: string;
  titleEn?: string;
  link: string;
  source: string;
  sentiment: NewsSentiment;
  /** 0 - 100 预期波动影响指数（综合权威度、事件催化剂、标的关联度、时效衰减） */
  importance: number;
  volatilityTier: VolatilityTier;
  /** 评分拆解摘要，供悬停查看算法或 DeepSeek 评估依据 */
  impactBreakdown: string;
  /** 是否已由 DeepSeek 大模型亲手打分与语义判向 */
  aiScored?: boolean;
  scoringDetails?: string[];
  /** 1.0 - 10.0 兼容 AI 策略引擎冲击分 */
  impactScore: number;
  symbols: SymbolCode[];
  publishedAt: number;
  /** First arrival in this feed session, separate from the source publication time. */
  receivedAt?: number;
}

/** 保留金额、百分比、正负号和小数点，避免合并不同的行情更新。 */
export function headlineKey(title: string): string {
  const text = title.normalize('NFKC').toLowerCase().trim();
  return text
    .replace(/['’‘“”"「」『』]/gu, '')
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/gu, '')
    .replace(/[,:;。!?、|]+|[–—]|\s+-(?!\s*\d)\s+/gu, ' ')
    .replace(/\.+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim() || text;
}

/** 基于标题生成稳定 ID（RSS 每次刷新顺序会变，不能用列表序号） */
function stableHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

/** 自动抢占 AI 焦点的最低影响指数 */
export const AUTO_FOCUS_MIN_IMPORTANCE = 80;
/** 只抢占发布时间在该窗口内的新快讯 */
const AUTO_FOCUS_MAX_AGE_MS = 30 * 60_000;

export interface EconomicEvent {
  id: string;
  title: string;
  titleZh?: string;
  countryCode: string;
  countryLabel: string;
  categoryLabel: string;
  dateIso: string;
  timestamp: number;
  impact: 'High' | 'Medium' | 'Low' | 'Holiday';
  importance: number;
  forecast: string;
  previous: string;
}

const COUNTRY_MAP: Record<string, string> = {
  USD: '美国',
  EUR: '欧盟',
  JPY: '日本',
  GBP: '英国',
  CNY: '中国',
  AUD: '澳洲',
  CAD: '加拿大',
  CHF: '瑞士',
  NZD: '新西兰',
};

const SOURCE_ABBR_MAP: Array<[RegExp, string]> = [
  [/wall street journal|wsj/i, 'WSJ'],
  [/bloomberg/i, 'BBG'],
  [/reuters/i, 'RTRS'],
  [/financial times/i, 'FT'],
  [/cnbc/i, 'CNBC'],
  [/bbc/i, 'BBC'],
  [/the block/i, 'BLOCK'],
  [/decrypt/i, 'DECRYPT'],
  [/dl news|dlnews/i, 'DLNEWS'],
  [/blockworks/i, 'BW'],
  [/watcher\.?guru/i, 'WATCHER'],
  [/bitcoin magazine/i, 'BTCMAG'],
  [/cryptoslate/i, 'CSLATE'],
  [/marketwatch/i, 'MW'],
  [/barron/i, 'BARRONS'],
  [/forbes/i, 'FORBES'],
  [/axios/i, 'AXIOS'],
  [/yahoo/i, 'YHOO'],
  [/the information/i, 'TI'],
  [/new york post|nypost/i, 'NYP'],
  [/coindesk/i, 'CD'],
  [/cointelegraph/i, 'CT'],
  [/associated press|ap news/i, 'AP'],
];

const SOURCE_TIER_SCORE: Record<string, number> = {
  BBG: 25,
  WSJ: 25,
  RTRS: 24,
  FT: 23,
  CNBC: 20,
  BLOCK: 20,
  CD: 19,
  BW: 19,
  DLNEWS: 18,
  BARRONS: 18,
  TI: 18,
  MW: 17,
  DECRYPT: 17,
  AXIOS: 17,
  BBC: 16,
  AP: 16,
  PANews: 16,
  FORBES: 16,
  WATCHER: 16,
  YHOO: 15,
  BTCMAG: 15,
  CSLATE: 15,
  CT: 15,
  NYP: 13,
};

function mapSourceAbbr(rawSource: string): string {
  for (const [pattern, abbr] of SOURCE_ABBR_MAP) {
    if (pattern.test(rawSource)) return abbr;
  }
  return rawSource || 'WIRE';
}

function inferCalendarCategory(title: string): string {
  const lower = title.toLowerCase();
  if (
    lower.includes('rate') ||
    lower.includes('fomc') ||
    lower.includes('ecb') ||
    lower.includes('boj') ||
    lower.includes('boe') ||
    lower.includes('powell') ||
    lower.includes('lagarde') ||
    lower.includes('central bank') ||
    lower.includes('monetary') ||
    lower.includes('policy') ||
    lower.includes('press conference') ||
    lower.includes('speech') ||
    lower.includes('speaks')
  ) {
    return '中央银行';
  }
  return '经济';
}

/**
 * 四维预期波动影响指数算法 (0 ~ 100)
 * 维度 1：媒体定价权权重 (0~25)
 * 维度 2：突发催化量级词库 (0~35)
 * 维度 3：核心风险资产直击度 (0~20)
 * 维度 4：发布时效脉冲衰减 (0~20)
 */
function evaluateHeadlineImpact(title: string, sourceAbbr: string, publishedAt: number): {
  sentiment: NewsSentiment;
  importance: number;
  volatilityTier: VolatilityTier;
  impactBreakdown: string;
  scoringDetails: string[];
  category: Exclude<NewsCategory, 'ALL'>;
  symbols: SymbolCode[];
} {
  const text = title.toLowerCase();

  // 1. 媒体权威度 (0~25)
  const sourceScore = SOURCE_TIER_SCORE[sourceAbbr] ?? 14;

  // 2. 催化剂量级 (0~35)
  const extremeCatalysts = [
    'fed', 'fomc', 'cpi', 'rate cut', 'rate hike', 'sec', 'etf', 'hack', 'exploit', 'crash',
    'liquidation', 'bankruptcy', 'tariff', 'war', 'emergency', 'crisis', 'billion', 'plunge', 'soar', 'sinks', 'slides',
    '美联储', '加息', '降息', '暴跌', '暴涨', '爆仓', '清算', '危机', '黑客', '漏洞', '亿美元', '突发', '关税',
  ];
  const normalCatalysts = [
    'inflation', 'gdp', 'jobs', 'payroll', 'treasury', 'yield', 'lawsuit', 'ban', 'approval',
    'inflow', 'outflow', 'surge', 'rally', 'drop', 'fall', 'sell', 'buy', 'ipo', 'antitrust', 'ai',
    '通胀', '流出', '流入', '批准', '诉讼', '监管', '新高', '抛售', '增持',
  ];

  const matches = (word: string) => text.includes(word);
  const extreme = extremeCatalysts.filter(matches);
  const normal = normalCatalysts.filter(matches);
  const catalystScore = Math.min(35, 10 + extreme.length * 9 + normal.length * 4);

  // 3. 标的直击关联度 (0~20)
  const symbols: SymbolCode[] = [];
  const assets: string[] = [];
  let assetScore = 6;
  if (text.includes('btc') || text.includes('bitcoin') || text.includes('比特币')) {
    symbols.push('BTCUSDT');
    assets.push('BTC +12');
    assetScore += 12;
  }
  if (text.includes('eth') || text.includes('ethereum') || text.includes('以太坊')) {
    symbols.push('ETHUSDT');
    assets.push('ETH +10');
    assetScore += 10;
  }
  if (text.includes('sol') || text.includes('solana')) {
    symbols.push('SOLUSDT');
    assets.push('SOL +8');
    assetScore += 8;
  }
  if (/nvidia|nasdaq|s&p|jpmorgan|gold|dollar|oil|microsoft|openai|anthropic|trump|powell|英伟达|美股|特朗普/i.test(title)) {
    assets.push('宏观关联 +8');
    assetScore += 8;
  }
  assetScore = Math.min(20, assetScore);
  if (symbols.length === 0) symbols.push('BTCUSDT', 'ETHUSDT');

  // 4. 时效脉冲衰减 (0~20)：15分钟内满脉冲，随时间递减
  const ageMin = Math.max(0, (Date.now() - publishedAt) / 60_000);
  const recencyScore =
    ageMin <= 15 ? 20 : ageMin <= 45 ? 16 : ageMin <= 120 ? 12 : ageMin <= 360 ? 7 : 3;

  const importance = Math.min(99, Math.max(18, Math.round(sourceScore + catalystScore + assetScore + recencyScore)));

  const volatilityTier: VolatilityTier =
    importance >= 82 ? 'EXTREME' : importance >= 68 ? 'HIGH' : importance >= 50 ? 'MODERATE' : 'LOW';

  // 多空方向判定
  const bearishKeywords = [
    'hack', 'sec', 'lawsuit', 'crash', 'ban', 'dump', 'exploit', 'outflow', 'drop', 'fall',
    'plunge', 'risk', 'warn', 'sell', 'liquidation', 'sink', 'slide', 'crisis', 'tumble', 'slump',
    '暴跌', '下跌', '流出', '清算', '爆仓', '危机', '风险', '黑客', '漏洞', '抛售', '警告',
  ];
  const bullishKeywords = [
    'etf', 'inflow', 'surge', 'rally', 'approval', 'cut', 'adopt', 'bull', 'record high',
    'breakout', 'launch', 'upgrade', 'soar', 'jump', 'gain', 'buys', 'boost',
    '暴涨', '上涨', '突破', '流入', '批准', '降息', '新高', '增持', '买入', '利好',
  ];

  // 宏观数据方向（对加密等风险资产）：通胀超预期 / 鹰派 → 利空；通胀降温 / 鸽派 → 利好
  // CPI、非农这类标题常常不含普通涨跌词，不单独处理会被误判为中性
  const macroBearish = [
    'hotter than expected', 'hotter-than-expected', 'above expectations', 'above forecast',
    'inflation accelerat', 'sticky inflation', 'hot inflation', 'hawkish', 'rate hike',
    'higher for longer', 'yields jump', 'yields surge', 'yields climb', 'dollar jumps', 'dollar surges',
    '通胀超预期', '高于预期', '鹰派', '加息', '通胀升温',
  ];
  const macroBullish = [
    'cooler than expected', 'cooler-than-expected', 'below expectations', 'below forecast',
    'inflation eases', 'inflation slows', 'inflation cools', 'softer inflation', 'disinflation',
    'dovish', 'rate cut', 'yields fall', 'yields drop', 'dollar slides',
    '低于预期', '通胀降温', '鸽派', '降息',
  ];
  const bearish = bearishKeywords.filter(matches);
  const bullish = bullishKeywords.filter(matches);
  const macroBear = macroBearish.filter(matches);
  const macroBull = macroBullish.filter(matches);
  const bearHits = bearish.length + macroBear.length * 2;
  const bullHits = bullish.length + macroBull.length * 2;

  let sentiment: NewsSentiment = 'NEUTRAL';
  if (bearHits > bullHits) sentiment = 'BEARISH';
  else if (bullHits > bearHits) sentiment = 'BULLISH';

  const isCryptoSource = ['CD', 'CT', 'BLOCK', 'PANews'].includes(sourceAbbr);
  const isCryptoTitle = /bitcoin|btc|crypto|ethereum|eth|solana|binance|coinbase|稳定币|比特币|以太坊|加密/i.test(title);
  const category: Exclude<NewsCategory, 'ALL'> = isCryptoSource || isCryptoTitle ? 'CRYPTO' : 'MACRO';

  const impactBreakdown = `权威 ${sourceScore}/25 · 催化 ${catalystScore}/35 · 关联 ${assetScore}/20 · 时效 ${recencyScore}/20`;

  return {
    sentiment,
    importance,
    volatilityTier,
    impactBreakdown,
    scoringDetails: [
      `催化从 10 起算，强词每项 +9（${extreme.join('、') || '无'}），普通词每项 +4（${normal.join('、') || '无'}），上限 35。`,
      `关联从 6 起算，${assets.join('、') || '无额外命中，默认关联 BTC 和 ETH'}，上限 20。评分时距发布 ${ageMin.toFixed(1)} 分钟，时效 ${recencyScore} 分。`,
      `标题匹配（宏观词计 2 次） · 看多 ${bullHits}（${[...bullish, ...macroBull.map(w => w + '×2')].join('、') || '无'}） · 看空 ${bearHits}（${[...bearish, ...macroBear.map(w => w + '×2')].join('、') || '无'}）`,
    ],
    category,
    symbols,
  };
}

function parseGoogleNewsWireXml(xmlText: string, limit = 30): NewsItem[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  const rawItems = Array.from(doc.querySelectorAll('item'));

  return rawItems
    .map<NewsItem | null>((node, idx) => {
      const rawTitle = (node.querySelector('title')?.textContent ?? '').trim();
      const rawSource = (node.querySelector('source')?.textContent ?? '').trim();
      const link = (node.querySelector('link')?.textContent ?? '').trim();
      const pubDateStr = (node.querySelector('pubDate')?.textContent ?? '').trim();
      const parsedTime = pubDateStr ? Date.parse(pubDateStr) : Date.now() - idx * 60_000;
      const publishedAt = Number.isNaN(parsedTime) ? Date.now() - idx * 60_000 : parsedTime;

      if (!rawTitle) return null;

      const cleanTitle = rawSource
        ? rawTitle
            .replace(
              new RegExp(`\\s*-\\s*${rawSource.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
              ''
            )
            .trim()
        : rawTitle;

      const sourceAbbr = mapSourceAbbr(rawSource);
      const meta = evaluateHeadlineImpact(cleanTitle, sourceAbbr, publishedAt);

      return {
        id: `news-${stableHash(headlineKey(cleanTitle))}`,
        tag: meta.category,
        category: meta.category,
        title: cleanTitle,
        link,
        source: sourceAbbr,
        sentiment: meta.sentiment,
        importance: meta.importance,
        volatilityTier: meta.volatilityTier,
        impactBreakdown: meta.impactBreakdown,
        scoringDetails: meta.scoringDetails,
        impactScore: Number((meta.importance / 10).toFixed(1)),
        symbols: meta.symbols,
        publishedAt,
      };
    })
    .filter((x): x is NewsItem => x !== null)
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, limit);
}

// Read publisher excerpts as inert text. Aggregator descriptions are link lists.
function publisherSummary(node: Element, title: string) {
  const raw = node.querySelector('description')?.textContent || node.getElementsByTagName('content:encoded')[0]?.textContent;
  if (!raw) return;
  const template = document.createElement('template');
  template.innerHTML = raw.slice(0, 12000).replace(/<\/?(?:p|div|br|li)\b[^>]*>/gi, ' ');
  template.content.querySelectorAll('style,script,noscript,iframe,svg').forEach(el => el.remove());
  const text = template.content.textContent?.replace(/\s+/g, ' ').trim();
  if (!text || headlineKey(text) === headlineKey(title)) return;
  const excerpt = text.startsWith(title) ? text.slice(title.length).trim() : text;
  if (excerpt.length < 12) return;
  return excerpt.length > 480 ? excerpt.slice(0, 480) + '…' : excerpt;
}

function parseRssXml(xmlText: string, sourceName: string, limit = 15): NewsItem[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  const rawItems = Array.from(doc.querySelectorAll('item')).slice(0, limit);
  const sourceAbbr = mapSourceAbbr(sourceName);

  return rawItems
    .map<NewsItem | null>((node, idx) => {
      const title = (node.querySelector('title')?.textContent ?? '').trim();
      const link = (node.querySelector('link')?.textContent ?? '').trim();
      const pubDateStr = (node.querySelector('pubDate')?.textContent ?? '').trim();
      const parsedTime = pubDateStr ? Date.parse(pubDateStr) : Date.now() - idx * 60_000;
      const publishedAt = Number.isNaN(parsedTime) ? Date.now() - idx * 60_000 : parsedTime;

      if (!title) return null;
      const meta = evaluateHeadlineImpact(title, sourceAbbr, publishedAt);

      return {
        id: `news-${stableHash(headlineKey(title))}`,
        tag: meta.category,
        category: meta.category,
        title,
        summary: publisherSummary(node, title),
        link,
        source: sourceAbbr,
        sentiment: meta.sentiment,
        importance: meta.importance,
        volatilityTier: meta.volatilityTier,
        impactBreakdown: meta.impactBreakdown,
        scoringDetails: meta.scoringDetails,
        impactScore: Number((meta.importance / 10).toFixed(1)),
        symbols: meta.symbols,
        publishedAt,
      };
    })
    .filter((x): x is NewsItem => x !== null);
}

// 单个源超时或限流时沿用其上一批，恢复后避免把旧闻当作新消息。
const lastNewsBySource = new Map<string, { items: NewsItem[]; expiresAt: number }>();

const CALENDAR_CACHE_KEY = 'ai-futures-real-calendar-cache-v1';
const CALENDAR_TTL_MS = 15 * 60 * 1000;
const TRANSLATION_CACHE_KEYS: Record<NewsLanguage, string> = {
  zh: 'ai-futures-zh-translation-cache-v1',
  en: 'ai-futures-en-translation-cache-v1',
};
const pendingEnglishTitles = new Set<string>();
const englishRetryAt = new Map<string, number>();
const ENRICH_CACHE_KEY = 'ai-futures-ds-enrich-cache-v2';

function loadEnrichCache(): Record<string, HeadlineEnrichment> {
  try {
    const raw = localStorage.getItem(ENRICH_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, HeadlineEnrichment>) : {};
  } catch {
    return {};
  }
}

function saveEnrichCache(cache: Record<string, HeadlineEnrichment>) {
  try {
    const entries = Object.entries(cache).slice(-200);
    localStorage.setItem(ENRICH_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore quota error
  }
}

function tierFromImportance(importance: number): VolatilityTier {
  return importance >= 82
    ? 'EXTREME'
    : importance >= 68
      ? 'HIGH'
      : importance >= 50
        ? 'MODERATE'
        : 'LOW';
}

function applyEnrichmentToItem(item: NewsItem, en: HeadlineEnrichment): NewsItem {
  return {
    ...item,
    titleZh: en.zh,
    importance: en.impact,
    impactScore: Number((en.impact / 10).toFixed(1)),
    volatilityTier: tierFromImportance(en.impact),
    sentiment: en.sentiment,
    impactBreakdown: `DeepSeek 评估：${en.reason}`,
    aiScored: true,
    scoringDetails: [
      en.rawImpact === null ? '模型未给出有效分数，沿用系统默认 50 分。'
        : `DeepSeek 根据标题评估短期影响${en.rawImpact == null ? '' : '，原始值 ' + en.rawImpact}，取整并限制在 10–98 分。模型未提供逐项权重。`,
      '评分区间 · 10–44 低影响，45–64 行业动态，65–81 高波动事件，82–98 重大催化。',
    ],
  };
}

function containsChinese(text: string): boolean {
  return /[\u4e00-\u9fa5]/.test(text);
}

function loadTranslationCache(language: NewsLanguage = 'zh'): Record<string, string> {
  try {
    const raw = localStorage.getItem(TRANSLATION_CACHE_KEYS[language]);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveTranslationCache(cache: Record<string, string>, language: NewsLanguage = 'zh') {
  try {
    // 最多保留最近 200 条译文，防止占用过多存储
    const entries = Object.entries(cache).slice(-200);
    localStorage.setItem(TRANSLATION_CACHE_KEYS[language], JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore quota error
  }
}

function coolingDown(url: string) {
  try { return Number(sessionStorage.getItem('news-retry:' + url)) > Date.now(); }
  catch { return false; }
}

function respectLimit(url: string, response: Response) {
  if (response.status !== 429) return;
  const header = response.headers.get('Retry-After');
  const until = Number(header) > 0 ? Date.now() + Number(header) * 1000 : Date.parse(header ?? '');
  const next = until > Date.now() ? until : Date.now() + 5 * 60_000;
  try { sessionStorage.setItem('news-retry:' + url, String(next)); } catch { /* storage disabled */ }
}

// Probe the translation provider once before starting concurrent workers.
let translationProbe: Promise<void> | undefined;
async function translateHeadline(text: string, language: NewsLanguage): Promise<string | null> {
  if (!text.trim() || containsChinese(text) === (language === 'zh')) return text;
  try {
    const langpair = language === 'zh' ? 'en|zh-CN' : 'zh-CN|en';
    const url = `/proxy-translate/get?q=${encodeURIComponent(text.slice(0, 260))}&langpair=${langpair}`;
    if (translationProbe) await translationProbe;
    if (coolingDown('/proxy-translate')) return null;
    const request = fetch(url, { signal: AbortSignal.timeout(8000) }).then(response => {
      respectLimit('/proxy-translate', response);
      return response;
    });
    translationProbe ??= request.then(() => {}, () => { translationProbe = undefined; });
    const res = await request;
    if (!res.ok) return null;
    const json = (await res.json()) as {
      responseStatus?: number;
      responseData?: { translatedText?: string };
    };
    const translated = json.responseData?.translatedText?.trim();
    if (!translated || json.responseStatus !== 200) return null;
    if (language === 'en' && (translated === text || containsChinese(translated))) return null;
    return translated;
  } catch {
    return null;
  }
}

export function getDisplayTitle(item: { title: string; titleZh?: string; titleEn?: string }, lang: NewsLanguage): string {
  return (lang === 'zh' ? item.titleZh : item.titleEn) ?? item.title;
}

interface NewsFeedState {
  items: NewsItem[];
  calendarEvents: EconomicEvent[];
  selectedNewsId: string | null;
  /** 最近一次被系统自动抢占为 AI 焦点的快讯 ID（用于界面标记） */
  autoFocusedId: string | null;
  language: NewsLanguage;
  translating: boolean;
  translatingNewsIds: ReadonlySet<string>;
  newsLoading: boolean;
  calendarLoading: boolean;
  newsError: string | null;
  calendarError: string | null;
  radarExpanded: 'news' | 'calendar' | null;

  setLanguage: (lang: NewsLanguage) => void;
  setRadarExpanded: (view: 'news' | 'calendar' | null) => void;
  selectNews: (id: string | null) => void;
  /** 注入由真实盘面异动生成的信号事件（如宏观数据窗口内的价格脉冲），并设为 AI 焦点 */
  injectSignalEvent: (input: {
    title: string;
    sentiment: NewsSentiment;
    importance: number;
    breakdown: string;
    symbols: SymbolCode[];
  }) => NewsItem;
  selectCalendarEventForAi: (ev: EconomicEvent) => void;
  fetchRealNews: () => Promise<void>;
  fetchRealCalendar: () => Promise<void>;
  translateVisibleToZh: () => Promise<void>;
  translateVisibleToEn: () => Promise<void>;
}

export const useNewsStore = create<NewsFeedState>((set, get) => ({
  items: [],
  calendarEvents: [],
  selectedNewsId: null,
  autoFocusedId: null,
  language: useLocaleStore.getState().locale,
  translating: false,
  translatingNewsIds: new Set(),
  newsLoading: false,
  calendarLoading: false,
  newsError: null,
  calendarError: null,
  radarExpanded: null,

  setLanguage: (language) => useLocaleStore.getState().setLocale(language),
  setRadarExpanded: (radarExpanded) => set({ radarExpanded }),

  selectNews: (id) => set({ selectedNewsId: id }),

  injectSignalEvent: ({ title, sentiment, importance, breakdown, symbols }) => {
    const item: NewsItem = {
      id: `sig-${Date.now()}`,
      tag: 'MACRO',
      category: 'MACRO',
      title,
      titleZh: title,
      link: '',
      source: '盘面脉冲',
      sentiment,
      importance,
      volatilityTier: importance >= 82 ? 'EXTREME' : importance >= 68 ? 'HIGH' : 'MODERATE',
      impactBreakdown: breakdown,
      impactScore: Number((importance / 10).toFixed(1)),
      symbols,
      publishedAt: Date.now(),
    };
    set((s) => ({
      items: [item, ...s.items].slice(0, 80),
      selectedNewsId: item.id,
      autoFocusedId: item.id,
    }));
    return item;
  },

  selectCalendarEventForAi: (ev) => {
    const syntheticId = `cal-focus-${ev.id}`;
    const existing = get().items.find((i) => i.id === syntheticId);
    if (existing) {
      set({ selectedNewsId: syntheticId });
      return;
    }

    const displayEvTitle = get().language === 'zh' && ev.titleZh ? ev.titleZh : ev.title;
    const focusItem: NewsItem = {
      id: syntheticId,
      tag: 'MACRO',
      category: 'MACRO',
      title: `[经济日历] ${ev.countryLabel} · ${displayEvTitle}${ev.forecast ? ` (预期 ${ev.forecast})` : ''}`,
      titleZh: `[经济日历] ${ev.countryLabel} · ${ev.titleZh ?? ev.title}${ev.forecast ? ` (预期 ${ev.forecast})` : ''}`,
      link: '',
      source: '经济日历',
      sentiment: 'NEUTRAL',
      importance: ev.importance,
      volatilityTier: ev.importance >= 82 ? 'EXTREME' : ev.importance >= 60 ? 'HIGH' : 'MODERATE',
      impactBreakdown: `官方宏观经济日历 · 影响等级 ${ev.impact}`,
      impactScore: Number((ev.importance / 10).toFixed(1)),
      symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
      publishedAt: ev.timestamp,
    };

    set((s) => ({
      items: [focusItem, ...s.items],
      selectedNewsId: syntheticId,
    }));
  },

  translateVisibleToEn: async () => {
    const cache = loadTranslationCache('en');
    const now = Date.now();
    for (const [title, retryAt] of englishRetryAt) {
      if (retryAt <= now) englishRetryAt.delete(title);
    }

    set((state) => ({
      items: state.items.map((item) => cache[item.title] && !item.titleEn ? { ...item, titleEn: cache[item.title] } : item),
    }));

    const candidates = [...new Set(get().items.filter(
      (item) => item.link && !item.titleEn && containsChinese(item.title)
        && !englishRetryAt.has(item.title) && !pendingEnglishTitles.has(item.title)
    ).map((item) => item.title))].slice(0, 8);

    // 只把公开快讯标题发送给已有的翻译代理，避开内部交易信号。
    await Promise.all(candidates.map(async (title) => {
      pendingEnglishTitles.add(title);
      try {
        const titleEn = await translateHeadline(title, 'en');
        if (!titleEn) {
          englishRetryAt.set(title, Date.now() + 5 * 60_000);
          return;
        }
        saveTranslationCache({ ...loadTranslationCache('en'), [title]: titleEn }, 'en');
        set((state) => ({
          items: state.items.map((item) => item.title === title ? { ...item, titleEn } : item),
        }));
      } finally {
        pendingEnglishTitles.delete(title);
      }
    }));
  },

  translateVisibleToZh: async () => {
    if (get().translating) return;
    const cache = loadTranslationCache();
    const enrichCache = loadEnrichCache();

    // 1. 先瞬间回填本地缓存（DeepSeek 富化缓存优先于普通译文缓存）
    let hasCacheHit = false;
    const hydratedNews = get().items.map((item) => {
      const dsHit = enrichCache[item.title];
      if (dsHit && !item.aiScored) {
        hasCacheHit = true;
        return applyEnrichmentToItem(item, dsHit);
      }
      if (item.titleZh || containsChinese(item.title)) return item;
      const hit = cache[item.title];
      if (hit) {
        hasCacheHit = true;
        return { ...item, titleZh: hit };
      }
      return item;
    });
    const hydratedCal = get().calendarEvents.map((ev) => {
      if (ev.titleZh || containsChinese(ev.title)) return ev;
      const hit = enrichCache[ev.title]?.zh ?? cache[ev.title];
      if (hit) {
        hasCacheHit = true;
        return { ...ev, titleZh: hit };
      }
      return ev;
    });

    if (hasCacheHit) {
      set({ items: hydratedNews, calendarEvents: hydratedCal });
    }

    const useDs = isDeepSeekReady();
    // 启用 DeepSeek 时：未做过 AI 打分的前 20 条快讯（含中英文）都一起送去打分+翻译；否则仅翻译英文
    const pendingNews = get()
      .items.filter((i) => {
        if (i.id.startsWith('cal-focus-') || i.id.startsWith('sig-')) return false;
        return useDs ? !i.aiScored : !i.titleZh && !containsChinese(i.title);
      })
      .slice(0, useDs ? 28 : 30);
    const pendingCal = get()
      .calendarEvents.filter((e) => !e.titleZh && !containsChinese(e.title) && e.importance >= 55)
      .slice(0, 12);

    if (pendingNews.length === 0 && pendingCal.length === 0) return;

    set({
      translating: true,
      translatingNewsIds: new Set(pendingNews.filter((item) => !item.titleZh && !containsChinese(item.title)).map((item) => item.id)),
    });

    const runBatch = async <T extends { id: string; title: string }>(
      list: T[],
      onSettled: (id: string, zh: string | null) => void
    ) => {
      const concurrency = 4;
      let cursor = 0;
      const workers = Array.from({ length: Math.min(concurrency, list.length) }, async () => {
        while (cursor < list.length) {
          const target = list[cursor++];
          if (cache[target.title]) {
            onSettled(target.id, cache[target.title]);
            continue;
          }
          const zh = await translateHeadline(target.title, 'zh');
          if (zh) cache[target.title] = zh;
          onSettled(target.id, zh);
        }
      });
      await Promise.all(workers);
    };

    try {
      // 优先使用 DeepSeek 一步到位：批量翻译 + 真实波动影响指数 (0-100) + 语义多空 + 评语
      if (useDs) {
        const allPendingTitles = [
          ...pendingNews.map((n) => n.title),
          ...pendingCal.map((c) => c.title),
        ];
        const dsMap = await enrichHeadlinesWithDeepSeek(allPendingTitles);
        if (dsMap) {
          Object.assign(enrichCache, dsMap);
          for (const [k, v] of Object.entries(dsMap)) {
            cache[k] = v.zh;
          }
          set((s) => ({
            items: s.items.map((it) =>
              dsMap[it.title] ? applyEnrichmentToItem(it, dsMap[it.title]) : it
            ),
            calendarEvents: s.calendarEvents.map((ev) =>
              dsMap[ev.title] ? { ...ev, titleZh: dsMap[ev.title].zh } : ev
            ),
            translatingNewsIds: new Set(pendingNews.filter((item) => s.translatingNewsIds.has(item.id) && !dsMap[item.title]?.zh).map((item) => item.id)),
          }));
          saveEnrichCache(enrichCache);
        }
      }

      // 未配置 DeepSeek 或批量请求失败时，自动回退至免费 MyMemory 翻译通道
      const fallbackNews = pendingNews.filter((item) => get().translatingNewsIds.has(item.id));
      await runBatch(fallbackNews, (id, zh) => {
        set((s) => {
          const translatingNewsIds = new Set(s.translatingNewsIds);
          translatingNewsIds.delete(id);
          return {
            translatingNewsIds,
            items: zh ? s.items.map((item) => item.id === id ? { ...item, titleZh: zh } : item) : s.items,
          };
        });
      });

      await runBatch(pendingCal.filter((event) => !cache[event.title]), (id, zh) => {
        if (!zh) return;
        set((s) => ({
          calendarEvents: s.calendarEvents.map((ev) => (ev.id === id ? { ...ev, titleZh: zh } : ev)),
        }));
      });

      saveTranslationCache(cache);
    } finally {
      set({ translating: false, translatingNewsIds: new Set() });
    }
  },

  fetchRealNews: async () => {
    if (get().newsLoading) return;
    set({ newsLoading: true, newsError: null });
    const sources: Array<{ url: string; name: string; kind: 'rss' | 'gnews'; limit?: number }> = [
      { url: '/proxy-gnews-wire', name: 'GlobalWire', kind: 'gnews', limit: 35 },
      { url: '/proxy-gnews-crypto', name: 'CryptoWire', kind: 'gnews', limit: 25 },
      { url: '/proxy-theblock', name: 'The Block', kind: 'rss', limit: 14 },
      { url: '/proxy-decrypt', name: 'Decrypt', kind: 'rss', limit: 14 },
      { url: '/proxy-dlnews', name: 'DL News', kind: 'rss', limit: 12 },
      { url: '/proxy-cnbc', name: 'CNBC', kind: 'rss', limit: 14 },
      { url: '/proxy-bbc', name: 'BBC', kind: 'rss', limit: 10 },
      { url: '/proxy-panews', name: 'PANews', kind: 'rss', limit: 14 },
      { url: '/proxy-coindesk', name: 'CoinDesk', kind: 'rss', limit: 14 },
      { url: '/proxy-cointelegraph', name: 'Cointelegraph', kind: 'rss', limit: 14 },
    ];

    const settled = await Promise.allSettled(
      sources.map(async (src) => {
        if (coolingDown(src.url)) return [];
        const res = await fetch(src.url, {
          cache: 'no-cache',
          signal: AbortSignal.timeout(5_000),
        });
        respectLimit(src.url, res);
        if (!res.ok) throw new Error(`${src.name} HTTP ${res.status}`);
        const text = await res.text();
        return src.kind === 'gnews'
          ? parseGoogleNewsWireXml(text, src.limit ?? 30)
          : parseRssXml(text, src.name, src.limit ?? 14);
      })
    );

    const merged: NewsItem[] = [];
    let hasSuccessfulSource = false;
    settled.forEach((result, index) => {
      const { url } = sources[index];
      if (result.status === 'fulfilled' && result.value.length > 0) {
        lastNewsBySource.set(url, { items: result.value, expiresAt: Date.now() + 5 * 60_000 });
        hasSuccessfulSource = true;
      }
      const batch = lastNewsBySource.get(url);
      if (batch && batch.expiresAt > Date.now()) merged.push(...batch.items);
    });

    if (!hasSuccessfulSource) {
      set({
        newsLoading: false,
        newsError: '暂无法拉取实时新闻源，请确认本地开发服务器网络可访问外网',
      });
      return;
    }

    const cache = loadTranslationCache();
    const enrichCache = loadEnrichCache();
    // 先合并再翻译。优先保留媒体直链，同类来源选较新的报道。
    const unique = new Map<string, NewsItem>();
    for (const item of merged.sort((a, b) => b.publishedAt - a.publishedAt)) {
      const key = headlineKey(item.title);
      const current = unique.get(key);
      if (!current || (current.link.includes('news.google.com/') && item.link && !item.link.includes('news.google.com/'))) {
        unique.set(key, item);
      }
    }
    const freshItems = Array.from(unique.values(), (item) => {
      if (enrichCache[item.title]) return applyEnrichmentToItem(item, enrichCache[item.title]);
      if (containsChinese(item.title)) return { ...item, titleZh: item.title };
      return cache[item.title] ? { ...item, titleZh: cache[item.title] } : item;
    });

    freshItems.sort((a, b) => b.publishedAt - a.publishedAt);

    const prevItems = get().items;
    const previousById = new Map(prevItems.map((i) => [i.id, i]));
    const isFirstLoad = !prevItems.some(
      (i) => !i.id.startsWith('cal-focus-') && !i.id.startsWith('sig-')
    );

    // 高危快讯自动抢占：只看本次新出现、仍在时效内、影响指数够高的条目
    const now = Date.now();
    const highImpact = freshItems
      .filter(
        (i) =>
          i.importance >= AUTO_FOCUS_MIN_IMPORTANCE &&
          now - i.publishedAt <= AUTO_FOCUS_MAX_AGE_MS &&
          (isFirstLoad || !previousById.has(i.id))
      )
      .sort((a, b) => b.importance - a.importance || b.publishedAt - a.publishedAt);
    const preempt = highImpact[0] ?? null;

    // 保留经济日历焦点与盘面脉冲信号，避免刷新后右侧 AI 丢失上下文
    const pinned = prevItems.filter(
      (i) => i.id.startsWith('cal-focus-') || i.id.startsWith('sig-')
    );
    const receivedItems = freshItems.map((item) => ({
      ...item,
      receivedAt: previousById.get(item.id)?.receivedAt ?? now,
    }));
    const finalItems = [...pinned, ...receivedItems].slice(0, 120);

    set((s) => {
      const stillExists = s.selectedNewsId && finalItems.some((i) => i.id === s.selectedNewsId);
      if (preempt) {
        return {
          items: finalItems,
          newsLoading: false,
          selectedNewsId: preempt.id,
          // 首次加载只做聚焦，不标记为「新抢占」，避免一打开页面就被当作突发
          autoFocusedId: isFirstLoad ? s.autoFocusedId : preempt.id,
        };
      }
      return {
        items: finalItems,
        newsLoading: false,
        selectedNewsId: stillExists ? s.selectedNewsId : (finalItems[0]?.id ?? null),
      };
    });

    if (get().language === 'zh' || isDeepSeekReady()) {
      void get().translateVisibleToZh();
    }
    if (get().language === 'en') {
      void get().translateVisibleToEn();
    }
  },

  fetchRealCalendar: async () => {
    if (get().calendarLoading) return;
    try {
      const cachedRaw = localStorage.getItem(CALENDAR_CACHE_KEY);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as { fetchedAt: number; events: EconomicEvent[] };
        if (Date.now() - cached.fetchedAt < CALENDAR_TTL_MS && cached.events.length > 0) {
          const zhCache = loadTranslationCache();
          const hydrated = cached.events.map((ev) =>
            zhCache[ev.title] ? { ...ev, titleZh: zhCache[ev.title] } : ev
          );
          set({ calendarEvents: hydrated, calendarLoading: false, calendarError: null });
          if (get().language === 'zh') void get().translateVisibleToZh();
          return;
        }
      }
    } catch {
      // ignore storage error
    }

    set({ calendarLoading: true, calendarError: null });
    try {
      if (coolingDown('/proxy-calendar')) throw new Error('Calendar cooling down');
      const res = await fetch('/proxy-calendar');
      respectLimit('/proxy-calendar', res);
      if (!res.ok) throw new Error(`Calendar HTTP ${res.status}`);
      const raw = (await res.json()) as Array<{
        title: string;
        country: string;
        date: string;
        impact: 'High' | 'Medium' | 'Low' | 'Holiday';
        forecast?: string;
        previous?: string;
      }>;

      if (!Array.isArray(raw)) throw new Error('Invalid calendar payload');

      const zhCache = loadTranslationCache();
      const events: EconomicEvent[] = raw
        .map((ev, idx) => {
          const ts = Date.parse(ev.date);
          const impact = ev.impact || 'Low';
          const importance =
            impact === 'High' ? 90 : impact === 'Medium' ? 60 : impact === 'Low' ? 30 : 15;

          return {
            id: `ff-${ts}-${idx}`,
            title: ev.title,
            titleZh: zhCache[ev.title],
            countryCode: ev.country,
            countryLabel: COUNTRY_MAP[ev.country] ?? ev.country,
            categoryLabel: inferCalendarCategory(ev.title),
            dateIso: ev.date,
            timestamp: Number.isNaN(ts) ? Date.now() : ts,
            impact,
            importance,
            forecast: ev.forecast ?? '',
            previous: ev.previous ?? '',
          };
        })
        .sort((a, b) => a.timestamp - b.timestamp);

      try {
        localStorage.setItem(
          CALENDAR_CACHE_KEY,
          JSON.stringify({ fetchedAt: Date.now(), events })
        );
      } catch {
        // ignore quota error
      }

      set({ calendarEvents: events, calendarLoading: false });
      if (get().language === 'zh') void get().translateVisibleToZh();
    } catch {
      set({
        calendarLoading: false,
        calendarError: '经济日历加载受限（源站限频或网络超时），稍后可点击刷新重试',
      });
    }
  },
}));

useLocaleStore.subscribe(({ locale }, previous) => {
  if (locale === previous.locale) return;
  useNewsStore.setState({ language: locale });
  const news = useNewsStore.getState();
  if (locale === 'zh') void news.translateVisibleToZh();
  else void news.translateVisibleToEn();
});
