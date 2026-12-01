#!/usr/bin/env node

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { chromium } from 'playwright';

const DEFAULT_INPUT = 'docs/AI投资笔记助手第二轮POC-技术方案设计.md';
const MERMAID_URL = 'https://cdn.jsdelivr.net/npm/mermaid@11.12.0/dist/mermaid.min.js';
const root = process.cwd();
const inputPath = path.resolve(root, process.argv[2] || DEFAULT_INPUT);

if (path.extname(inputPath).toLowerCase() !== '.md') {
  throw new Error(`输入文件必须是 Markdown：${inputPath}`);
}

const outputBase = inputPath.slice(0, -path.extname(inputPath).length);
const htmlPath = `${outputBase}.html`;
const pdfPath = `${outputBase}.pdf`;
const markdown = await fs.readFile(inputPath, 'utf8');

function slugify(value) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[\s/]+/g, '-')
    .replace(/[.·：:，,。！？!?（）()【】\[\]“”"'`]/g, '')
    .replace(/-+/g, '-');
}

function extractText(children) {
  return React.Children.toArray(children)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child);
      if (React.isValidElement(child)) return extractText(child.props.children);
      return '';
    })
    .join('');
}

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function resolveMermaidScript() {
  const candidates = [
    process.env.MERMAID_JS_PATH,
    path.join(root, 'node_modules/mermaid/dist/mermaid.min.js'),
    path.join(os.tmpdir(), 'investment-note-agent-mermaid-11.12.0.min.js'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (await fileExists(candidate)) return candidate;
  }

  const cachePath = candidates.at(-1);
  process.stdout.write(`正在下载 Mermaid 渲染器：${MERMAID_URL}\n`);
  const response = await fetch(MERMAID_URL);
  if (!response.ok) {
    throw new Error(`Mermaid 下载失败：HTTP ${response.status}`);
  }
  await fs.writeFile(cachePath, Buffer.from(await response.arrayBuffer()));
  return cachePath;
}

const title = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || path.basename(outputBase);
const headings = [];
for (const line of markdown.split('\n')) {
  const match = /^(#{2,3})\s+(.+?)\s*$/.exec(line);
  if (!match) continue;
  headings.push({ level: match[1].length, text: match[2], id: slugify(match[2]) });
}

const headingCounters = new Map();
function headingComponent(tag) {
  return ({ children }) => {
    const text = extractText(children);
    const base = slugify(text);
    const count = headingCounters.get(base) ?? 0;
    headingCounters.set(base, count + 1);
    const id = count === 0 ? base : `${base}-${count + 1}`;
    return React.createElement(tag, { id }, children);
  };
}

const content = renderToStaticMarkup(
  React.createElement(ReactMarkdown, {
    remarkPlugins: [remarkGfm],
    components: {
      h1: headingComponent('h1'),
      h2: headingComponent('h2'),
      h3: headingComponent('h3'),
      h4: headingComponent('h4'),
      img: ({ src, alt }) => React.createElement(
        'figure',
        { className: 'figure' },
        React.createElement('img', { src, alt: alt || '', className: 'doc-image' }),
        alt ? React.createElement('figcaption', null, alt) : null,
      ),
      pre: ({ children }) => {
        const child = React.Children.only(children);
        if (React.isValidElement(child) && child.props.className === 'language-mermaid') {
          return React.createElement(
            'div',
            { className: 'diagram-shell' },
            React.createElement(
              'pre',
              { className: 'mermaid' },
              String(child.props.children).replace(/\n$/, ''),
            ),
          );
        }
        return React.createElement('pre', null, children);
      },
    },
  }, markdown),
);

const toc = headings
  .map(({ level, text, id }) => `<li class="toc-h${level}"><a href="#${id}">${escapeHtml(text)}</a></li>`)
  .join('\n');

const initialHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4; margin: 20mm 15mm; }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif;
      font-size: 10.5pt; line-height: 1.7; color: #1a1a1a; max-width: 100%; margin: 0; padding: 0;
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }
    h1 { font-size: 22pt; color: #c41230; border-bottom: 3px solid #c41230; padding-bottom: 12px; margin: 0 0 24px; break-after: avoid-page; }
    h2 { font-size: 15pt; color: #1a1a1a; border-left: 5px solid #c41230; padding-left: 12px; margin: 28px 0 14px; break-after: avoid-page; }
    h3 { font-size: 12pt; color: #333; margin: 22px 0 10px; break-after: avoid-page; }
    h4 { font-size: 11pt; color: #444; margin: 16px 0 8px; break-after: avoid-page; }
    p { margin: 10px 0; text-align: justify; }
    blockquote { margin: 14px 0; padding: 10px 16px; border-left: 4px solid #c41230; background: #f8f8f8; color: #555; font-size: 10pt; }
    table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 9.5pt; }
    thead { display: table-header-group; }
    tr { break-inside: avoid-page; }
    th, td { border: 1px solid #ddd; padding: 8px 10px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
    th { background: #f2f2f2; font-weight: 600; color: #1a1a1a; }
    tbody tr:nth-child(even) { background: #fafafa; }
    code { font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace; background: #f4f4f4; padding: 2px 5px; border-radius: 3px; font-size: 9pt; color: #c41230; }
    pre:not(.mermaid) { background: #f8f8f8; border: 1px solid #e8e8e8; border-radius: 6px; padding: 12px 14px; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 8.5pt; line-height: 1.5; break-inside: avoid-page; }
    pre:not(.mermaid) code { background: transparent; padding: 0; color: #333; font-size: 8.5pt; }
    ul, ol { margin: 10px 0; padding-left: 24px; }
    li { margin: 4px 0; }
    .figure { margin: 16px auto; text-align: center; break-inside: avoid-page; }
    .doc-image { max-width: 100%; max-height: 225mm; width: auto; height: auto; display: block; margin: 0 auto; object-fit: contain; border: 1px solid #eee; border-radius: 4px; }
    figcaption { margin-top: 6px; color: #777; font-size: 8.5pt; }
    .diagram-shell { margin: 16px auto; padding: 10px; border: 1px solid #e7e7e7; border-radius: 6px; background: #fff; break-inside: avoid-page; }
    .mermaid { margin: 0; background: #fff; text-align: center; white-space: normal; }
    .mermaid svg { display: block; width: 100%; max-width: 100% !important; height: auto; max-height: 205mm; margin: 0 auto; }
    hr { border: none; border-top: 1px solid #e0e0e0; margin: 24px 0; }
    strong { color: #1a1a1a; font-weight: 600; }
    a { color: #1a1a1a; text-decoration: none; }
    .toc-page { break-after: page; padding-top: 40px; }
    .toc-title { font-size: 22pt; color: #c41230; border-bottom: 3px solid #c41230; padding: 0 0 12px; margin: 0 0 32px; text-align: center; border-left: none; }
    .toc-list { list-style: none; padding: 0; margin: 0; columns: 2; column-gap: 34px; }
    .toc-list li { margin: 7px 0; line-height: 1.55; break-inside: avoid; }
    .toc-list a { display: block; padding: 3px 0; border-bottom: 1px dotted #ddd; }
    .toc-h2 { font-size: 10.5pt; font-weight: 600; }
    .toc-h3 { font-size: 9.5pt; padding-left: 18px; color: #444; }
    @media screen {
      body { max-width: 980px; margin: 28px auto; padding: 52px 64px; background: #fff; box-shadow: 0 4px 24px rgba(0,0,0,.09); }
      html { background: #eceff2; }
      .toc-list a:hover { color: #c41230; }
    }
    @media print {
      .toc-page { padding-top: 20px; }
      h1 { margin-top: 0; }
    }
  </style>
</head>
<body>
  <section class="toc-page">
    <h2 class="toc-title">目 录</h2>
    <ul class="toc-list">${toc}</ul>
  </section>
  <main>${content}</main>
</body>
</html>`;

await fs.writeFile(htmlPath, initialHtml, 'utf8');

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'networkidle' });

  const mermaidCount = await page.locator('.mermaid').count();
  if (mermaidCount > 0) {
    let mermaidPath;
    try {
      mermaidPath = await resolveMermaidScript();
    } catch (error) {
      throw new Error(`${error.message}\n可设置 MERMAID_JS_PATH 指向本地 mermaid.min.js 后重试。`);
    }
    const mermaidSource = await fs.readFile(mermaidPath, 'utf8');
    const scriptHandle = await page.addScriptTag({ content: mermaidSource });
    await page.evaluate(async () => {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'loose',
        theme: 'base',
        themeVariables: {
          primaryColor: '#ffffff',
          primaryBorderColor: '#c41230',
          primaryTextColor: '#1a1a1a',
          lineColor: '#7d8794',
          secondaryColor: '#f7f7f8',
          tertiaryColor: '#ffffff',
          fontFamily: '-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif',
        },
        flowchart: { useMaxWidth: true, htmlLabels: true, curve: 'basis' },
        sequence: { useMaxWidth: true, wrap: true },
      });
      await mermaid.run({ querySelector: '.mermaid' });
    });
    await scriptHandle.evaluate((element) => element.remove());
  }

  await page.locator('img').evaluateAll((images) => Promise.all(images.map((image) => {
    if (image.complete) return Promise.resolve();
    return new Promise((resolve, reject) => {
      image.addEventListener('load', resolve, { once: true });
      image.addEventListener('error', reject, { once: true });
    });
  })));

  const brokenImages = await page.locator('img').evaluateAll((images) => images
    .filter((image) => image.naturalWidth === 0)
    .map((image) => image.getAttribute('src')));
  if (brokenImages.length > 0) {
    throw new Error(`以下图片无法加载：\n${brokenImages.join('\n')}`);
  }

  await fs.writeFile(htmlPath, await page.content(), 'utf8');
  await page.emulateMedia({ media: 'print' });
  await page.pdf({
    path: pdfPath,
    format: 'A4',
    printBackground: true,
    preferCSSPageSize: true,
    margin: { top: '0', right: '0', bottom: '0', left: '0' },
  });
} finally {
  await browser.close();
}

process.stdout.write(`已生成：\n- ${htmlPath}\n- ${pdfPath}\n`);
