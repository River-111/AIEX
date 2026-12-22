import { useMarketStore } from '@/shared/binance/marketStore';
import { QuickOrderCard } from './QuickOrderCard';
import { requestIntent } from './tradeIntent';
import { manualPositions, validateIntent, type QuickOrder } from './quickOrder';
import { GoalEditor } from './GoalControls';
import { dayBounds, goalStatus, parseGoal, type TradingGoal } from './tradingGoal';
import { useAutoTraderStore } from './autoTraderStore';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { entryExplanation } from './entryExplanation';
import { usePositionSelection } from '@/shared/paper-engine/positionSelection';
import { useChartBridge, type ChartSnapshot } from '@/shared/layout/chartBridge';
import { useHudVoice } from '@/shared/llm/useHudVoice';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, Bell, BellOff, ChartNoAxesCombined, Mic, MicOff, RotateCcw, Sparkles, Square, X } from 'lucide-react';
import { AnimatePresence, motion, useDragControls, useMotionValue, useReducedMotion } from 'motion/react';

import { useLocaleStore } from '@/shared/i18n/localeStore';
import { translate } from '@/shared/i18n/translate';
import { useDeepSeekStore } from '@/shared/llm/deepseekStore';
import { askDeepSeekAboutTrades, type TradeChatMessage } from '@/shared/llm/tradeChat';
import { AssistantMarkdown } from './AssistantMarkdown';
import { ChartReply } from './ChartReply';
import { AssistantOrb } from './AssistantOrb';
import { MarketWhisper } from './MarketWhisper';
import { localTradeAssistantReply, makeTradeAssistantSnapshot, reviewDraft } from './tradeAssistantContext';
import { useProactiveAlerts } from './useProactiveAlerts';

type Message = TradeChatMessage & { order?: QuickOrder; goal?: TradingGoal; expires?: number; id: number; reasoning?: string; streaming?: boolean; chart?: ChartSnapshot };

const WIDTH_STORAGE_KEY = 'toobit-trade-assistant-width';
const HEIGHT_STORAGE_KEY = 'toobit-trade-assistant-height';
const FAB_POSITION_STORAGE_KEY = 'toobit-trade-assistant-fab-position';
const PANEL_POSITION_STORAGE_KEY = 'toobit-trade-assistant-panel-position';
const DEFAULT_WIDTH = 420;
const MIN_WIDTH = 320;
const MAX_WIDTH = 760;
const DEFAULT_HEIGHT = 588;
const MIN_HEIGHT = 340;
const MAX_HEIGHT = 860;
const VIEWPORT_MARGIN = 12;
const FAB_SIZE = 56;

type Position = { left: number; top: number };

function readSavedPosition(key: string): Position | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Number.isFinite(saved?.left) && Number.isFinite(saved?.top)) return saved;
  } catch {
    // Storage may be unavailable or contain an old value.
  }
  return null;
}

function savePosition(key: string, pos: Position) {
  try {
    localStorage.setItem(key, JSON.stringify(pos));
  } catch {
    // Dragging still works for this visit.
  }
}

function readSavedSize(key: string, fallback: number, min: number, max: number) {
  try {
    const raw = Number(localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) return Math.round(raw);
  } catch {
    /* ignore */
  }
  return fallback;
}

const CHART_PROMPTS = [
  '分析当前图表的支撑压力和风险回报',
  '打开 BTC 4h，叠加清算热力图、持仓量与资金费率，画支撑和压力位',
  '分析当前走势是空头平仓还是新增多头推动，并标注依据',
  '画出趋势线和斐波那契回撤',
];

const ACCOUNT_PROMPTS = [
  '帮我分析当前持仓的风险与止损位',
  '今天目标赚 100U，最多亏 50U，单笔风险 10U',
  '复盘最近 AI 给我开了哪些单',
];

export function TradeAssistant({ visible = true }: { visible?: boolean }) {
  const language = useLocaleStore((state) => state.locale);
  const modelReady = useDeepSeekStore((state) => state.enabled && !!state.apiKey.trim());
  const modelName = useDeepSeekStore((state) => state.model);
  const reducedMotion = useReducedMotion();

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [status, setStatus] = useState<'intentError' | 'fallback' | 'canceled' | 'error' | null>(null);

  const frame = useRef<HTMLDivElement>(null);
  const bounds = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);
  const nextId = useRef(0);

  const chartActive = useChartBridge((s) => !!s.run);
  const alerts = useProactiveAlerts(visible, open);
  const voice = useHudVoice((transcript) => {
    void send(transcript);
  }, modelReady);

  // 触发悬浮球独立拖拽状态
  const fabControls = useDragControls();
  const fabDragged = useRef(false);
  const [savedFabOffset] = useState(() => readSavedPosition(FAB_POSITION_STORAGE_KEY));
  const fabX = useMotionValue(savedFabOffset?.left ?? 0);
  const fabY = useMotionValue(savedFabOffset?.top ?? 0);

  // 弹窗独立尺寸与自由坐标（与悬浮球解耦，拖动弹窗绝不带动悬浮球或乱跳）
  const [preferredWidth, setPreferredWidth] = useState(() =>
    readSavedSize(WIDTH_STORAGE_KEY, DEFAULT_WIDTH, MIN_WIDTH, MAX_WIDTH),
  );
  const [preferredHeight, setPreferredHeight] = useState(() =>
    readSavedSize(HEIGHT_STORAGE_KEY, DEFAULT_HEIGHT, MIN_HEIGHT, MAX_HEIGHT),
  );
  const [customPos, setCustomPos] = useState(() => readSavedPosition(PANEL_POSITION_STORAGE_KEY));
  const [draggingPanel, setDraggingPanel] = useState(false);
  const [resizingSide, setResizingSide] = useState<'left' | 'right' | 'top' | 'bottom' | null>(null);
  const [rect, setRect] = useState({
    left: 0,
    top: 0,
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
  });

  useLayoutEffect(() => {
    function computeInitialRect() {
      if (!open) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(preferredWidth, vw - VIEWPORT_MARGIN * 2);
      const height = Math.max(
        Math.min(MIN_HEIGHT, vh - VIEWPORT_MARGIN * 2),
        Math.min(preferredHeight, MAX_HEIGHT, vh - VIEWPORT_MARGIN * 2),
      );

      if (customPos) {
        const left = Math.max(VIEWPORT_MARGIN, Math.min(vw - width - VIEWPORT_MARGIN, customPos.left));
        const top = Math.max(VIEWPORT_MARGIN, Math.min(vh - height - VIEWPORT_MARGIN, customPos.top));
        setRect({ left, top, width, height });
        return;
      }

      // 首次打开时停靠在悬浮球上方/旁侧的舒适位置
      const fabLeft = vw - VIEWPORT_MARGIN - FAB_SIZE + fabX.get();
      const fabTop = vh - VIEWPORT_MARGIN - FAB_SIZE + fabY.get();
      const left = Math.max(VIEWPORT_MARGIN, Math.min(vw - width - VIEWPORT_MARGIN, fabLeft + FAB_SIZE - width));
      const topAbove = fabTop - height - 10;
      const top =
        topAbove >= VIEWPORT_MARGIN
          ? topAbove
          : Math.max(VIEWPORT_MARGIN, Math.min(vh - height - VIEWPORT_MARGIN, fabTop + 64));
      setRect({ left, top, width, height });
    }

    function keepFabOnScreen() {
      const minX = Math.min(0, VIEWPORT_MARGIN * 2 + FAB_SIZE - window.innerWidth);
      const minY = Math.min(0, VIEWPORT_MARGIN * 2 + FAB_SIZE - window.innerHeight);
      fabX.set(Math.max(minX, Math.min(0, fabX.get())));
      fabY.set(Math.max(minY, Math.min(0, fabY.get())));
    }

    keepFabOnScreen();
    computeInitialRect();
    window.addEventListener('resize', keepFabOnScreen);
    window.addEventListener('resize', computeInitialRect);
    return () => {
      window.removeEventListener('resize', computeInitialRect);
      window.removeEventListener('resize', keepFabOnScreen);
    };
  }, [open, visible, preferredWidth, preferredHeight, customPos, fabX, fabY]);

  // 丝滑的原生 GPU 弹窗拖动：拖动期间直接写 translate3d，0 React 重渲染，松手平滑落位
  function startPanelDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    event.stopPropagation();

    const handleEl = event.currentTarget;
    const panelEl = dialogRef.current;
    if (!panelEl) return;
    const pointerId = event.pointerId;
    try {
      handleEl.setPointerCapture(pointerId);
    } catch {
      /* ignore */
    }

    const startX = event.clientX;
    const startY = event.clientY;
    const originLeft = rect.left;
    const originTop = rect.top;
    const panelW = rect.width;
    const panelH = rect.height;

    let dx = 0;
    let dy = 0;
    let moved = false;

    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const rawDx = e.clientX - startX;
      const rawDy = e.clientY - startY;
      if (!moved && Math.hypot(rawDx, rawDy) < 3) return;
      if (!moved) {
        moved = true;
        setDraggingPanel(true);
      }
      const minLeft = VIEWPORT_MARGIN;
      const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - panelW - VIEWPORT_MARGIN);
      const minTop = VIEWPORT_MARGIN;
      const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - panelH - VIEWPORT_MARGIN);
      const clampedLeft = Math.max(minLeft, Math.min(maxLeft, originLeft + rawDx));
      const clampedTop = Math.max(minTop, Math.min(maxTop, originTop + rawDy));
      dx = clampedLeft - originLeft;
      dy = clampedTop - originTop;
      panelEl.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    };

    const onUp = () => {
      try {
        if (handleEl.hasPointerCapture(pointerId)) handleEl.releasePointerCapture(pointerId);
      } catch {
        /* ignore */
      }
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      panelEl.style.transform = '';
      setDraggingPanel(false);
      if (moved) {
        const nextLeft = Math.round(originLeft + dx);
        const nextTop = Math.round(originTop + dy);
        const pos = { left: nextLeft, top: nextTop };
        setCustomPos(pos);
        savePosition(PANEL_POSITION_STORAGE_KEY, pos);
        setRect((prev) => ({ ...prev, left: nextLeft, top: nextTop }));
      }
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('blur', onUp);
    };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    window.addEventListener('blur', onUp);
  }

  // 四边自由调节宽高（支持捕获防丢失与双击恢复默认）
  function startResize(edge: 'left' | 'right' | 'top' | 'bottom', event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.stopPropagation();
    const handleEl = event.currentTarget;
    const pointerId = event.pointerId;
    const horizontal = edge === 'left' || edge === 'right';
    try {
      handleEl.setPointerCapture(pointerId);
    } catch {
      /* ignore */
    }
    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = rect.width;
    const startHeight = rect.height;
    const startLeft = rect.left;
    const startRight = startLeft + startWidth;
    const startTop = rect.top;
    const startBottom = startTop + startHeight;

    setResizingSide(edge);
    document.body.style.cursor = horizontal ? 'ew-resize' : 'ns-resize';
    document.body.style.userSelect = 'none';

    let moved = false;
    let latestWidth = startWidth;
    let latestHeight = startHeight;
    let latestLeft = startLeft;
    let latestTop = startTop;

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (horizontal) {
        const dx = e.clientX - startX;
        if (!moved && Math.abs(dx) < 3) return;
        moved = true;
        const rawWidth = edge === 'left' ? startWidth - dx : startWidth + dx;
        const maxWidth = Math.min(MAX_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2);
        const nextWidth = Math.round(Math.max(Math.min(MIN_WIDTH, maxWidth), Math.min(maxWidth, rawWidth)));
        const nextLeft =
          edge === 'left'
            ? Math.max(VIEWPORT_MARGIN, Math.min(window.innerWidth - nextWidth - VIEWPORT_MARGIN, startRight - nextWidth))
            : Math.max(VIEWPORT_MARGIN, Math.min(window.innerWidth - nextWidth - VIEWPORT_MARGIN, startLeft));
        latestWidth = nextWidth;
        latestLeft = nextLeft;
        setRect((prev) => ({ ...prev, width: nextWidth, left: nextLeft }));
      } else {
        const dy = e.clientY - startY;
        if (!moved && Math.abs(dy) < 3) return;
        moved = true;
        const rawHeight = edge === 'top' ? startHeight - dy : startHeight + dy;
        const maxHeight = Math.min(MAX_HEIGHT, window.innerHeight - VIEWPORT_MARGIN * 2);
        const nextHeight = Math.round(Math.max(Math.min(MIN_HEIGHT, maxHeight), Math.min(maxHeight, rawHeight)));
        const nextTop =
          edge === 'top'
            ? Math.max(VIEWPORT_MARGIN, Math.min(window.innerHeight - nextHeight - VIEWPORT_MARGIN, startBottom - nextHeight))
            : Math.max(VIEWPORT_MARGIN, Math.min(window.innerHeight - nextHeight - VIEWPORT_MARGIN, startTop));
        latestHeight = nextHeight;
        latestTop = nextTop;
        setRect((prev) => ({ ...prev, height: nextHeight, top: nextTop }));
      }
    };

    const onUp = () => {
      try {
        if (handleEl.hasPointerCapture(pointerId)) handleEl.releasePointerCapture(pointerId);
      } catch {
        /* ignore */
      }
      setResizingSide(null);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      if (moved) {
        const pos = { left: latestLeft, top: latestTop };
        setCustomPos(pos);
        savePosition(PANEL_POSITION_STORAGE_KEY, pos);
        if (horizontal) {
          setPreferredWidth(latestWidth);
          try { localStorage.setItem(WIDTH_STORAGE_KEY, String(latestWidth)); } catch { /* ignore */ }
        } else {
          setPreferredHeight(latestHeight);
          try { localStorage.setItem(HEIGHT_STORAGE_KEY, String(latestHeight)); } catch { /* ignore */ }
        }
      }
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('blur', onUp);
    };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    window.addEventListener('blur', onUp);
  }

  useEffect(() => {
    if (visible && open) input.current?.focus({ preventScroll: true });
  }, [open, visible]);

  useEffect(() => {
    const log = list.current;
    if (!log || log.contains(document.activeElement)) return;
    const chart = messages.at(-1)?.chart && log.lastElementChild?.querySelector('[data-chart-reply]');
    // Long chart answers start at the instrument and snapshot, even in a narrow window.
    const top = chart
      ? log.scrollTop + chart.getBoundingClientRect().top - log.getBoundingClientRect().top - 12
      : messages.length ? log.scrollHeight : 0;
    log.scrollTo(0, top);
  }, [messages, waiting, open, status]);

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    if (!visible || !open) voice.stop();
  }, [visible, open, voice.stop]);

  useEffect(() => {
    if (!visible) return;
    function show() {
      setOpen(true);
      input.current?.focus();
    }
    if (chartActive) useChartBridge.setState({ openAssistant: show });
    function key(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing || document.querySelector('[role=dialog]')) return;
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches('textarea,input,select'));
      if (e.key === 'Escape' && open) {
        voice.stop();
        setOpen(false);
        return;
      }
      const lower = e.key.toLowerCase();
      if (typing && !(voice.listening && lower === 'v')) return;
      if (lower === 't' || (chartActive && e.key === '/')) {
        e.preventDefault();
        show();
        return;
      }
      if (lower === 'v' && !request.current) {
        e.preventDefault();
        show();
        if (voice.supported) voice.toggle();
      }
    }
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      if (chartActive) useChartBridge.setState({ openAssistant: undefined });
    };
  }, [chartActive, open, visible, voice.listening, voice.supported, voice.toggle, voice.stop]);

  function stop() {
    request.current?.abort();
    request.current = null;
    setMessages((previous) =>
      previous
        .map((m) => (m.streaming ? { ...m, streaming: false } : m))
        .filter((m) => m.role === 'user' || m.content.trim() || m.reasoning?.trim()),
    );
    setWaiting(false);
    setStatus('canceled');
  }

  function clearConversation() {
    if (request.current) stop();
    setMessages([]);
    setStatus(null);
    input.current?.focus({ preventScroll: true });
  }

  async function send(text: string) {
    const content = text.trim().slice(0, 1500);
    if (!content || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const user: Message = { id: nextId.current++, role: 'user', content };
    const pending = messages.find(m=>m.order)?.order;
    const conversation = [...messages.map(m => m.goal
      ? { ...m, goal: undefined, content: '上一个目标草案已失效，未更改设置。' } : m), user].slice(-40);
    setMessages(conversation);
    setDraft('');
    setStatus(null);
    setWaiting(true);

    let streamMsgId: number | null = null;
    let receivedAny = false;
    let review: ReturnType<typeof reviewDraft> | undefined;
    function clearOrder() {
      if (pending) setMessages(prev=>prev.map(m=>m.order
        ? {...m,order:undefined,content:m.order.symbol+' 模拟草案已关闭，未下单。'} : m));
    }

    try {
      if (modelReady) {
        const positions = manualPositions(usePaperStore.getState().positions);
        let raw: unknown;
        try {
          raw = await requestIntent(useDeepSeekStore.getState(), {
            activeSymbol:useMarketStore.getState().activeSymbol, positions,
            history:messages.slice(-6).map(({role,content})=>({role,content:content.slice(0,450)})),
            draft:pending, request:content,
          }, controller.signal);
        } catch {
          if (controller.signal.aborted) return;
          setStatus('intentError');
          if (pending) return;
        }
        if (controller.signal.aborted) return;
        if (pending && raw && typeof raw==='object' && 'action' in raw && raw.action==='REVIEW') {
          review = reviewDraft(pending);
        } else if (raw !== undefined) {
          const intent = validateIntent(raw, useMarketStore.getState().contracts, positions);
          if (intent) {
            clearOrder();
            const reply: Message = {id:nextId.current++,role:'assistant',...intent};
            setMessages(previous => [...previous,reply].slice(-40));
            return;
          }
        }
      }
      if (!review) clearOrder();
      const goal = review ? undefined : parseGoal(content);
      const progress = /目标.*(进度|完成|还差|剩余|复盘|怎么样)|离目标|复盘.*目标|还差.*目标/.test(content);
      if (!review && (goal !== undefined || progress)) {
        const state = useAutoTraderStore.getState();
        const today = goalStatus(state.goal, state.config, usePaperStore.getState());
        const reply: Message = {
          id: nextId.current++, role: 'assistant', goal: goal || undefined, expires: dayBounds(Date.now()).end,
          content: goal ? '请核对今日模拟交易目标，确认前不会改变当前计划。'
            : goal === null ? '请同时说明今日盈利目标和亏损上限，金额用 U 表示。例如「今天赚 100U，最多亏 50U，单笔风险 10U」。'
            : !state.goalMode ? '当前为自由交易模式，尚未启用目标交易。'
            : `今日 AI 已实现 **${today.net.toFixed(2)} / ${state.goal.profit} U**，距目标还差 ${Math.max(0, state.goal.profit - today.net).toFixed(2)} U。盈利 ${today.wins} 笔，亏损 ${today.losses} 笔。剩余可用风险 ${today.remaining.toFixed(2)} U。

${today.reason || (state.running ? '目标交易运行中' : '目标交易已停止')}`,
        };
        setMessages(previous => [...previous, reply].slice(-40));
        return;
      }
      const selection = usePositionSelection.getState();
      const explanation = !review && entryExplanation(content, usePaperStore.getState(), selection, language);
      if (explanation) {
        const reply: Message = { id: nextId.current++, role: 'assistant', content: explanation };
        setMessages((previous) => [...previous, reply].slice(-40));
        return;
      }
      let chart: ChartSnapshot | undefined;
      const chartReply = !review && await useChartBridge.getState().run?.(content, controller.signal, (chunk) => {
        if (controller.signal.aborted) return;
        receivedAny = true;
        if (streamMsgId === null) {
          const id = nextId.current++;
          streamMsgId = id;
          setMessages((previous) =>
            [
              ...previous,
              { id, role: 'assistant' as const, content: chunk.content, reasoning: chunk.reasoning, streaming: true },
            ].slice(-40),
          );
        } else {
          const id = streamMsgId;
          setMessages((previous) =>
            previous.map((m) =>
              m.id === id
                ? { ...m, content: chunk.content, reasoning: chunk.reasoning, streaming: true }
                : m,
            ),
          );
        }
      }, (snapshot) => { chart = snapshot; });
      if (controller.signal.aborted) return;
      if (chartReply) {
        if (streamMsgId !== null) {
          const id = streamMsgId;
          setMessages((previous) =>
            previous.map((m) => (m.id === id ? { ...m, content: chartReply, chart, streaming: false } : m)),
          );
        } else {
          const reply: Message = { id: nextId.current++, role: 'assistant', content: chartReply, chart };
          setMessages((previous) => [...previous, reply].slice(-40));
        }
        return;
      }
      const analysis = await review;
      if (controller.signal.aborted) return;
      const snapshot = makeTradeAssistantSnapshot(content);
      if (modelReady) {
        streamMsgId = nextId.current++;
        const id = streamMsgId;
        setMessages((previous) =>
          [...previous, { id, role: 'assistant' as const, content: '', streaming: true }].slice(-40),
        );
        try {
          const finalAnswer = await askDeepSeekAboutTrades(
            conversation.map(({ role, content: c }) => ({ role, content: c })),
            analysis?.context ?? snapshot,
            language,
            controller.signal,
            (chunk) => {
              if (controller.signal.aborted) return;
              receivedAny = true;
              setMessages((previous) =>
                previous.map((m) =>
                  m.id === id
                    ? { ...m, content: chunk.content, reasoning: chunk.reasoning, streaming: true }
                    : m,
                ),
              );
            },
          );
          if (!controller.signal.aborted) {
            setMessages((previous) =>
              previous.map((m) => (m.id === id ? { ...m, content: finalAnswer, streaming: false } : m)),
            );
          }
        } catch {
          if (controller.signal.aborted) return;
          if (receivedAny) {
            setMessages((previous) =>
              previous.map((m) => (m.id === id ? { ...m, streaming: false } : m)),
            );
          } else {
            setStatus('fallback');
            const fallback = analysis?.fallback ?? localTradeAssistantReply(content, snapshot, language);
            setMessages((previous) =>
              previous.map((m) => (m.id === id ? { ...m, content: fallback, streaming: false } : m)),
            );
          }
        }
      } else {
        const answer = localTradeAssistantReply(content, snapshot, language);
        if (!controller.signal.aborted) {
          const reply: Message = { id: nextId.current++, role: 'assistant', content: answer };
          setMessages((previous) => [...previous, reply].slice(-40));
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        if (streamMsgId !== null) {
          setMessages((previous) => previous.filter((m) => m.id !== streamMsgId));
        }
        setStatus('error');
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setWaiting(false);
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(draft);
  }

  if (!visible) return null;

  const voiceBanner = voice.error || voice.interim || (voice.listening ? '正在聆听，说完后自动发送…' : voice.busy ? '正在转写语音…' : '');
  const chartPrompt = translate(CHART_PROMPTS[0], language);
  const quickPrompts = chartActive ? [chartPrompt, ...CHART_PROMPTS.slice(1), ...ACCOUNT_PROMPTS] : ACCOUNT_PROMPTS;

  return createPortal(
    <>
      <div ref={bounds} className="pointer-events-none fixed inset-3" aria-hidden="true" />
      <motion.div
        ref={frame}
        drag
        onDragStart={() => {
          fabDragged.current = true;
        }}
        onDragEnd={() => savePosition(FAB_POSITION_STORAGE_KEY, { left: fabX.get(), top: fabY.get() })}
        dragControls={fabControls}
        dragListener={false}
        dragConstraints={bounds}
        dragMomentum={false}
        dragElastic={0}
        style={{ x: fabX, y: fabY }}
        className="fixed bottom-3 right-3 z-[80]"
      >
        <AnimatePresence>
          {alerts.whisper && (
            <MarketWhisper
              key={alerts.whisper.id}
              x={fabX}
              y={fabY}
              alert={alerts.whisper}
              onPause={alerts.setPaused}
              onMute={() => alerts.setMuted(true)}
              onDismiss={alerts.dismiss}
              onAction={prompt => {
                alerts.dismiss();
                setOpen(true);
                void send(prompt);
              }}
            />
          )}
        </AnimatePresence>

        <button
          type="button"
          title="Toobit AI (按 T 打开) · 拖动调整位置"
          aria-label={open ? '收起交易助手' : '打开交易助手'}
          aria-expanded={open}
          onClick={(event) => {
            if (!event.detail || !fabDragged.current) setOpen(!open);
          }}
          onPointerDown={(event) => {
            fabDragged.current = false;
            if (event.button === 0 && event.isPrimary) fabControls.start(event);
          }}
          className="group relative grid size-14 touch-none cursor-grab place-items-center text-ai drop-shadow-lg active:cursor-grabbing"
        >
          <AssistantOrb level={alerts.whisper?.level} muted={alerts.muted} />
        </button>
      </motion.div>

      <AnimatePresence>
        {open && (
          <motion.section
            ref={dialogRef}
            key="trade-assistant-dialog"
            aria-label="交易助手"
            style={rect}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 6 }}
            transition={{ duration: reducedMotion ? 0.1 : 0.2, ease: [0.22, 1, 0.36, 1] }}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerMove={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onMouseMove={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className={`layout-popover-shadow isolate fixed z-[80] flex flex-col overflow-hidden rounded-2xl border bg-popover text-popover-foreground transition-shadow duration-150 ${
              draggingPanel ? 'border-ai/45 ring-1 ring-ai/20' : 'border-border/90'
            }`}
          >
            {/* 四边隐形缩放把手（双击恢复默认尺寸） */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="拖动左边缘调整宽度"
              onPointerDown={(e) => startResize('left', e)}
              onDoubleClick={() => {
                setPreferredWidth(DEFAULT_WIDTH);
                try { localStorage.setItem(WIDTH_STORAGE_KEY, String(DEFAULT_WIDTH)); } catch { /* ignore */ }
              }}
              className="group/resize absolute inset-y-3 left-0 z-20 w-2 cursor-ew-resize touch-none"
            >
              <span className={`absolute inset-y-8 left-0.5 w-[2px] rounded-full transition-colors ${resizingSide === 'left' ? 'bg-ai' : 'bg-transparent group-hover/resize:bg-ai/50'}`} />
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="拖动右边缘调整宽度"
              onPointerDown={(e) => startResize('right', e)}
              onDoubleClick={() => {
                setPreferredWidth(DEFAULT_WIDTH);
                try { localStorage.setItem(WIDTH_STORAGE_KEY, String(DEFAULT_WIDTH)); } catch { /* ignore */ }
              }}
              className="group/resize absolute inset-y-3 right-0 z-20 w-2 cursor-ew-resize touch-none"
            >
              <span className={`absolute inset-y-8 right-0.5 w-[2px] rounded-full transition-colors ${resizingSide === 'right' ? 'bg-ai' : 'bg-transparent group-hover/resize:bg-ai/50'}`} />
            </div>
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="拖动上边缘调整高度"
              onPointerDown={(e) => startResize('top', e)}
              onDoubleClick={() => {
                setPreferredHeight(DEFAULT_HEIGHT);
                try { localStorage.setItem(HEIGHT_STORAGE_KEY, String(DEFAULT_HEIGHT)); } catch { /* ignore */ }
              }}
              className="group/resize absolute inset-x-3 top-0 z-20 h-2 cursor-ns-resize touch-none"
            >
              <span className={`absolute inset-x-12 top-0.5 h-[2px] rounded-full transition-colors ${resizingSide === 'top' ? 'bg-ai' : 'bg-transparent group-hover/resize:bg-ai/50'}`} />
            </div>
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="拖动下边缘调整高度"
              onPointerDown={(e) => startResize('bottom', e)}
              onDoubleClick={() => {
                setPreferredHeight(DEFAULT_HEIGHT);
                try { localStorage.setItem(HEIGHT_STORAGE_KEY, String(DEFAULT_HEIGHT)); } catch { /* ignore */ }
              }}
              className="group/resize absolute inset-x-3 bottom-0 z-20 h-2 cursor-ns-resize touch-none"
            >
              <span className={`absolute inset-x-12 bottom-0.5 h-[2px] rounded-full transition-colors ${resizingSide === 'bottom' ? 'bg-ai' : 'bg-transparent group-hover/resize:bg-ai/50'}`} />
            </div>

            {/* 极简顶部标题栏：整条栏即可自由拖动，去掉多余标签与丑陋图标 */}
            <header
              onPointerDown={startPanelDrag}
              className="flex h-11 shrink-0 touch-none cursor-grab select-none items-center justify-between border-b border-border/60 px-4 active:cursor-grabbing"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Sparkles className="size-4 shrink-0 text-ai" aria-hidden="true" />
                <span className="text-[13px] font-semibold tracking-tight text-foreground">Toobit AI</span>
                {modelReady && (
                  <span className="truncate text-[11px] text-muted-foreground/70">
                    {modelName === 'deepseek-reasoner' ? 'R1' : 'DeepSeek'}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                {chartActive && messages.length > 0 && (
                  <button
                    type="button"
                    title={chartPrompt}
                    disabled={waiting}
                    onClick={() => void send(chartPrompt)}
                    className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-ai transition-colors hover:bg-ai/10 disabled:opacity-50"
                  >
                    <ChartNoAxesCombined className="size-3.5" />
                    解读主图
                  </button>
                )}
                <button
                  type="button"
                  title={alerts.muted ? '开启 AI 主动盘面提醒' : '暂停 AI 主动盘面提醒'}
                  aria-label={alerts.muted ? '开启 AI 主动盘面提醒' : '暂停 AI 主动盘面提醒'}
                  aria-pressed={!alerts.muted}
                  onClick={() => alerts.setMuted(!alerts.muted)}
                  className={`grid size-7 place-items-center rounded-lg transition-colors hover:bg-secondary ${
                    alerts.muted ? 'text-muted-foreground/55 hover:text-foreground' : 'text-ai'
                  }`}
                >
                  {alerts.muted ? <BellOff className="size-3.5" aria-hidden="true" /> : <Bell className="size-3.5" aria-hidden="true" />}
                </button>
                {messages.length > 0 && (
                  <button
                    type="button"
                    title="清空对话"
                    aria-label="清空对话"
                    onClick={clearConversation}
                    className="grid size-7 place-items-center rounded-lg text-muted-foreground/75 transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  title="关闭 (Esc)"
                  aria-label="收起交易助手"
                  onClick={() => setOpen(false)}
                  className="grid size-7 place-items-center rounded-lg text-muted-foreground/75 transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
            </header>

            {/* 对话主体：开阔呼吸感排版 */}
            <div
              ref={list}
              role="log"
              aria-label="对话记录"
              className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 text-xs"
            >
              {messages.length === 0 ? (
                <div className="flex min-h-full flex-col justify-center gap-4 pb-1">
                  <div className="flex flex-col items-start gap-2">
                    <div className="ai-spark-bloom flex size-9 items-center justify-center rounded-2xl bg-ai/12 text-ai">
                      <Sparkles className="size-4.5" aria-hidden="true" />
                    </div>
                    <div className="ai-card-fade">
                      <h2 className="text-[16px] font-semibold tracking-tight text-foreground">
                        想看哪段行情，或分析持仓？
                      </h2>
                      <p className="mt-1 text-[11.5px] text-muted-foreground">
                        支持自动画线、叠加指标、行情归因与持仓风控诊断
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {quickPrompts.map((prompt, idx) => (
                      <button
                        key={prompt}
                        type="button"
                        style={{ animationDelay: `${50 + idx * 35}ms` }}
                        onClick={() => void send(prompt)}
                        className="ai-card-fade group flex w-full items-center justify-between gap-2 rounded-xl border border-border/70 bg-card/65 px-3 py-2 text-left text-[12px] leading-snug text-foreground/90 transition-colors hover:border-ai/45 hover:bg-secondary/75 hover:text-foreground"
                      >
                        <span className="min-w-0 flex-1">{prompt}</span>
                        <ArrowUp className="size-3.5 shrink-0 rotate-45 text-muted-foreground/45 transition-colors group-hover:text-ai" />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((message, index) =>
                  message.role === 'user' ? (
                    <div key={message.id} className="flex justify-end">
                      <p
                        translate="no"
                        className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-secondary px-3.5 py-2 text-[12.5px] leading-relaxed text-foreground"
                      >
                        {message.content}
                      </p>
                    </div>
                  ) : (
                    <div key={message.id} className="flex items-start gap-2.5">
                      {!message.chart && (
                        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-ai/12 text-ai">
                          <Sparkles className={message.streaming ? 'size-3 animate-pulse' : 'size-3'} />
                        </span>
                      )}
                      <div className="min-w-0 flex-1 space-y-2 text-[12.5px]">
                        {message.order && (
                          <fieldset data-order-card disabled={waiting} className="min-w-0">
                          <QuickOrderCard order={message.order} onEdit={order =>
                            setMessages(prev=>prev.map(m=>m.id===message.id ? {...m,order} : m))} onDone={content =>
                            setMessages(prev => prev.map(m => m.id === message.id
                              ? { ...m, order: undefined, content } : m))}
                          />
                          </fieldset>
                        )}
                        {message.goal && index === messages.length - 1 && (
                          <GoalEditor assistant goal={message.goal} expires={message.expires} onDone={result =>
                            setMessages(prev => prev.map(m => m.id === message.id
                              ? { ...m, goal: undefined, content: result ?? '已取消，未更改自动交易设置。' } : m))}
                          />
                        )}
                        {message.reasoning && (
                          <details
                            open={message.streaming && !message.content}
                            className="rounded-xl border border-border/60 bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground"
                          >
                            <summary className="cursor-pointer select-none font-medium text-muted-foreground/90">
                              {message.streaming && !message.content ? '深度思考中…' : '已思考过程'}
                            </summary>
                            <p translate="no" className="mt-1.5 whitespace-pre-wrap break-words leading-relaxed opacity-85">
                              {message.reasoning}
                            </p>
                          </details>
                        )}
                        {message.chart ? (
                          <ChartReply
                            snapshot={message.chart}
                            content={message.content}
                            question={messages[index - 1]?.content ?? ''}
                          />
                        ) : message.content ? (
                          <AssistantMarkdown content={message.content} streaming={message.streaming} />
                        ) : (
                          <p className="leading-relaxed text-muted-foreground">
                            {message.streaming && !message.reasoning ? '正在思考…' : ''}
                            {message.streaming && (
                              <span
                                aria-hidden="true"
                                className="ml-1 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-ai align-middle"
                              />
                            )}
                          </p>
                        )}
                      </div>
                    </div>
                  ),
                )
              )}

              {waiting && !messages.some((m) => m.streaming) && (
                <div role="status" className="flex items-center gap-2.5 text-muted-foreground">
                  <span className="flex size-5 items-center justify-center rounded-full bg-ai/12 text-ai">
                    <Sparkles className="size-3 animate-pulse" />
                  </span>
                  <span className="text-[11.5px]">正在读取盘面与快照…</span>
                </div>
              )}
              {status === 'intentError' && <p role="status" className="pl-7 text-xs text-warning">
                DeepSeek 意图识别失败，未提交订单。请检查模型配置或重试。
              </p>}
              {status === 'fallback' && (
                <p role="status" className="pl-7 text-[11px] text-muted-foreground">
                  DeepSeek 暂未响应，已切换为本地摘要。
                </p>
              )}
              {status === 'error' && (
                <p role="status" className="pl-7 text-[11px] text-sell">
                  暂时无法读取数据，请重试。
                </p>
              )}
              {status === 'canceled' && (
                <p role="status" className="pl-7 text-[11px] text-muted-foreground">
                  已停止生成
                </p>
              )}
            </div>

            {/* 底部一体式输入舱：语音图标内联在发送按钮左侧，仅聆听/报错时轻巧浮现状态条 */}
            {!waiting && messages.some(m=>m.order) && !messages.at(-1)?.order && (
              <button type="button" className="mx-3 mb-2 rounded-md bg-secondary py-1.5 text-xs"
                onClick={()=>list.current?.querySelector('fieldset[data-order-card]')?.scrollIntoView({block:'nearest'})}>
                返回 {messages.find(m=>m.order)?.order?.symbol} 待确认草案
              </button>
            )}
            {!modelReady && <p className="px-4 pb-1 text-xs text-muted-foreground">对话下单需要在设置中配置并启用 DeepSeek。</p>}
            <form onSubmit={submit} className="shrink-0 px-3 pb-3 pt-1">
              {voiceBanner && (
                <div className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] text-muted-foreground">
                  {voice.listening && <span className="size-1.5 animate-pulse rounded-full bg-sell" />}
                  <span className={voice.error ? 'text-sell' : 'truncate'}>{voiceBanner}</span>
                </div>
              )}
              <div className="flex items-end gap-1.5 rounded-2xl border border-input/85 bg-card/90 p-1.5 pl-3 transition-colors focus-within:border-ai/60 focus-within:ring-2 focus-within:ring-ai/15">
                <textarea
                  ref={input}
                  value={draft}
                  maxLength={1500}
                  rows={2}
                  aria-label="向交易助手提问"
                  placeholder="问行情、画指标，或分析持仓…"
                  onChange={(event) => setDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      void send(draft);
                    }
                  }}
                  className="min-w-0 flex-1 resize-none bg-transparent py-1 text-[12.5px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/65"
                />
                <div className="flex shrink-0 items-center gap-1 pb-0.5">
                  <button
                    type="button"
                    aria-label={voice.listening ? '停止语音输入' : '语音输入'}
                    title={
                      !voice.supported
                        ? '当前浏览器不支持语音输入'
                        : voice.listening
                          ? '点击停止聆听'
                          : '语音输入 (V)'
                    }
                    disabled={waiting || !voice.supported || voice.busy}
                    onClick={voice.toggle}
                    className={`grid size-8 place-items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
                      voice.listening
                        ? 'bg-sell/18 text-sell ring-1 ring-sell/40 hover:bg-sell/25'
                        : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                    }`}
                  >
                    {voice.listening ? <MicOff className="size-4" /> : <Mic className="size-4" />}
                  </button>
                  {waiting ? (
                    <button
                      type="button"
                      aria-label="停止生成"
                      title="停止生成"
                      onClick={stop}
                      className="grid size-8 place-items-center rounded-full bg-secondary text-foreground transition-colors hover:bg-accent"
                    >
                      <Square className="size-3.5 fill-current" aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      aria-label="发送消息"
                      title="发送 (Enter)"
                      disabled={!draft.trim()}
                      className="grid size-8 place-items-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90 disabled:bg-muted disabled:text-muted-foreground/50"
                    >
                      <ArrowUp className="size-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </form>
          </motion.section>
        )}
      </AnimatePresence>
    </>,
    document.body,
  );
}
