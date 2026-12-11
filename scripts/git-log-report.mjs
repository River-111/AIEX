#!/usr/bin/env node
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const sinceArg = args.find((a) => a.startsWith('--since='))?.split('=')[1] ?? 'midnight';
const titleArg = args.find((a) => a.startsWith('--title='))?.split('=')[1] ?? 'Git 变更日志';

try {
  const raw = execFileSync(
    'git',
    [
      'log',
      `--since=${sinceArg}`,
      '--date=short',
      '--pretty=format:%ad|%h|%an|%s',
    ],
    { encoding: 'utf8' }
  ).trim();

  console.log(`\n========================================`);
  console.log(`📋 ${titleArg} (since: ${sinceArg})`);
  console.log(`========================================\n`);

  if (!raw) {
    console.log('该时间段内暂无 Git 提交记录。\n');
    process.exit(0);
  }

  const byDate = new Map();
  for (const line of raw.split('\n')) {
    const [date, hash, author, subject] = line.split('|');
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push({ hash, author, subject });
  }

  for (const [date, items] of byDate.entries()) {
    console.log(`## 📅 ${date} (${items.length} 次提交)`);
    for (const item of items) {
      console.log(`  - [${item.hash}] ${item.subject}  (@${item.author})`);
    }
    console.log('');
  }
} catch (err) {
  console.error('读取 Git 提交记录失败，请确认当前目录已初始化 Git 且存在提交记录。');
  process.exit(1);
}
