import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      // 币安 U 本位合约公开 REST 接口
      '/binance-fapi': {
        target: 'https://fapi.binance.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/binance-fapi/, ''),
      },
      // 真实中文加密快讯 RSS (PANews)
      '/proxy-panews': {
        target: 'https://www.panewslab.com',
        changeOrigin: true,
        rewrite: () => '/rss.xml',
      },
      // 真实英文加密快讯 RSS (CoinDesk)
      '/proxy-coindesk': {
        target: 'https://www.coindesk.com',
        changeOrigin: true,
        rewrite: () => '/arc/outboundfeeds/rss/',
      },
      // 真实英文加密快讯 RSS (Cointelegraph)
      '/proxy-cointelegraph': {
        target: 'https://cointelegraph.com',
        changeOrigin: true,
        rewrite: () => '/rss',
      },
      // 真实英文机构级加密快讯 RSS (The Block)
      '/proxy-theblock': {
        target: 'https://www.theblock.co',
        changeOrigin: true,
        rewrite: () => '/rss.xml',
      },
      // 真实英文加密快讯 RSS (Decrypt)
      '/proxy-decrypt': {
        target: 'https://decrypt.co',
        changeOrigin: true,
        rewrite: () => '/feed',
      },
      // 真实英文 DeFi 与监管快讯 RSS (DL News)
      '/proxy-dlnews': {
        target: 'https://www.dlnews.com',
        changeOrigin: true,
        rewrite: () => '/arc/outboundfeeds/rss/',
      },
      // 真实 CNBC 财经头条直连 RSS
      '/proxy-cnbc': {
        target: 'https://www.cnbc.com',
        changeOrigin: true,
        rewrite: () => '/id/100003114/device/rss/rss.html',
      },
      // 真实 BBC 全球商业财经直连 RSS
      '/proxy-bbc': {
        target: 'https://feeds.bbci.co.uk',
        changeOrigin: true,
        rewrite: () => '/news/business/rss.xml',
      },
      // 真实全球主流财经与科技头条 RSS (聚合 WSJ / BBG / RTRS / FT / CNBC / MarketWatch / Barron's / Forbes / Axios / TI)
      '/proxy-gnews-wire': {
        target: 'https://news.google.com',
        changeOrigin: true,
        rewrite: () =>
          '/rss/search?q=(site:wsj.com+OR+site:bloomberg.com+OR+site:reuters.com+OR+site:ft.com+OR+site:cnbc.com+OR+site:marketwatch.com+OR+site:barrons.com+OR+site:forbes.com+OR+site:axios.com+OR+site:theinformation.com)+when:1d&hl=en-US&gl=US&ceid=US:en',
      },
      // 真实全球加密专项快讯聚合 (Watcher.Guru / Blockworks / CryptoSlate / Bitcoin Magazine / Yahoo Finance Crypto)
      '/proxy-gnews-crypto': {
        target: 'https://news.google.com',
        changeOrigin: true,
        rewrite: () =>
          '/rss/search?q=(site:watcher.guru+OR+site:blockworks.co+OR+site:cryptoslate.com+OR+site:bitcoinmagazine.com+OR+site:finance.yahoo.com)+(bitcoin+OR+crypto+OR+ethereum+OR+solana+OR+sec+OR+etf+OR+fed)+when:1d&hl=en-US&gl=US&ceid=US:en',
      },
      // 真实全球宏观经济日历 JSON (ForexFactory / FairEconomy)
      '/proxy-calendar': {
        target: 'https://nfs.faireconomy.media',
        changeOrigin: true,
        rewrite: () => '/ff_calendar_thisweek.json',
      },
      // 免费公开实时翻译接口 (MyMemory)
      '/proxy-translate': {
        target: 'https://api.mymemory.translated.net',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/proxy-translate/, ''),
      },
      // Hyperliquid 官方公开顶级交易员排行榜
      '/proxy-hl-leaderboard': {
        target: 'https://stats-data.hyperliquid.xyz',
        changeOrigin: true,
        rewrite: () => '/Mainnet/leaderboard',
      },
      // Hyperliquid 官方公开 Info API (查询任意地址实时持仓 clearinghouseState)
      '/proxy-hl-info': {
        target: 'https://api.hyperliquid.xyz',
        changeOrigin: true,
        rewrite: () => '/info',
      },
      // DeepSeek 官方 API 代理（规避浏览器 CORS，API Key 仅由用户浏览器本地透传）
      '/proxy-deepseek': {
        target: 'https://api.deepseek.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/proxy-deepseek/, ''),
      },
    },
  },
});
