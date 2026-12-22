export type Headline = { title: string; link: string; publishedAt: number; source: string };
const week = 7 * 24 * 60 * 60 * 1000;
const cache = new Map<string, { expires: number; request: Promise<Headline[]> }>();

export function recent(items: Headline[], now = Date.now()) {
  const titles = new Set<string>();
  const links = new Set<string>();
  return items.filter(item => item.publishedAt >= now - week && item.publishedAt <= now && /^https?:\/\//i.test(item.link))
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .filter(item => {
      const key = item.title.toLowerCase().replace(/\s+/g, ' ').trim();
      if (!key || titles.has(key) || links.has(item.link)) return false;
      titles.add(key);
      links.add(item.link);
      return true;
    }).slice(0, 5);
}

// Read only the public metadata, without rendering the remote page or executing any scripts.
export function parseUniswapBlog(html: string): Headline[] {
  const json = html.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!json) throw new Error('Uniswap article data missing');
  const props = JSON.parse(json)?.props?.pageProps;
  if (!Array.isArray(props?.posts?.posts)) throw new Error('Uniswap article list missing');
  return [props.latestArticle, ...props.posts.posts].flatMap(post => {
    if (!post || typeof post.title !== 'string' || typeof post.slug !== 'string' ||
        !/^[a-z0-9][a-z0-9-]*$/i.test(post.slug) || typeof post.date !== 'string') return [];
    const publishedAt = Date.parse(post.date);
    return Number.isFinite(publishedAt)
      ? [{ title: post.title.trim(), link: 'https://blog.uniswap.org/' + post.slug, source: 'blog.uniswap.org', publishedAt }]
      : [];
  });
}

function rss(text: string, domain: string, indexed: boolean) {
  const xml = new DOMParser().parseFromString(text, 'text/xml');
  if (!xml.querySelector('rss > channel')) throw new Error('Invalid project news feed');
  const rows: Headline[] = [];
  for (const item of xml.querySelectorAll('item')) {
    const title = item.querySelector('title')?.textContent?.trim();
    const link = item.querySelector('link')?.textContent?.trim();
    const publisher = indexed ? item.querySelector('source')?.getAttribute('url') : link;
    const publishedAt = Date.parse(item.querySelector('pubDate')?.textContent ?? '');
    if (!title || !link || !publisher || !Number.isFinite(publishedAt)) continue;
    try {
      const { hostname: source } = new URL(publisher);
      if (source !== domain && !source.endsWith('.' + domain)) continue;
      const url = new URL(link);
      if (url.protocol !== 'https:' || (indexed && url.hostname !== 'news.google.com' && url.hostname !== source)) continue;
      rows.push({ title, link, publishedAt, source });
    } catch {
      // Ignore a malformed entry without dropping the rest of the feed.
    }
  }
  return rows;
}

async function requestText(path: string) {
  const response = await fetch(path, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Project news unavailable');
  return response.text();
}

async function load(domain: string) {
  try {
    if (domain === 'blog.uniswap.org') return parseUniswapBlog(await requestText('/proxy-uniswap-blog'));
    if (domain === 'sui.io') return rss(await requestText('/proxy-sui-blog'), domain, false);
  } catch {
    // A source can change its page format. Fall back to indexed articles from that domain.
  }
  const query = new URLSearchParams({ q: 'site:' + domain + ' when:7d', hl: 'en-US', gl: 'US', ceid: 'US:en' });
  return rss(await requestText('/proxy-project-news?' + query), domain, true);
}

export function officialNews(domain: string) {
  const saved = cache.get(domain);
  if (saved && saved.expires > Date.now()) return saved.request;
  const request = load(domain).catch(error => {
    cache.delete(domain);
    throw error;
  });
  cache.set(domain, { expires: Date.now() + 5 * 60 * 1000, request });
  return request;
}
