import { useEffect, useState } from 'react';
import { useNewsStore } from '@/shared/news-feed/newsStore';
import { officialNews, recent, type Headline } from './projectNews';

export function AssetNews({ coin, name, domain }: { coin: string; name: string; domain?: string }) {
  const items = useNewsStore(state => state.items);
  const [official, setOfficial] = useState<Headline[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setOfficial(undefined);
    setFailed(false);
    if (!domain) return;
    let active = true;
    const refresh = () => void officialNews(domain).then(rows => {
      if (active) {
        setOfficial(rows);
        setFailed(false);
      }
    }, () => {
      if (active) setFailed(true);
    });
    refresh();
    const timer = window.setInterval(refresh, 5 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [domain]);

  const ticker = new RegExp(`(?:^|[^a-zA-Z0-9])\\$${coin}(?=$|[^a-zA-Z0-9])|\\b${coin}\\b`);
  const media = items.filter(item => {
    const title = item.title + ' ' + (item.titleZh ?? '');
    return (name !== coin && title.toLowerCase().includes(name.toLowerCase())) || ticker.test(title);
  }).map(item => ({ ...item, title: item.titleZh || item.title }));
  const list = (rows: Headline[]) => <ul className="space-y-2.5">{rows.map(item =>
    <li key={item.link}>
      <a href={item.link} target="_blank" rel="noreferrer" className="block leading-relaxed hover:text-ai hover:underline">{item.title}</a>
      <span className="text-xs text-muted-foreground">{item.source} · {new Date(item.publishedAt).toLocaleDateString()}</span>
    </li>
  )}</ul>;
  const officialRows = recent(official ?? []);
  const mediaRows = recent(media);
  return <section>
    <div className="mb-2 flex items-baseline justify-between gap-2">
      <h3 className="font-semibold">近 7 天资讯</h3>
      {domain && <a className="shrink-0 text-xs text-ai hover:underline" href={'https://' + domain} target="_blank" rel="noreferrer">项目官网 ↗</a>}
    </div>
    {domain && <div className="mb-3">
      <h4 className="mb-1 text-xs text-muted-foreground">官方动态</h4>
      {officialRows.length ? list(officialRows) : <p className="text-xs text-muted-foreground">{
        failed ? '官方资讯暂不可用' : official ? '近 7 天暂无收录的官方动态' : '正在获取官方动态…'
      }</p>}
    </div>}
    <h4 className="mb-1 text-xs text-muted-foreground">媒体快讯</h4>
    {mediaRows.length ? list(mediaRows) : <p className="text-xs text-muted-foreground">近 7 天暂无匹配快讯</p>}
  </section>;
}
