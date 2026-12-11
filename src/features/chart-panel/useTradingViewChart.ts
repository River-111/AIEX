import { useCallback, useEffect, useRef, useState } from 'react';
import { useLayoutStore } from '@/shared/layout/layoutStore';
import { useThemeStore } from '@/shared/theme/themeStore';

const WIDGET_TIMEOUT_MS = 8000;
const WAKE_GAP_MS = 45_000;
const INITIAL_RETRY_MS = 30_000;
const MAX_RETRY_MS = 120_000;

function isChartVisible() {
  return !document.hidden && useLayoutStore.getState().activePage === 'terminal';
}

function readChartColors() {
  const style = getComputedStyle(document.documentElement);
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  function color(token: string, fallback: string) {
    const value = style.getPropertyValue(token).trim();
    if (!context || !value) return fallback;
    context.fillStyle = fallback;
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const rgb = context.getImageData(0, 0, 1, 1).data.slice(0, 3);
    return `#${Array.from(rgb, (channel) => channel.toString(16).padStart(2, '0')).join('')}`;
  }

  return {
    background: color('--card', '#131519'),
    border: color('--border', '#22262c'),
    text: color('--muted-foreground', '#848e9c'),
    buy: color('--buy', '#0ecb81'),
    sell: color('--sell', '#f6465d'),
  };
}

export type ChartColors = ReturnType<typeof readChartColors>;

function useChartColors() {
  const { baseL, baseC, baseH, contrast } = useThemeStore((s) => s.tokens);
  const [colors, setColors] = useState(readChartColors);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = readChartColors();
      setColors((current) => Object.values(current).join() === Object.values(next).join() ? current : next);
    }, 360);
    return () => clearTimeout(timer);
  }, [baseL, baseC, baseH, contrast]);

  return colors;
}

function useResumeChart(reload: () => void) {
  useEffect(() => {
    let checkedAt = Date.now();
    let hiddenSince = isChartVisible() ? null : checkedAt;
    let pending = false;
    let lastReloadAt = 0;

    function check(force = false) {
      const now = Date.now();
      // 屏幕休眠时有些浏览器不派发 visibilitychange，定时器停顿也可识别恢复。
      pending ||= force || now - checkedAt >= WAKE_GAP_MS;
      checkedAt = now;
      if (!isChartVisible()) {
        hiddenSince ??= now;
        return;
      }
      pending ||= hiddenSince !== null && now - hiddenSince >= WAKE_GAP_MS;
      hiddenSince = null;
      if (pending && now - lastReloadAt >= 2000) {
        pending = false;
        lastReloadAt = now;
        reload();
      }
    }

    const onVisibility = () => check();
    const onOnline = () => check(true);
    const onPageShow = (event: PageTransitionEvent) => check(event.persisted);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onPageShow);
    const unsubscribe = useLayoutStore.subscribe((state, previous) => {
      if (state.activePage !== previous.activePage) check();
    });
    const timer = setInterval(onVisibility, 10_000);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onPageShow);
      unsubscribe();
      clearInterval(timer);
    };
  }, [reload]);
}

export function useTradingViewChart(symbol: string, interval: string, showDrawingTools: boolean) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onMessageRef = useRef<((event: MessageEvent) => void) | null>(null);
  const nextRetry = useRef(INITIAL_RETRY_MS);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const [reloadNonce, setReloadNonce] = useState(0);
  const colors = useChartColors();
  const reload = useCallback(() => setReloadNonce((nonce) => nonce + 1), []);
  useResumeChart(reload);

  useEffect(() => {
    // 嵌入脚本会接管 iframe 消息，这个监听在首次挂载脚本前注册且跨重连保留。
    const onMessage = (event: MessageEvent) => onMessageRef.current?.(event);
    window.addEventListener('message', onMessage, true);
    return () => window.removeEventListener('message', onMessage, true);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!showDrawingTools || !host) {
      setStatus('loading');
      return;
    }
    setStatus((current) => current === 'fallback' ? current : 'loading');

    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const timeout = setTimeout(fallback, WIDGET_TIMEOUT_MS);

    function retryWhenVisible() {
      if (isChartVisible() && navigator.onLine) reload();
      else retryTimer = setTimeout(retryWhenVisible, nextRetry.current);
    }

    function fallback() {
      clearTimeout(timeout);
      setStatus('fallback');
      if (retryTimer === undefined) {
        retryTimer = setTimeout(retryWhenVisible, nextRetry.current);
        nextRetry.current = Math.min(MAX_RETRY_MS, nextRetry.current * 2);
      }
    }

    function onWidgetMessage(event: MessageEvent) {
      const frame = host?.querySelector('iframe');
      if (!frame?.src || event.source !== frame.contentWindow || event.origin !== new URL(frame.src).origin) return;
      let message = event.data;
      if (typeof message === 'string') {
        try {
          message = JSON.parse(message);
        } catch {
          return;
        }
      }

      // iframe 的 load 也会在错误页触发，仅接受组件自身的加载消息。
      if (message?.name === 'tv-widget-load') {
        clearTimeout(timeout);
        clearTimeout(retryTimer);
        retryTimer = undefined;
        nextRetry.current = INITIAL_RETRY_MS;
        setStatus('ready');
      } else if (message?.name === 'tv-widget-no-data') {
        fallback();
      }
    }

    const container = document.createElement('div');
    container.className = 'tradingview-widget-container h-full w-full';
    const widget = document.createElement('div');
    widget.className = 'tradingview-widget-container__widget h-full w-full';
    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.async = true;
    script.textContent = JSON.stringify({
      autosize: true,
      symbol,
      interval,
      timezone: 'Asia/Shanghai',
      theme: 'dark',
      style: '1',
      locale: 'zh_CN',
      backgroundColor: colors.background,
      gridColor: `${colors.border}8c`,
      allow_symbol_change: false,
      hide_top_toolbar: true,
      hide_legend: false,
      hide_side_toolbar: !showDrawingTools,
      save_image: false,
      calendar: false,
      support_host: 'https://www.tradingview.com',
    });

    script.addEventListener('error', fallback);
    onMessageRef.current = onWidgetMessage;
    container.append(widget, script);
    host.replaceChildren(container);

    return () => {
      clearTimeout(timeout);
      clearTimeout(retryTimer);
      script.removeEventListener('error', fallback);
      onMessageRef.current = null;
      container.remove();
    };
  }, [symbol, interval, showDrawingTools, colors, reload, reloadNonce]);

  return { hostRef, colors, status, reload };
}
