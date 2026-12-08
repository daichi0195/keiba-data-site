#!/usr/bin/env node
// ページを指定の幅で上から下まで分割撮影し、横はみ出しと JS エラーを測る（確認・レビュー用）。
// Playwright：クラウドではリポジトリに playwright-core を --no-save で入れ、chromium を入れて使う（cycle.md の準備）。
// 手元の Mac では ~/keibadata-seo/tools の playwright-core と、インストール済みの Chrome を使う。
// 使い方：node scripts/seo/shot.mjs <URL> <出力フォルダ> [--widths 390,1280] [--name sire]
//   → <出力フォルダ>/<name>-<幅>-<連番>.png と、計測結果（JSON）を標準出力に
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

let chromium;
for (const base of [join(process.cwd(), 'package.json'), join(homedir(), 'keibadata-seo', 'tools', 'package.json')]) {
  try {
    ({ chromium } = createRequire(base)('playwright-core'));
    break;
  } catch {}
}
if (!chromium) {
  console.error('playwright-core がありません：npm i --no-save playwright-core@1.56.1 && npx -y playwright@1.56.1 install --with-deps chromium');
  process.exit(1);
}

const [url, outDir, ...rest] = process.argv.slice(2);
if (!url || !outDir) {
  console.error('usage: shot.mjs <URL> <出力フォルダ> [--widths 390,1280] [--name 名前]');
  process.exit(1);
}
const opt = (n, d) => (rest.indexOf(`--${n}`) >= 0 ? rest[rest.indexOf(`--${n}`) + 1] : d);
const widths = opt('widths', '390,1280').split(',').map(Number);
const name = opt('name', 'page');
const SLICE = 1600; // 1枚の高さ（これ以上長いと細部が読めない）
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch(process.platform === 'darwin' ? { channel: 'chrome', headless: true } : { headless: true });
const result = [];
for (const w of widths) {
  const mobile = w < 700;
  const ctx = await browser.newContext({ viewport: { width: w, height: mobile ? 844 : 900 }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  await page.goto(url, { waitUntil: 'networkidle', timeout: 90000 });
  // 遅延表示（画面に入ったら出る要素）を出し切る
  const height = await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += 600) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 1500));
    return document.documentElement.scrollHeight;
  });
  const m = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const over = [...document.querySelectorAll('body *')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (!r.width || r.right <= vw + 1) return false;
        // 横送りできる入れ物の中身は、はみ出しに数えない
        for (let p = el.parentElement; p; p = p.parentElement) if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowX) && p !== document.body && p !== document.documentElement) return false;
        return true;
      })
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`);
    return { scrollWidth: document.documentElement.scrollWidth, clientWidth: vw, overflowing: over };
  });
  const files = [];
  for (let y = 0, i = 1; y < height; y += SLICE, i++) {
    const f = join(outDir, `${name}-${w}-${String(i).padStart(2, '0')}.png`);
    await page.screenshot({ path: f, fullPage: true, clip: { x: 0, y, width: w, height: Math.min(SLICE, height - y) } });
    files.push(f);
  }
  result.push({ width: w, height, horizontal_overflow: m.scrollWidth > m.clientWidth, overflowing: m.overflowing, js_errors: errors, files });
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify(result, null, 1));
