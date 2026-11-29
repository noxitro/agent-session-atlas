// 内訳タブと一覧タブの部品の見た目の決まり(Playwright の Chromium。生成した atlas.html を file:// で開く)。
//  a. 字の記号(→ ↗ × ▶)をアイコンの代わりにしない: 開閉はブラウザの三角を消して山形の SVG、矢印・閉じるも SVG(1em・currentColor・読み上げない)
//  b. 内訳: 列の群の見出しは群の幅だけの線で範囲を見せ、群の間で線が切れる。表のすぐ下の小見出しは上を広く空ける。箱の中の表は外枠を持たない。
//     棒は根元が直角で値の側だけ角 4px。失敗率の棒は推定の色(橙)にしない。説明は最初の 1 文だけ見せ、続きは「読み方」
//  c. プロジェクト別: 並べ替えている数の列にだけ、セルの中の細い棒を全行で同じ物差しで添える。並べ替えの印は並べている列だけ
//  d. 一覧: 見出しが枠の上に貼り付き、中を流しても列名が見える。チェック欄の押す的は 24px 以上。選んだ件数は字の段にある大きさ
// この検査の型には DOM が無いので、ページの中の要素は any(El)で受ける
import { spawnSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { shotOnFailure } from './failure-shot.ts';
import { buildFixtureHome, FIXTURES, ROOT, cliCommand } from '../e2e/fixture-home.ts';

const WORK = join(ROOT, 'out', 'ui-breakdown-list');

function atlas(args: string[]): void {
  const r = spawnSync(...cliCommand(args), { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });
  expect(r.status, r.stdout + r.stderr).toBe(0);
}

const fileUrl = (p: string): string => `file:///${p.replace(/\\/g, '/')}`;
/** 要素の計算したスタイルの値(pseudo は '::after' など) */
/** ページの中の要素(この検査の型には DOM が無いので any で受け、window は ownerDocument.defaultView から引く) */
type El = any;
const style = (loc: Locator, prop: string, pseudo: string | null = null): Promise<string> => loc.evaluate((e: El, [p, ps]: [string, string | null]) => e.ownerDocument.defaultView.getComputedStyle(e, ps)[p] as string, [prop, pseudo] as [string, string | null]);
/** 一致する要素ごとの計算したスタイルの値(画面に出ていない要素は除く) */
const styles = (loc: Locator, prop: string): Promise<string[]> => loc.evaluateAll((els: El[], p: string) => els.filter((e) => e.getClientRects().length).map((e) => e.ownerDocument.defaultView.getComputedStyle(e)[p] as string), prop);

describe('内訳タブと一覧タブ', () => {
  const out = join(WORK, 'out');
  let close: () => Promise<void>;
  let browser: Browser;
  let page: Page;
  const problems: string[] = [];

  beforeAll(async () => {
    await rm(WORK, { recursive: true, force: true });
    let home: string;
    ({ home, close } = await buildFixtureHome(join(WORK, 'home')));
    atlas(['all', '--home', home, '--out', out, '--notes-dir', join(WORK, 'notes')]);
    atlas(['judge', 'import', join(FIXTURES, 'judgments-sample.json'), '--out', out]);
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') problems.push(`console: ${m.text()}`);
    });
  });
  afterAll(async () => {
    await browser?.close();
    await close?.();
  });
  beforeEach((ctx) => shotOnFailure(ctx, () => page));
  afterEach(() => {
    expect(problems.splice(0)).toEqual([]);
  });

  const open = async (tab: 'overview' | 'breakdown' | 'list'): Promise<void> => {
    await page.goto(fileUrl(join(out, 'atlas.html')) + (tab === 'overview' ? '' : `#tab=${tab}`));
    await page.getByTestId('shown-count').waitFor({ state: 'visible' });
  };

  it('a. 字の記号をアイコンの代わりにしない(開閉・矢印・閉じる)', async () => {
    await open('overview');
    // 印刷と同じく全タブを出して、全部の summary と字の記号とアイコンを調べる
    const facts = await page.evaluate<{
      summaries: { text: string; marker: boolean; chev: boolean }[];
      glyphs: string[];
      icons: { hidden: string | null; stroke: string | null; width: number; font: number }[];
    }>(`(() => {
      document.querySelectorAll('[data-tab-panel]').forEach((p) => p.removeAttribute('hidden'));
      const summaries = [...document.querySelectorAll('summary')].map((s) => ({
        text: (s.textContent || '').trim().slice(0, 20),
        marker: getComputedStyle(s).display === 'list-item' && getComputedStyle(s).listStyleType !== 'none',
        chev: !!s.querySelector('svg.chev'),
      }));
      // 読み上げない字の記号(アイコンの代わりに置いた字)
      const glyphs = [...document.querySelectorAll('[aria-hidden="true"]')]
        .filter((e) => /^[\\s→↗×▶▸▾]+$/.test(e.textContent || '') && (e.textContent || '').trim() !== '')
        .map((e) => e.outerHTML.slice(0, 80));
      const icons = [...document.querySelectorAll('svg.icon')].map((s) => ({ hidden: s.getAttribute('aria-hidden'), stroke: s.getAttribute('stroke'), width: s.getBoundingClientRect().width, font: parseFloat(getComputedStyle(s).fontSize) }));
      return { summaries, glyphs, icons };
    })()`);
    expect(facts.summaries.length).toBeGreaterThan(3);
    for (const s of facts.summaries) {
      expect(s.marker, s.text).toBe(false);
      expect(s.chev, s.text).toBe(true);
    }
    expect(facts.glyphs).toEqual([]);
    expect(facts.icons.length).toBeGreaterThan(5);
    for (const i of facts.icons) {
      expect(i.hidden).toBe('true');
      expect(i.stroke).toBe('currentColor');
      // 字の大きさに合わせる(1em)。隠れた要素(幅 0)は数えない
      if (i.width > 0) expect(Math.abs(i.width - i.font)).toBeLessThan(1);
    }
    // 開閉の山形: 閉じていると右向き、開くと下向き
    await open('overview');
    const tv = page.locator('#top-projects details.tableview');
    const turn = (): Promise<string> => style(tv.locator('summary .chev'), 'transform');
    expect(await turn()).toMatch(/^matrix\(0, -1, 1, 0/);
    await tv.locator('summary').click();
    await expect.poll(turn).toBe('none');
  });

  it('b. 内訳: 群の見出しの範囲、小見出しの上の間、箱の中の表、棒の形と色、畳んだ説明', async () => {
    await open('breakdown');
    // 群の見出し: セルの下の線は引かず、群の幅から両端を空けた線を引く(隣の群との間で切れる)
    const grp = page.locator('[data-tab-panel="breakdown"] th.grp');
    expect(await grp.count()).toBeGreaterThan(0);
    expect(await style(grp.first(), 'borderBottomColor')).toBe('rgba(0, 0, 0, 0)');
    expect(await style(grp.first(), 'borderBottomStyle', '::after')).toBe('solid');
    expect(parseFloat(await style(grp.first(), 'left', '::after'))).toBeGreaterThan(0);
    expect(parseFloat(await style(grp.first(), 'right', '::after'))).toBeGreaterThan(0);
    expect(await style(grp.first(), 'textAlign')).toBe('center');
    // 箱(.panel)の中の表は外枠を持たない
    const frames = await styles(page.locator('#exec .panel .table-scroll'), 'borderTopWidth');
    expect(frames.length).toBeGreaterThan(0);
    expect(new Set(frames)).toEqual(new Set(['0px']));
    // 記録の棒: 根元は直角、値の側だけ角 4px
    const bar = page.locator('#exec-modes-h ~ ol .bar').first();
    expect([await style(bar, 'borderTopLeftRadius'), await style(bar, 'borderTopRightRadius'), await style(bar, 'borderBottomRightRadius'), await style(bar, 'borderBottomLeftRadius')]).toEqual(['0px', '4px', '4px', '0px']);
    // 起点の記録が無い分は灰の斜線(あるときだけ)
    const missing = page.locator('#exec-initiators-h ~ ol .bar.missing');
    if (await missing.count()) expect(await style(missing.first(), 'backgroundImage')).toContain('repeating-linear-gradient');
    // 失敗率の棒は、推定の色(橙)ではなく中立の灰(記録)
    await page.locator('#usage').getByRole('button', { name: /^失敗率/ }).click();
    const rate = page.locator('#usage .bar.rate');
    if (await rate.count()) {
      const token = (v: string): Promise<string> => page.evaluate<string>(`(() => { const d = document.createElement('div'); d.style.color = 'var(${v})'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`);
      const fill = await style(rate.first(), 'backgroundColor');
      expect(fill).not.toBe(await token('--s2'));
      expect(fill).toBe(await token('--ink-3'));
    }
    // 説明は最初の 1 文だけ見せ、続きは閉じた「読み方」
    await page.locator('#usage').getByRole('button', { name: 'ツール', exact: true }).click();
    expect((await page.getByTestId('usage-lead').innerText()).trim()).toBe('絞り込み後のツール呼び出しの多い順。');
    const ex = page.getByTestId('usage-explain');
    expect(await ex.getAttribute('open')).toBeNull();
    await ex.locator('summary').click();
    expect(await ex.locator('.explain-body').innerText()).toContain('失敗率は(失敗 + 拒否)÷ 結果の記録がある回数です');
    // 比べ方の但し書き(差がそのまま効果とは限らない)は畳まずに見せる
    if (await page.getByTestId('model-value-table').count()) expect(await page.getByTestId('model-value-caveat').isVisible()).toBe(true);
    // 表のすぐ下の小見出しは、上の表との間を 24px 以上空ける(下の間より広い)
    await open('overview');
    const tops = await styles(page.locator('.sub-h'), 'marginTop');
    const bottoms = await styles(page.locator('.sub-h'), 'marginBottom');
    expect(tops.length).toBeGreaterThan(0);
    tops.forEach((t, i) => {
      expect(parseFloat(t)).toBeGreaterThanOrEqual(24);
      expect(parseFloat(t)).toBeGreaterThan(parseFloat(bottoms[i]));
    });
  });

  it('c. プロジェクト別: 並べ替えている数の列にだけセルの中の棒を同じ物差しで添え、並べ替えの印は並べている列だけ', async () => {
    await open('breakdown');
    const table = page.locator('#projects table.ledger');
    const barCols = (): Promise<number[]> => table.locator('tbody tr').evaluateAll((rows: El[]) => [...new Set(rows.flatMap((r) => [...r.children].flatMap((c: El, i: number) => (c.querySelector('.cellbar') ? [i] : []))))] as number[]);
    const sortedCol = (): Promise<number> => table.locator('thead th').evaluateAll((ths: El[]) => ths.findIndex((t) => !!t.getAttribute('aria-sort') && t.getAttribute('aria-sort') !== 'none'));
    // 1440px の画面では、列の多い表でも横に流さずに収める(右端の列が切れない)
    const scroller = page.locator('#projects .table-scroll');
    expect(await scroller.evaluate((e: El) => (e.scrollWidth as number) - (e.clientWidth as number))).toBeLessThanOrEqual(0);
    // 既定は出力トークンの多い順
    expect(await barCols()).toEqual([await sortedCol()]);
    // 物差しは全行で同じ: いちばん大きい行の棒が幅いっぱい、ほかはそれ以下
    const widths = await table.locator('tbody .cellbar .fill').evaluateAll((els: El[]) => els.map((e) => (e.getBoundingClientRect().width as number) / (e.parentElement.getBoundingClientRect().width as number)));
    expect(Math.max(...widths)).toBeCloseTo(1, 2);
    for (const w of widths) expect(w).toBeLessThanOrEqual(1.0001);
    // 並べ替えの印は並べている列だけに見え、ほかの列の印は見せない
    const marks = await styles(table.locator('thead .sortmark'), 'opacity');
    expect(marks.filter((o) => Number(o) > 0).length).toBe(1);
    // 並べ替えると、棒もその列へ移る(セッションの列)
    await table.getByRole('button', { name: 'セッション', exact: true }).click();
    await expect.poll(sortedCol).toBeGreaterThan(0);
    expect(await barCols()).toEqual([await sortedCol()]);
    // 名前の列(文字)で並べると棒は出さない
    await table.getByRole('button', { name: 'プロジェクト', exact: true }).click();
    await expect.poll(barCols).toEqual([]);
  });

  it('d. 一覧: 見出しが枠の上に貼り付く。チェック欄の押す的と、選んだ件数の字の大きさ', async () => {
    await page.setViewportSize({ width: 1440, height: 500 });
    try {
      await open('list');
      const scroll = page.getByTestId('session-table-scroll');
      // 枠の高さは画面の高さまで(中で縦に流れる)
      const frame = (await scroll.boundingBox())!;
      expect(frame.height).toBeLessThanOrEqual(500);
      expect(await scroll.evaluate((e: El) => (e.scrollHeight as number) > (e.clientHeight as number))).toBe(true);
      await scroll.evaluate((e: El) => void (e.scrollTop = 200));
      await expect.poll(() => scroll.evaluate((e: El) => e.scrollTop as number)).toBeGreaterThan(0);
      const head = (await scroll.locator('thead th').first().boundingBox())!;
      expect(Math.abs(head.y - frame.y)).toBeLessThanOrEqual(2);
      // チェック欄の押す的(ラベル)は 24px 以上
      for (const sel of ['thead .chk label', 'tbody .chk label']) {
        const b = (await scroll.locator(sel).first().boundingBox())!;
        expect(Math.min(b.width, b.height), sel).toBeGreaterThanOrEqual(24);
      }
      // 選んだ件数は字の段にある大きさ(0.9375rem)
      expect(await style(page.getByTestId('selected-count'), 'fontSize')).toBe('15px');
      // 数値の列は右寄せの等幅数字
      const num = scroll.locator('tbody td.num').first();
      expect([await style(num, 'textAlign'), await style(num, 'fontVariantNumeric')]).toEqual(['right', 'tabular-nums']);
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });
});
