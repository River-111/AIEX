import { useNewsStore } from '@/shared/news-feed/newsStore';

export function NewsLanguageSwitch() {
  const language = useNewsStore((s) => s.language);
  const setLanguage = useNewsStore((s) => s.setLanguage);

  return (
    <div role="group" aria-label="资讯语言" className="flex items-center rounded-md bg-muted p-0.5 text-[10px] font-medium ring-1 ring-border">
      <button
        type="button"
        aria-label="中文译文"
        aria-pressed={language === 'zh'}
        onClick={() => setLanguage('zh')}
        className="cursor-pointer rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-buy/20 aria-pressed:text-buy"
      >
        中
      </button>
      <button
        type="button"
        aria-label="原文"
        aria-pressed={language === 'en'}
        onClick={() => setLanguage('en')}
        className="cursor-pointer rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
      >
        EN
      </button>
    </div>
  );
}
