import { usePositionSelection } from '@/shared/paper-engine/positionSelection';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Clock,
  ChartCandlestick,
  Flag,
  LocateFixed,
  Minus,
  Newspaper,
  Plus,
  PlusCircle,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useMarketStore } from '@/shared/binance/marketStore';
import type { SymbolCode } from '@/shared/binance/types';
import { cn, formatPrice, formatSignedUsd } from '@/shared/lib/cn';
import {
  calcPositionMetrics,
  type OrderSide,
  type OrderSource,
  type Position,
  type TradeRecord,
} from '@/shared/paper-engine/paperStore';
import { TradeReplayModal } from './TradeReplayModal';
import { AiEntryDetails } from './AiEntryDetails';

interface TradeFlow {
  id: string;
  positionId?: string;
  symbol: SymbolCode;
  side: OrderSide;
  source: OrderSource;
  openRecords: TradeRecord[];
  partialCloseRecords: TradeRecord[];
  closeRecord?: TradeRecord;
  activePosition?: Position;
  strategyTag?: string;
  triggerText?: string;
  takeProfit?: number;
  stopLoss?: number;
  leverage?: number;
  latestTimestamp: number;
}

type NodeTone = 'ai' | 'buy' | 'sell' | 'warning' | 'neutral';
type EdgeStyle = 'solid' | 'dashed' | 'live';

interface GraphNode {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'trigger' | 'open' | 'addon' | 'tp' | 'sl' | 'close' | 'live' | 'pending';
  badge: string;
  title: string;
  unit?: string;
  subtitle?: string;
  meta?: string;
  time?: string;
  tone: NodeTone;
  dimmed?: boolean;
  pulsing?: boolean;
  tooltip?: string;
  aiOpening?: TradeRecord;
  hasInput: boolean;
  hasOutput: boolean;
}

interface GraphEdge {
  id: string;
  from: string;
  to: string;
  tone: NodeTone;
  style: EdgeStyle;
  label?: string;
}

const NODE_W = 212;
const TRIGGER_W = 248;
const NODE_H = 104;
const COL_GAP = 64;
const ROW_GAP = 22;
const PAD_X = 28;
const PAD_Y = 24;

/** 根据资讯标题中英文字符宽度动态估算折行后的节点高度，确保完整展示不截断 */
function estimateTriggerHeight(title: string): number {
  let visualWidth = 0;
  for (const ch of title) {
    visualWidth += ch.charCodeAt(0) > 127 ? 11.5 : 6.6;
  }
  const usableW = TRIGGER_W - 22;
  const lines = Math.max(2, Math.ceil(visualWidth / usableW));
  return Math.max(NODE_H, 54 + lines * 16);
}

function parseNote(note?: string, triggerTitle?: string): { tag?: string; text?: string } {
  if (note) {
    const match = note.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (match) {
      return {
        tag: match[1].trim(),
        text: (triggerTitle || match[2]).trim() || undefined,
      };
    }
  }
  if (triggerTitle) {
    return { text: triggerTitle };
  }
  if (note) {
    return { text: note };
  }
  return {};
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
}

const historyIndexTime = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function formatDuration(startMs: number, endMs: number): string {
  const sec = Math.max(0, Math.floor((endMs - startMs) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return `${min}m ${remSec}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

function buildTradeFlows(tradeHistory: TradeRecord[], activePositions: Position[]): TradeFlow[] {
  const chronological = [...tradeHistory].reverse();
  const flows: TradeFlow[] = [];
  const openByPosId = new Map<string, TradeFlow>();
  const openByKey = new Map<string, TradeFlow[]>();

  for (const rec of chronological) {
    const side: OrderSide = rec.action.includes('LONG') ? 'LONG' : 'SHORT';
    const isOpen = rec.action === 'OPEN_LONG' || rec.action === 'OPEN_SHORT';
    const isPartialClose =
      rec.action === 'PARTIAL_CLOSE_LONG' || rec.action === 'PARTIAL_CLOSE_SHORT';
    const key = `${rec.symbol}:${side}`;

    if (isPartialClose) {
      const targetFlow =
        (rec.positionId ? openByPosId.get(rec.positionId) : undefined) ??
        openByKey.get(key)?.[openByKey.get(key)!.length - 1];
      if (targetFlow) {
        targetFlow.partialCloseRecords.push(rec);
        targetFlow.stopLoss = rec.stopLoss ?? targetFlow.stopLoss;
        targetFlow.latestTimestamp = rec.timestamp;
      }
      continue;
    }

    if (isOpen) {
      if (rec.positionId && openByPosId.has(rec.positionId)) {
        const existing = openByPosId.get(rec.positionId)!;
        existing.openRecords.push(rec);
        existing.takeProfit = rec.takeProfit ?? existing.takeProfit;
        existing.stopLoss = rec.stopLoss ?? existing.stopLoss;
        existing.leverage = rec.leverage ?? existing.leverage;
        existing.latestTimestamp = rec.timestamp;
        continue;
      }

      const parsed = parseNote(rec.note, rec.triggerTitle);
      const flow: TradeFlow = {
        id: rec.positionId ? `${rec.positionId}-${rec.id}` : rec.id,
        positionId: rec.positionId,
        symbol: rec.symbol,
        side,
        source: rec.source,
        openRecords: [rec],
        partialCloseRecords: [],
        strategyTag: parsed.tag,
        triggerText: parsed.text,
        takeProfit: rec.takeProfit,
        stopLoss: rec.stopLoss,
        leverage: rec.leverage,
        latestTimestamp: rec.timestamp,
      };

      flows.push(flow);
      if (rec.positionId) {
        openByPosId.set(rec.positionId, flow);
      }
      const bucket = openByKey.get(key) ?? [];
      bucket.push(flow);
      openByKey.set(key, bucket);
    } else {
      let matched: TradeFlow | undefined;
      if (rec.positionId && openByPosId.has(rec.positionId)) {
        matched = openByPosId.get(rec.positionId);
        openByPosId.delete(rec.positionId);
        const bucket = openByKey.get(key);
        if (bucket && matched) {
          const idx = bucket.indexOf(matched);
          if (idx >= 0) bucket.splice(idx, 1);
        }
      } else {
        const bucket = openByKey.get(key);
        if (bucket && bucket.length > 0) {
          matched = bucket.pop();
          if (matched?.positionId) {
            openByPosId.delete(matched.positionId);
          }
        }
      }

      if (matched) {
        matched.closeRecord = rec;
        matched.takeProfit = matched.takeProfit ?? rec.takeProfit;
        matched.stopLoss = rec.stopLoss ?? matched.stopLoss;
        matched.leverage = matched.leverage ?? rec.leverage;
        if (!matched.triggerText && rec.triggerTitle) {
          matched.triggerText = rec.triggerTitle;
        }
        matched.latestTimestamp = rec.timestamp;
      } else {
        const parsed = parseNote(undefined, rec.triggerTitle);
        flows.push({
          id: rec.id,
          positionId: rec.positionId,
          symbol: rec.symbol,
          side,
          source: rec.source,
          openRecords: [],
          partialCloseRecords: [],
          closeRecord: rec,
          triggerText: parsed.text,
          takeProfit: rec.takeProfit,
          stopLoss: rec.stopLoss,
          leverage: rec.leverage,
          latestTimestamp: rec.timestamp,
        });
      }
    }
  }

  for (const flow of flows) {
    if (!flow.closeRecord) {
      const active =
        (flow.positionId ? activePositions.find((p) => p.id === flow.positionId) : undefined) ??
        activePositions.find((p) => p.symbol === flow.symbol && p.side === flow.side);

      if (active) {
        flow.activePosition = active;
        flow.takeProfit = flow.takeProfit ?? active.takeProfit;
        flow.stopLoss = active.stopLoss ?? flow.stopLoss;
        flow.leverage = flow.leverage ?? active.leverage;
      }
    }
  }

  return flows.sort((a, b) => b.latestTimestamp - a.latestTimestamp);
}

type CloseOutcome = 'TP' | 'SL' | 'LIQ' | 'AI_CLOSE' | 'MANUAL_CLOSE';

function classifyCloseOutcome(note?: string): { kind: CloseOutcome; label: string } {
  if (!note) return { kind: 'MANUAL_CLOSE', label: '手动平仓' };
  if (note.includes('保本') || note.includes('(BE)')) return { kind: 'AI_CLOSE', label: '🛡️ 保本平仓' };
  if (note.includes('止盈') || note.includes('TP')) return { kind: 'TP', label: '止盈触发' };
  if (note.includes('止损') || note.includes('SL')) return { kind: 'SL', label: '止损触发' };
  if (note.includes('强平')) return { kind: 'LIQ', label: '模拟强平' };
  if (note.includes('AI') || note.includes('自动') || note.includes('避险')) {
    return { kind: 'AI_CLOSE', label: note };
  }
  return { kind: 'MANUAL_CLOSE', label: note };
}

/**
 * 严格根据该笔交易真实发生的事件动态生成节点与连线：
 * - 有快讯/AI策略触发时才渲染「消息/信号」节点；纯手动下单直接从「开仓」起步
 * - 发生多次加仓时依次串联实际「加仓」节点
 * - 仅当设置了 TP/SL 时才分叉出对应的风控分支，并明确标出「已触发 / 监控中 / 未触发」
 * - 实际平仓（止盈/止损/手动/AI避险/强平）或「实时持仓中」作为终点分支
 */
function buildGraph(
  flow: TradeFlow,
  livePrice?: number
): { nodes: GraphNode[]; edges: GraphEdge[]; width: number; height: number } {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];

  const isLong = flow.side === 'LONG';
  const sideTone: NodeTone = isLong ? 'buy' : 'sell';
  const closeRec = flow.closeRecord;
  const outcome = closeRec?.managementAction === 'EXIT'
    ? { kind: 'AI_CLOSE', label: '反转平仓' } : closeRec ? classifyCloseOutcome(closeRec.note) : null;

  // 1. 构建终点分支列表（只放真实存在或实际发生的节点）
  interface BranchSpec {
    id: string;
    kind: GraphNode['kind'];
    badge: string;
    title: string;
    unit?: string;
    subtitle?: string;
    meta?: string;
    time?: string;
    tone: NodeTone;
    dimmed?: boolean;
    pulsing?: boolean;
    tooltip?: string;
    edgeStyle: EdgeStyle;
    edgeLabel?: string;
  }

  const branches: BranchSpec[] = [];

  if (flow.takeProfit) {
    const tpFired = outcome?.kind === 'TP' && !!closeRec;
    const isWatching = !closeRec && !!flow.activePosition;
    const distPct =
      isWatching && livePrice && livePrice > 0
        ? (((flow.takeProfit - livePrice) / livePrice) * 100 * (isLong ? 1 : -1)).toFixed(2)
        : undefined;

    branches.push({
      id: 'branch-tp',
      kind: 'tp',
      badge: tpFired ? '止盈 · 已触发' : isWatching ? '止盈 · 监控中' : '止盈 · 未触发',
      title: formatPrice(flow.takeProfit, flow.symbol),
      unit: 'USDT',
      subtitle:
        tpFired && closeRec?.realizedPnl !== undefined
          ? `结算 ${formatSignedUsd(closeRec.realizedPnl)} USDT`
          : distPct !== undefined
            ? `距当前价 ${Number(distPct) >= 0 ? '+' : ''}${distPct}%`
            : '预设止盈价',
      meta: tpFired && closeRec ? `成交价 ${formatPrice(closeRec.price, flow.symbol)}` : undefined,
      time: tpFired && closeRec ? formatTime(closeRec.timestamp) : undefined,
      tone: 'buy',
      dimmed: !tpFired && !isWatching,
      pulsing: isWatching,
      edgeStyle: tpFired ? 'solid' : isWatching ? 'live' : 'dashed',
      edgeLabel: tpFired ? 'TP 命中' : isWatching ? '监控 TP' : '未命中',
    });
  }

  // 若平仓不是由 TP/SL 触发，则增加实际平仓分支（手动平仓 / AI 避险 / 强平）
  if (closeRec && outcome && outcome.kind !== 'TP' && outcome.kind !== 'SL') {
    const isProfit = (closeRec.realizedPnl ?? 0) >= 0;
    const closeTone: NodeTone =
      outcome.kind === 'LIQ'
        ? 'warning'
        : outcome.kind === 'AI_CLOSE'
          ? 'ai'
          : isProfit
            ? 'buy'
            : 'sell';

    branches.push({
      id: 'branch-close',
      kind: 'close',
      badge: outcome.label,
      title: formatPrice(closeRec.price, flow.symbol),
      unit: 'USDT',
      subtitle:
        closeRec.realizedPnl !== undefined
          ? `结算 ${formatSignedUsd(closeRec.realizedPnl)} USDT`
          : '已平仓结算',
      meta: `平仓数量 ${Number(closeRec.size.toFixed(6))}`,
      time: formatTime(closeRec.timestamp),
      tone: closeTone,
      tooltip: closeRec.note,
      edgeStyle: 'solid',
      edgeLabel: outcome.kind === 'LIQ' ? '强平' : '平仓',
    });
  }

  // 若仍在持仓中，增加实时持仓节点
  if (!closeRec && flow.activePosition) {
    const mark = livePrice && livePrice > 0 ? livePrice : flow.activePosition.entryPrice;
    const { unrealizedPnl, roePercent } = calcPositionMetrics(flow.activePosition, mark);
    const isProfit = unrealizedPnl >= 0;
    branches.push({
      id: 'branch-live',
      kind: 'live',
      badge: '持仓中 · 实时',
      title: formatPrice(mark, flow.symbol),
      unit: 'USDT',
      subtitle: `浮盈 ${formatSignedUsd(unrealizedPnl)} USDT (${isProfit ? '+' : ''}${roePercent.toFixed(2)}%)`,
      meta: `保证金 ${flow.activePosition.margin.toFixed(2)} USDT`,
      tone: isProfit ? 'buy' : 'sell',
      pulsing: true,
      edgeStyle: 'live',
      edgeLabel: '持仓中',
    });
  }

  if (flow.stopLoss) {
    const slFired = outcome?.kind === 'SL' && !!closeRec;
    const isWatching = !closeRec && !!flow.activePosition;
    const distPct =
      isWatching && livePrice && livePrice > 0
        ? (((flow.stopLoss - livePrice) / livePrice) * 100 * (isLong ? 1 : -1)).toFixed(2)
        : undefined;

    branches.push({
      id: 'branch-sl',
      kind: 'sl',
      badge: slFired ? '止损 · 已触发' : isWatching ? '止损 · 监控中' : '止损 · 未触发',
      title: formatPrice(flow.stopLoss, flow.symbol),
      unit: 'USDT',
      subtitle:
        slFired && closeRec?.realizedPnl !== undefined
          ? `结算 ${formatSignedUsd(closeRec.realizedPnl)} USDT`
          : distPct !== undefined
            ? `距当前价 ${Number(distPct) >= 0 ? '+' : ''}${distPct}%`
            : '预设止损价',
      meta: slFired && closeRec ? `成交价 ${formatPrice(closeRec.price, flow.symbol)}` : undefined,
      time: slFired && closeRec ? formatTime(closeRec.timestamp) : undefined,
      tone: 'sell',
      dimmed: !slFired && !isWatching,
      pulsing: isWatching,
      edgeStyle: slFired ? 'solid' : isWatching ? 'live' : 'dashed',
      edgeLabel: slFired ? 'SL 命中' : isWatching ? '监控 SL' : '未命中',
    });
  }

  if (branches.length === 0) {
    branches.push({
      id: 'branch-pending',
      kind: 'pending',
      badge: '无后续记录',
      title: '未配对平仓',
      subtitle: '可能尚未平仓或已超出 50 条流水',
      tone: 'neutral',
      dimmed: true,
      edgeStyle: 'dashed',
    });
  }

  // 2. 计算垂直中心线（同时考虑资讯触发节点的动态折行高度与终点分支总高）
  const hasTriggerNode = flow.source === 'AI_AGENT' || Boolean(flow.triggerText || flow.strategyTag);
  const triggerTitle = flow.triggerText ?? 'AI 策略信号触发';
  const triggerH = hasTriggerNode ? estimateTriggerHeight(triggerTitle) : NODE_H;

  const branchCount = branches.length;
  const totalBranchH = branchCount * NODE_H + (branchCount - 1) * ROW_GAP;
  const canvasH = Math.max(NODE_H + PAD_Y * 2, triggerH + PAD_Y * 2, totalBranchH + PAD_Y * 2);
  const centerY = (canvasH - NODE_H) / 2;

  let cursorX = PAD_X;
  let prevNodeId: string | null = null;

  // 3. 触发源节点（仅 AI 策略或携带快讯/备注时生成，高度随文案自动撑开并居中对齐）
  if (hasTriggerNode) {
    const triggerId = 'node-trigger';
    nodes.push({
      id: triggerId,
      x: cursorX,
      y: (canvasH - triggerH) / 2,
      w: TRIGGER_W,
      h: triggerH,
      kind: 'trigger',
      badge: flow.strategyTag ?? (flow.source === 'AI_AGENT' ? 'AI 情报触发' : '交易备注'),
      title: triggerTitle,
      meta: flow.source === 'AI_AGENT' ? 'AI 自动/辅助决策' : '手动下单',
      time: flow.openRecords[0] ? formatTime(flow.openRecords[0].timestamp) : undefined,
      tone: flow.source === 'AI_AGENT' ? 'ai' : 'neutral',
      tooltip: flow.triggerText,
      hasInput: false,
      hasOutput: true,
    });
    prevNodeId = triggerId;
    cursorX += TRIGGER_W + COL_GAP;
  }

  // 4. 实际开仓 & 加仓节点
  if (flow.openRecords.length > 0) {
    flow.openRecords.forEach((rec, idx) => {
      const nodeId = idx === 0 ? 'node-open' : `node-addon-${idx}`;
      const isAddon = idx > 0;
      const isLimitFilled = rec.note?.includes('限价触发');
      const leverage = rec.leverage ?? (flow.openRecords.length === 1 ? flow.leverage : undefined);

      nodes.push({
        id: nodeId,
        x: cursorX,
        y: centerY,
        w: NODE_W,
        h: NODE_H,
        kind: isAddon ? 'addon' : 'open',
        badge: isAddon
          ? `第 ${idx + 1} 次加仓`
          : `${isLimitFilled ? '限价成交 · ' : ''}${isLong ? '开多' : '开空'}${leverage ? ` ${leverage}x` : ''}`,
        title: formatPrice(rec.price, flow.symbol),
        unit: 'USDT',
        subtitle: `数量 ${Number(rec.size.toFixed(6))} ${flow.symbol.replace('USDT', '')}`,
        meta: rec.source === 'AI_AGENT' ? 'AI 执行' : '手动执行',
        aiOpening: rec.source === 'AI_AGENT' ? rec : undefined,
        time: formatTime(rec.timestamp),
        tone: sideTone,
        hasInput: prevNodeId !== null,
        hasOutput: true,
      });

      if (prevNodeId) {
        edges.push({
          id: `edge-${prevNodeId}-${nodeId}`,
          from: prevNodeId,
          to: nodeId,
          tone: isAddon ? sideTone : flow.source === 'AI_AGENT' ? 'ai' : sideTone,
          style: 'solid',
          label: isAddon ? '加仓' : '执行开仓',
        });
      }

      prevNodeId = nodeId;
      cursorX += NODE_W + COL_GAP;
    });
  } else {
    const legacyId = 'node-legacy-open';
    nodes.push({
      id: legacyId,
      x: cursorX,
      y: centerY,
      w: NODE_W,
      h: NODE_H,
      kind: 'open',
      badge: `${isLong ? '多单' : '空单'} · 早期开仓`,
      title: '开仓流水已归档',
      subtitle: '仅保留平仓结算记录',
      tone: 'neutral',
      dimmed: true,
      hasInput: prevNodeId !== null,
      hasOutput: true,
    });
    if (prevNodeId) {
      edges.push({
        id: `edge-${prevNodeId}-${legacyId}`,
        from: prevNodeId,
        to: legacyId,
        tone: 'neutral',
        style: 'dashed',
      });
    }
    prevNodeId = legacyId;
    cursorX += NODE_W + COL_GAP;
  }

  // 4.5 分批成交。转弱减仓不触发保本。
  flow.partialCloseRecords.forEach((rec, idx) => {
    const partialId = `node-partial-${idx}`;
    const reduced = rec.managementAction === 'REDUCE';
    const tone = reduced ? 'ai' : 'buy';
    nodes.push({
      id: partialId,
      x: cursorX,
      y: centerY,
      w: NODE_W,
      h: NODE_H,
      kind: 'tp',
      badge: reduced ? '转弱减仓' : '🛡️ 落袋 50% · 已保本',
      title: formatPrice(rec.price, flow.symbol),
      unit: 'USDT',
      subtitle:
        rec.realizedPnl !== undefined
          ? `已实现 ${formatSignedUsd(rec.realizedPnl)} USDT`
          : `落袋 ${Number(rec.size.toFixed(6))}`,
      meta: reduced ? `减仓 ${rec.size} · 止损不变`
        : rec.stopLoss ? `剩余止损已移至 ${formatPrice(rec.stopLoss, flow.symbol)}` : '剩余仓位已保本',
      time: formatTime(rec.timestamp),
      tone,
      tooltip: rec.note,
      hasInput: prevNodeId !== null,
      hasOutput: true,
    });

    if (prevNodeId) {
      edges.push({
        id: `edge-${prevNodeId}-${partialId}`,
        from: prevNodeId,
        to: partialId,
        tone,
        style: 'solid',
        label: reduced ? '转弱减仓' : '1R 落袋',
      });
    }

    prevNodeId = partialId;
    cursorX += NODE_W + COL_GAP;
  });

  // 5. 放置终点分支节点与贝塞尔连线
  const startBranchY = (canvasH - totalBranchH) / 2;
  branches.forEach((b, idx) => {
    const y = startBranchY + idx * (NODE_H + ROW_GAP);
    nodes.push({
      id: b.id,
      x: cursorX,
      y,
      w: NODE_W,
      h: NODE_H,
      kind: b.kind,
      badge: b.badge,
      title: b.title,
      unit: b.unit,
      subtitle: b.subtitle,
      meta: b.meta,
      time: b.time,
      tone: b.tone,
      dimmed: b.dimmed,
      pulsing: b.pulsing,
      tooltip: b.tooltip,
      hasInput: true,
      hasOutput: false,
    });

    if (prevNodeId) {
      edges.push({
        id: `edge-${prevNodeId}-${b.id}`,
        from: prevNodeId,
        to: b.id,
        tone: b.dimmed ? 'neutral' : b.tone,
        style: b.edgeStyle,
        label: b.edgeLabel,
      });
    }
  });

  const canvasW = cursorX + NODE_W + PAD_X;
  return { nodes, edges, width: canvasW, height: canvasH };
}

function edgeStrokeVar(tone: NodeTone): string {
  switch (tone) {
    case 'buy':
      return 'var(--buy)';
    case 'sell':
      return 'var(--sell)';
    case 'ai':
      return 'var(--ai)';
    case 'warning':
      return 'var(--warning)';
    default:
      return 'var(--muted-foreground)';
  }
}

function nodeToneClasses(tone: NodeTone, dimmed?: boolean): string {
  if (dimmed) {
    return 'border-border/70 bg-card/55 opacity-60';
  }
  switch (tone) {
    case 'buy':
      return 'border-buy/45 bg-card shadow-[0_0_0_1px_color-mix(in_oklab,var(--buy)_18%,transparent)]';
    case 'sell':
      return 'border-sell/45 bg-card shadow-[0_0_0_1px_color-mix(in_oklab,var(--sell)_18%,transparent)]';
    case 'ai':
      return 'border-ai/45 bg-card shadow-[0_0_0_1px_color-mix(in_oklab,var(--ai)_20%,transparent)]';
    case 'warning':
      return 'border-warning/45 bg-card shadow-[0_0_0_1px_color-mix(in_oklab,var(--warning)_18%,transparent)]';
    default:
      return 'border-border bg-card';
  }
}

function badgeToneClasses(tone: NodeTone, dimmed?: boolean): string {
  if (dimmed) return 'bg-secondary text-muted-foreground';
  switch (tone) {
    case 'buy':
      return 'bg-buy/15 text-buy';
    case 'sell':
      return 'bg-sell/15 text-sell';
    case 'ai':
      return 'bg-ai/20 text-ai';
    case 'warning':
      return 'bg-warning/20 text-warning';
    default:
      return 'bg-secondary text-foreground/85';
  }
}

function renderNodeIcon(kind: GraphNode['kind'], tone: NodeTone) {
  const cls = cn(
    'h-3 w-3 shrink-0',
    tone === 'buy' && 'text-buy',
    tone === 'sell' && 'text-sell',
    tone === 'ai' && 'text-ai',
    tone === 'warning' && 'text-warning',
    tone === 'neutral' && 'text-muted-foreground'
  );
  switch (kind) {
    case 'trigger':
      return <Newspaper className={cls} />;
    case 'open':
      return tone === 'sell' ? <ArrowDownRight className={cls} /> : <ArrowUpRight className={cls} />;
    case 'addon':
      return <PlusCircle className={cls} />;
    case 'tp':
      return <ShieldCheck className={cls} />;
    case 'sl':
      return <ShieldAlert className={cls} />;
    case 'close':
      return tone === 'warning' ? <AlertTriangle className={cls} /> : <CheckCircle2 className={cls} />;
    case 'live':
      return <Clock className={cls} />;
    default:
      return <Flag className={cls} />;
  }
}

interface TradeHistoryFlowProps {
  tradeHistory: TradeRecord[];
  positions: Position[];
}

export const TradeHistoryFlow = memo(function TradeHistoryFlow({
  tradeHistory,
  positions,
}: TradeHistoryFlowProps) {
  const flows = useMemo(
    () => buildTradeFlows(tradeHistory, positions),
    [tradeHistory, positions]
  );

  const [selectedFlowId, setSelectedFlowId] = useState<string | null>(null);
  const [replayOpen, setReplayOpen] = useState(false);
  const [aiOpening, setAiOpening] = useState<TradeRecord | null>(null);
  const [zoomDisplay, setZoomDisplay] = useState(100);
  const [isDragging, setIsDragging] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const viewFrame = useRef<number | null>(null);
  // 视图变化合并到下一帧，避免触控板事件重复写入布局。
  const viewRef = useRef({ x: 0, y: 0, scale: 1 });
  const graphSizeRef = useRef({ width: 0, height: 0 });
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
  }>({
    active: false,
    pointerId: -1,
    startClientX: 0,
    startClientY: 0,
    originX: 0,
    originY: 0,
  });

  useEffect(() => {
    if (flows.length === 0) {
      setSelectedFlowId(null);
      return;
    }
    if (!selectedFlowId || !flows.some((f) => f.id === selectedFlowId)) {
      setSelectedFlowId(flows[0].id);
    }
  }, [flows, selectedFlowId]);

  const activeFlow = flows.find((f) => f.id === selectedFlowId) ?? flows[0] ?? null;

  // 仅当当前链路处于「持仓中」时订阅该币种每秒 1 次的 markPrice；已平仓历史单 0 次行情重渲染
  const activeLiveSymbol = activeFlow?.activePosition ? activeFlow.symbol : null;
  const livePrice = useMarketStore((s) =>
    activeLiveSymbol ? s.tickers[activeLiveSymbol]?.markPrice ?? s.tickers[activeLiveSymbol]?.lastPrice : undefined
  );

  const graph = useMemo(
    () => (activeFlow ? buildGraph(activeFlow, livePrice) : null),
    [activeFlow, livePrice]
  );

  if (graph) {
    graphSizeRef.current = { width: graph.width, height: graph.height };
  }

  const updateViewport = useCallback(() => {
    if (viewFrame.current !== null) return;
    viewFrame.current = requestAnimationFrame(() => {
      viewFrame.current = null;
      const { x, y, scale } = viewRef.current;
      const pixelRatio = window.devicePixelRatio || 1;
      const left = Math.round(x * pixelRatio) / pixelRatio;
      const top = Math.round(y * pixelRatio) / pixelRatio;

      if (stageRef.current && contentRef.current) {
        stageRef.current.style.left = `${left}px`;
        stageRef.current.style.top = `${top}px`;
        contentRef.current.style.zoom = String(scale);
      }
      if (viewportRef.current) {
        const gridStep = 18 * scale;
        viewportRef.current.style.backgroundSize = `${gridStep}px ${gridStep}px`;
        viewportRef.current.style.backgroundPosition = `${left}px ${top}px`;
      }
      setZoomDisplay(Math.round(scale * 100));
    });
  }, []);

  useEffect(() => () => {
    if (viewFrame.current !== null) cancelAnimationFrame(viewFrame.current);
    viewFrame.current = null;
  }, []);

  // 不依赖 graph 引用：行情更新时绝不会重触发居中，避免视图自动回中与拖拽闪跳
  const resetView = useCallback(() => {
    const { width, height } = graphSizeRef.current;
    if (!viewportRef.current || width <= 0 || height <= 0) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const fitScale = Math.min(
      1,
      Math.max(0.65, Math.min((rect.width - 24) / width, (rect.height - 20) / height))
    );
    const x = Math.round((rect.width - width * fitScale) / 2);
    const y = Math.round((rect.height - height * fitScale) / 2);
    viewRef.current = { x, y, scale: fitScale };
    updateViewport();
  }, [updateViewport]);

  // 仅在切换左侧交易链路（activeFlowId 变化）时自动居中一次
  const activeFlowId = activeFlow?.id ?? null;
  useEffect(() => {
    if (!activeFlowId) return;
    resetView();
  }, [activeFlowId, resetView]);

  const zoomAt = useCallback(
    (nextScaleRaw: number, anchorX?: number, anchorY?: number) => {
      const nextScale = Math.min(1.6, Math.max(0.55, nextScaleRaw));
      const { x, y, scale } = viewRef.current;
      const rect = viewportRef.current?.getBoundingClientRect();
      const cx = anchorX ?? (rect ? rect.width / 2 : 0);
      const cy = anchorY ?? (rect ? rect.height / 2 : 0);
      const ratio = nextScale / scale;
      viewRef.current = {
        x: cx - (cx - x) * ratio,
        y: cy - (cy - y) * ratio,
        scale: nextScale,
      };
      updateViewport();
    },
    [updateViewport]
  );

  // Figma 同款触控板/滚轮手势：
  // - 双指上下左右滑动 -> 平移画布（同时拦截浏览器左右返回手势）
  // - 双指捏合 (ctrlKey) 或 ⌘/Ctrl + 滚轮 -> 按实际幅度平滑缩放
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect();
        const clamped = Math.max(-40, Math.min(40, e.deltaY));
        const factor = Math.exp(-clamped * 0.0045);
        zoomAt(viewRef.current.scale * factor, e.clientX - rect.left, e.clientY - rect.top);
      } else {
        viewRef.current.x -= e.deltaX;
        viewRef.current.y -= e.deltaY;
        updateViewport();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, updateViewport, activeFlowId]);

  if (flows.length === 0 || !activeFlow || !graph) {
    return (
      <div className="flex h-full min-h-[160px] items-center justify-center text-xs text-muted-foreground/80">
        暂无历史成交流水 · 开仓或触发 AI 策略后将自动生成交易节点图
      </div>
    );
  }

  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const firstOpenTs = activeFlow.openRecords[0]?.timestamp;
  const closeTs = activeFlow.closeRecord?.timestamp;

  return (
    <div className="flex h-full min-h-[210px] w-full overflow-hidden font-tabular">
      {/* 左侧紧凑交易索引：点击切换右侧画布 */}
      <aside className="flex w-[210px] shrink-0 flex-col border-r border-border bg-muted/20">
        <div className="flex items-center justify-between border-b border-border px-2.5 py-1.5 text-[10px] text-muted-foreground">
          <span>交易链路 ({flows.length})</span>
          <span>点击查看节点图</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-border/60">
          {flows.map((flow) => {
            const isSelected = flow.id === activeFlow.id;
            const isLong = flow.side === 'LONG';
            const closeRec = flow.closeRecord;
            const net = flow.partialCloseRecords.reduce((sum, r) => sum + (r.realizedPnl ?? 0), closeRec?.realizedPnl ?? 0);
            const isProfit = net >= 0;

            return (
              <button
                key={flow.id}
                type="button"
                onClick={() => setSelectedFlowId(flow.id)}
                className={cn(
                  'flex w-full flex-col gap-1 px-2.5 py-2 text-left transition-colors cursor-pointer',
                  isSelected ? 'bg-secondary/80' : 'hover:bg-muted/50'
                )}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1 text-[11px]">
                    <span
                      className={cn(
                        'rounded px-1 py-0.5 text-[9px] font-semibold',
                        isLong ? 'bg-buy/15 text-buy' : 'bg-sell/15 text-sell'
                      )}
                    >
                      {isLong ? '多' : '空'}
                    </span>
                    <span className="font-semibold text-foreground">{flow.symbol.replace('USDT', '')}</span>
                    {flow.source === 'AI_AGENT' ? (
                      <Bot className="h-3 w-3 text-ai" />
                    ) : (
                      <User className="h-3 w-3 text-muted-foreground" />
                    )}
                  </div>
                  {closeRec && closeRec.realizedPnl !== undefined ? (
                    <span
                      className={cn(
                        'text-[10px] font-semibold',
                        isProfit ? 'text-buy' : 'text-sell'
                      )}
                    >
                      {formatSignedUsd(net)}
                    </span>
                  ) : flow.activePosition ? (
                    <span className="inline-flex items-center gap-1 text-[9px] text-ai">
                      <span className="h-1.5 w-1.5 rounded-full bg-ai animate-pulse" />
                      持仓中
                    </span>
                  ) : (
                    <span className="text-[9px] text-muted-foreground">--</span>
                  )}
                </div>

                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span className="truncate max-w-[125px]">
                    {flow.triggerText ?? (flow.source === 'AI_AGENT' ? 'AI 策略' : '手动开仓')}
                  </span>
                  <span className="shrink-0 whitespace-nowrap">{historyIndexTime.format(flow.latestTimestamp)}</span>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* 右侧交互式节点画布（点阵底 + SVG 贝塞尔连线 + 端口节点） */}
      <div className="relative flex min-w-0 flex-1 flex-col bg-background/70">
        {/* 画布顶部状态浮条 */}
        <div className="flex items-center justify-between border-b border-border/70 bg-card/60 px-3 py-1.5 text-[11px]">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-foreground">{activeFlow.symbol}</span>
            <span
              className={cn(
                'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                activeFlow.side === 'LONG' ? 'bg-buy/15 text-buy' : 'bg-sell/15 text-sell'
              )}
            >
              {activeFlow.side === 'LONG' ? '做多' : '做空'}
              {activeFlow.leverage ? ` ${activeFlow.leverage}x` : ''}
            </span>
            <span className="text-[10px] text-muted-foreground">
              {graph.nodes.length} 个节点 · {graph.edges.length} 条连线
            </span>
            {firstOpenTs && closeTs && (
              <span className="text-[10px] text-muted-foreground">
                · 持仓时长 {formatDuration(firstOpenTs, closeTs)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <button
              type="button"
              onClick={() => setReplayOpen(true)}
              title="回看持仓期间的价格走势（支持导出视频与 HTML）"
              className="mr-2 inline-flex items-center gap-1 rounded-md bg-ai/15 px-2 py-1 text-[10px] font-medium text-ai ring-1 ring-ai/35 hover:bg-ai/25 transition-colors cursor-pointer"
            >
              <ChartCandlestick className="h-3 w-3" />
              <span>交易回放</span>
            </button>
            <span className="mr-1 hidden sm:inline">触控板/拖拽平移 · 捏合/⌘滚轮缩放</span>
            <button
              type="button"
              onClick={() => zoomAt(viewRef.current.scale - 0.15)}
              title="缩小画布"
              className="rounded p-1 hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="w-9 text-center font-tabular text-foreground/85">{zoomDisplay}%</span>
            <button
              type="button"
              onClick={() => zoomAt(viewRef.current.scale + 0.15)}
              title="放大画布"
              className="rounded p-1 hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
            >
              <Plus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={resetView}
              title="居中重置视图"
              className="ml-0.5 rounded p-1 hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
            >
              <LocateFixed className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* 交易节点画布 */}
        <div
          ref={viewportRef}
          onPointerDown={(e) => {
            if (e.button !== 0 || !viewportRef.current) return;
            viewportRef.current.setPointerCapture(e.pointerId);
            dragRef.current = {
              active: true,
              pointerId: e.pointerId,
              startClientX: e.clientX,
              startClientY: e.clientY,
              originX: viewRef.current.x,
              originY: viewRef.current.y,
            };
            setIsDragging(true);
          }}
          onPointerMove={(e) => {
            if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return;
            viewRef.current.x = dragRef.current.originX + (e.clientX - dragRef.current.startClientX);
            viewRef.current.y = dragRef.current.originY + (e.clientY - dragRef.current.startClientY);
            updateViewport();
          }}
          onPointerUp={(e) => {
            if (dragRef.current.pointerId !== e.pointerId) return;
            dragRef.current.active = false;
            setIsDragging(false);
            if (viewportRef.current?.hasPointerCapture(e.pointerId)) {
              viewportRef.current.releasePointerCapture(e.pointerId);
            }
          }}
          onPointerCancel={(e) => {
            if (dragRef.current.pointerId !== e.pointerId) return;
            dragRef.current.active = false;
            setIsDragging(false);
          }}
          className={cn(
            'relative min-h-0 flex-1 overflow-hidden overscroll-none touch-none select-none',
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          )}
          style={{
            backgroundImage:
              'radial-gradient(color-mix(in oklab, var(--border) 90%, transparent) 1px, transparent 1px)',
            backgroundSize: '18px 18px',
          }}
        >
          <div
            ref={stageRef}
            className="absolute top-0 left-0"
          >
            {/* 布局缩放让浏览器重新绘制文字和 SVG，避免放大合成层位图。 */}
            <motion.div
              key={activeFlow.id}
              ref={contentRef}
              style={{ width: graph.width, height: graph.height }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.16 }}
              className="relative h-full w-full"
            >
            {/* SVG 贝塞尔连线层 */}
            <svg
              className="pointer-events-none absolute inset-0"
              width={graph.width}
              height={graph.height}
            >
              {graph.edges.map((edge) => {
                const from = nodeMap.get(edge.from);
                const to = nodeMap.get(edge.to);
                if (!from || !to) return null;

                const x1 = from.x + from.w;
                const y1 = from.y + from.h / 2;
                const x2 = to.x;
                const y2 = to.y + to.h / 2;
                const dx = Math.max(32, (x2 - x1) * 0.55);
                const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
                const stroke = edgeStrokeVar(edge.tone);
                const midX = (x1 + x2) / 2;
                const midY = (y1 + y2) / 2;

                return (
                  <g key={edge.id}>
                    <path
                      d={pathD}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={edge.style === 'dashed' ? 1.4 : 2}
                      strokeOpacity={edge.style === 'dashed' ? 0.35 : 0.85}
                      strokeDasharray={
                        edge.style === 'dashed'
                          ? '4 4'
                          : edge.style === 'live'
                            ? '6 4'
                            : undefined
                      }
                      className={edge.style === 'live' ? 'flow-edge-live' : undefined}
                    />

                    {/* 终点小箭头 */}
                    <circle
                      cx={x2}
                      cy={y2}
                      r={3}
                      fill={stroke}
                      fillOpacity={edge.style === 'dashed' ? 0.4 : 0.95}
                    />

                    {/* 连线上的语义标签 */}
                    {edge.label && (
                      <g transform={`translate(${midX}, ${midY - 8})`}>
                        <rect
                          x={-26}
                          y={-9}
                          width={52}
                          height={15}
                          rx={4}
                          fill="var(--card)"
                          stroke="var(--border)"
                          strokeWidth={1}
                        />
                        <text
                          x={0}
                          y={1.5}
                          textAnchor="middle"
                          fontSize={9}
                          fill={edge.style === 'dashed' ? 'var(--muted-foreground)' : stroke}
                        >
                          {edge.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* HTML 节点卡片层 */}
            {graph.nodes.map((node) => (
              <div
                key={node.id}
                title={node.tooltip ?? node.title}
                style={{
                  left: node.x,
                  top: node.y,
                  width: node.w,
                  ...(node.kind === 'trigger' ? { minHeight: node.h } : { height: node.h }),
                }}
                className={cn(
                  'absolute flex flex-col justify-between gap-1.5 rounded-lg border px-2.5 py-2 transition-shadow',
                  nodeToneClasses(node.tone, node.dimmed)
                )}
              >
                {/* 左侧输入端口 Handle */}
                {node.hasInput && (
                  <span
                    className={cn(
                      'absolute -left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border-2 border-background',
                      node.dimmed
                        ? 'bg-muted-foreground/50'
                        : node.tone === 'buy'
                          ? 'bg-buy'
                          : node.tone === 'sell'
                            ? 'bg-sell'
                            : node.tone === 'ai'
                              ? 'bg-ai'
                              : node.tone === 'warning'
                                ? 'bg-warning'
                                : 'bg-muted-foreground'
                    )}
                  />
                )}

                {/* 右侧输出端口 Handle */}
                {node.hasOutput && (
                  <span
                    className={cn(
                      'absolute -right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border-2 border-background',
                      node.dimmed
                        ? 'bg-muted-foreground/50'
                        : node.tone === 'buy'
                          ? 'bg-buy'
                          : node.tone === 'sell'
                            ? 'bg-sell'
                            : node.tone === 'ai'
                              ? 'bg-ai'
                              : node.tone === 'warning'
                                ? 'bg-warning'
                                : 'bg-muted-foreground'
                    )}
                  />
                )}

                {/* 节点头：图标 + 状态胶囊 + 时间 */}
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-[10px] font-medium',
                      badgeToneClasses(node.tone, node.dimmed)
                    )}
                  >
                    {renderNodeIcon(node.kind, node.tone)}
                    <span className="truncate">{node.badge}</span>
                  </span>
                  {node.pulsing ? (
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ai animate-pulse" />
                  ) : (
                    node.time && (
                      <span className="shrink-0 text-[9px] text-muted-foreground">{node.time}</span>
                    )
                  )}
                </div>

                {/* 节点主体 */}
                <div className="min-w-0">
                  <div
                    className={cn(
                      'font-semibold text-foreground',
                      node.kind === 'trigger'
                        ? 'whitespace-normal break-words text-[11px] font-medium leading-snug'
                        : 'truncate text-xs'
                    )}
                  >
                    {node.title}
                    {node.unit && (
                      <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                        {node.unit}
                      </span>
                    )}
                  </div>
                  {node.subtitle && (
                    <div className="truncate text-[10px] text-muted-foreground">{node.subtitle}</div>
                  )}
                </div>

                {/* 节点底栏元数据 */}
                {node.aiOpening ? (
                  <button
                    type="button"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => {
                      if (!node.aiOpening) return;
                      usePositionSelection.getState().selectEntry(node.aiOpening.id);
                      setAiOpening(node.aiOpening);
                    }}
                    className="self-start rounded px-1 py-0.5 text-[10px] font-medium text-ai hover:bg-ai/10 focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    查看 AI 开仓依据
                  </button>
                ) : node.meta && (
                  <div className="truncate text-[9px] text-muted-foreground/80">{node.meta}</div>
                )}
              </div>
            ))}
            </motion.div>
          </div>
        </div>
      </div>

      {aiOpening && <AiEntryDetails record={aiOpening} onClose={() => setAiOpening(null)} />}

      {/* 交易回放与视频/HTML导出弹窗 */}
      <TradeReplayModal
        open={replayOpen}
        onClose={() => setReplayOpen(false)}
        flow={{
          id: activeFlow.id,
          symbol: activeFlow.symbol,
          side: activeFlow.side,
          source: activeFlow.source,
          leverage: activeFlow.leverage,
          triggerText: activeFlow.triggerText,
          strategyTag: activeFlow.strategyTag,
          openRecords: activeFlow.openRecords,
          partialCloseRecords: activeFlow.partialCloseRecords,
          closeRecord: activeFlow.closeRecord,
          livePrice,
        }}
      />
    </div>
  );
});
