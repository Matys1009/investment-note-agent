import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const checklistPath = join(root, 'docs/testing/acceptance.md');
const specsDir = join(root, 'test/e2e/specs');

const checklist = readFileSync(checklistPath, 'utf8');
const requiredIds = Array.from(checklist.matchAll(/^### (AC-\d{2})\b/gm), (match) => match[1]);
if (requiredIds.length === 0) throw new Error('验收场景目录不能为空');
const specFiles = readdirSync(specsDir)
  .filter((file) => file.endsWith('.spec.ts'))
  .sort();
const sources = specFiles.map((file) => ({
  file,
  source: readFileSync(join(specsDir, file), 'utf8'),
}));

const missing = requiredIds.filter((id) => !sources.some((item) => item.source.includes(id)));
const forbidden = sources.flatMap((item) => {
  const matches = Array.from(item.source.matchAll(/\b(?:test|describe)\.(skip|only)\s*\(/g));
  return matches.map((match) => `${item.file}: ${match[0]}`);
});

if (missing.length || forbidden.length) {
  if (missing.length) console.error(`缺少 E2E 验收场景：${missing.join('、')}`);
  if (forbidden.length) console.error(`E2E 中禁止跳过或独占用例：\n${forbidden.join('\n')}`);
  process.exit(1);
}

console.log(`E2E 验收覆盖检查通过：${requiredIds.length} 个 AC 场景均已映射，未发现 skip/only。`);
