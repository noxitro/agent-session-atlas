// 概況タブの最初の節(Playwright の Chromium。生成した atlas.html を file:// で開く)。
//  a. 未判定: 主役の組の人手は「未判定」と判定の案内、AI の時間は表示中の全セッションの実働の合計(細い棒は描かない)。指標の 4 枚の値と月ごとの棒
//  b. 判定済みが下限未満: 人手は「—」と件数・下限の 1 文、比の行は出さない。AI 投入量 vs 推定人手工数の比も同じく「—」(同じページで食い違わない)
//  c. 判定済みが下限以上: 主役の組に 2 つの時間(比と同じ母集団)、比は組の下の小さな 1 行で、AI 投入量 vs 推定人手工数の欄と同じ値。主役の組がいちばん大きい字
//  d. プロジェクト上位の名前でそのプロジェクトに絞り込み、もう一度押すと解除。判定済みの無いプロジェクトでは主役の枠がその旨を出す
//  e. 「読み方」は閉じていて、押すと開く。1440×900 の最初の 1 画面に主役の枠と「どこで効くか」の見出しと表の頭が収まる
//  g. 1024×900 に主役の枠の全部が入る(4 つの問いの節の出方は ui/decision.test.ts)
import { spawnSync } from 'node:child_process';
import { copyFile, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { shotOnFailure } from './failure-shot.ts';
import { buildFixtureHome, FIXTURES, ROOT, cliCommand } from '../e2e/fixture-home.ts';
import { extractEmbedded } from '../packages/report/src/lib/embed.ts';
import { isLowConfidence, partialMonthText } from '../packages/report/src/lib/aggregate.ts';
import { EFFORT_RATIO_MIN_SESSIONS, SHORT_ACTIVE_TEXT, hoursRangeText, hoursText, ratioRangeText, ratioScopeText, ratioText, shortActive } from '../packages/report/src/lib/effort-ratio.ts';
import { int, percent } from '../packages/report/src/lib/format.ts';
import type { ReportData, SessionSummary } from '../packages/report/src/lib/types.ts';
import { effectTextLines } from './effect-lines.ts';

const WORK = join(ROOT, 'out', 'ui-overview');

function atlas(args: string[]): void {
  const r = spawnSync(...cliCommand(args), { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });
  expect(r.status, r.stdout + r.stderr).toBe(0);
}

const fileUrl = (p: string): string => `file:///${p.replace(/\\/g, '/')}`;

describe('概況の最初の節', () => {
  const out = join(WORK, 'out');
  const notes = join(WORK, 'notes');
  let close: () => Promise<void>;
  let browser: Browser;
  let page: Page;
  const problems: string[] = [];
  /** 判定の段階ごとの atlas.html(同じフォルダに置き、詳細ページへのリンクを保つ) */
  const html = { unjudged: join(out, 'atlas-unjudged.html'), few: join(out, 'atlas-few.html'), ratio: join(out, 'atlas.html') };
  const data: Partial<Record<keyof typeof html, ReportData>> = {};

  beforeAll(async () => {
    await rm(WORK, { recursive: true, force: true });
    let home: string;
    ({ home, close } = await buildFixtureHome(join(WORK, 'home')));
    atlas(['all', '--home', home, '--out', out, '--notes-dir', notes]);
    await copyFile(join(out, 'atlas.html'), html.unjudged);
    // 手書きの判定(fixture。合計に入るのは下限より少ない)
    atlas(['judge', 'import', join(FIXTURES, 'judgments-sample.json'), '--out', out]);
    await copyFile(join(out, 'atlas.html'), html.few);
    // 下限を超える数の判定(架空の値。手書きの判定の形を借りて、空でないセッションに付ける)
    const few = extractEmbedded<ReportData>(await readFile(html.few, 'utf8'));
    const sample = JSON.parse(await readFile(join(FIXTURES, 'judgments-sample.json'), 'utf8')) as { items: Record<string, unknown>[] };
    const ids = few.sessions.filter((s) => !s.empty).map((s) => s.id);
    expect(ids.length).toBeGreaterThan(EFFORT_RATIO_MIN_SESSIONS);
    const items = ids.map((id, i) => ({ ...sample.items[0], sessionId: id, humanEffort: { hours: 2 + i, low: 1 + i, high: 4 + i, confidence: 0.6, rationale: '検査用の架空の値' } }));
    const file = join(WORK, 'judgments-many.json');
    await writeFile(file, JSON.stringify({ ...sample, items }));
    atlas(['judge', 'import', file, '--out', out]);
    for (const k of Object.keys(html) as (keyof typeof html)[]) data[k] = extractEmbedded<ReportData>(await readFile(html[k], 'utf8'));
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

  const effect = () => page.getByTestId('effect');
  const shown = async (): Promise<number> => Number((await page.getByTestId('shown-count').innerText()).replace(/,/g, ''));
  /** 既定の絞り込み(空のセッションを除く)で数えるセッション */
  const visible = (d: ReportData): SessionSummary[] => d.sessions.filter((s) => !s.empty);
  /** 合計に入る判定(確信度の低い推定を除く)のあるセッション */
  const counted = (xs: SessionSummary[]): SessionSummary[] => xs.filter((s) => s.judgment?.hours != null && !isLowConfidence(s.judgment));

  it('a. 未判定: 「未判定」と判定の案内、AI の実働の合計だけを出し、対比の棒は描かない。指標の 4 枚と月ごとの棒', async () => {
    await page.goto(fileUrl(html.unjudged));
    await effect().waitFor({ state: 'visible' });
    expect(await effect().getAttribute('data-state')).toBe('unjudged');
    expect(await page.getByTestId('effect-human').innerText()).toBe('未判定');
    expect(await page.getByTestId('effect-ratio').count()).toBe(0);
    expect(await page.getByTestId('effect-ratio-line').count()).toBe(0);
    expect(await page.getByTestId('effect-unjudged').innerText()).toContain('atlas.bat で開いた画面の「判定する…」から実行できます');
    expect(await effect().locator('.track').count()).toBe(0);
    // 人手の推定が無いので、AI の時間は規模と推移の「実働時間」と同じ値と書き方(判定の有無に関わらず表示中の全セッション)
    expect(await page.getByTestId('effect-ai-total').innerText()).toBe(await page.getByTestId('metric-active').locator('.v').innerText());
    expect(await page.getByTestId('effect-times-of').innerText()).toMatch(new RegExp(`^AI が動いた時間は、表示中の全 ${int(visible(data.unjudged!).length)} セッションの合計`));
    expect(await page.getByTestId('effect-times-of').innerText()).not.toContain('LLM の推定');
    // 空の値(「未判定」)は主役の大きさにしない。主役の大きさは AI の時間の数
    const sz = (id: string): Promise<number> =>
      page.evaluate<number>(`(() => { const e = document.querySelector('[data-testid="${id}"]'); return parseFloat(getComputedStyle(e.querySelector('.num') ?? e).fontSize); })()`);
    expect(await sz('effect-human')).toBeLessThan(await sz('effect-ai-total'));
    // 判定の節は出さない(目次にも無い)
    expect(await page.locator('#judgments').count()).toBe(0);
    // 指標の 4 枚: セッションの数は表示中の件数、依頼の回数、AIU の記録の件数
    const xs = visible(data.unjudged!);
    expect(await page.locator('#overview .metric').count()).toBe(4);
    expect(await page.getByTestId('metric-sessions').locator('.v').innerText()).toBe(int(xs.length));
    expect(await page.getByTestId('metric-sessions').locator('.n').innerText()).toBe(`依頼 ${int(xs.reduce((a, s) => a + s.turns, 0))} 回`);
    const aiu = xs.filter((s) => s.tokens.nanoAiu != null).length;
    expect(await page.getByTestId('metric-aiu').locator('.n').innerText()).toContain(`記録あり ${int(aiu)} / ${int(xs.length)} セッション`);
    expect(await page.getByTestId('metric-friction').locator('a[href="#exec"]').count()).toBe(1);
    // 月ごとの棒: 月が 2 つ以上あれば、まとまりに role=img と月の範囲・最大の読み上げ、棒ごとに title
    const months = [...new Set(xs.map((s) => (s.createdAt ?? s.updatedAt ?? '').slice(0, 7)).filter(Boolean))].sort();
    expect(months.length).toBeGreaterThanOrEqual(2);
    const plot = page.getByTestId('metric-sessions').locator('[role="img"]');
    expect(await plot.getAttribute('aria-label')).toMatch(new RegExp(`^月別のセッション数。${months[0]} から ${months[months.length - 1]}、最大は \\d{4}-\\d{2} の \\d+`));
    expect(await plot.locator('[title]').first().getAttribute('title')).toMatch(/^\d{4}-\d{2}: \d+$/);
    // 過去の月の棒(記録)は、欠測の灰と違う色で塗る(記録のある月を欠測に見せない)
    const colors = await page.evaluate<{ bar: string; missing: string }>(
      `(() => { const d = document.createElement('div'); d.style.color = 'var(--missing)'; document.body.append(d); const missing = getComputedStyle(d).color; d.remove(); return { bar: getComputedStyle(document.querySelector('[data-testid="metric-sessions"] .b:not(.last)')).backgroundColor, missing }; })()`,
    );
    expect(colors.bar).not.toBe(colors.missing);
    // 月の値は表でも読める(行 = 月、列 = 4 つの指標)。棒と同じ月
    const table = page.getByTestId('metrics-months');
    expect(await table.getAttribute('open')).toBeNull();
    await table.locator('summary').click();
    expect(await table.locator('thead th').allInnerTexts()).toEqual(['月', 'セッション', '実働時間', 'AI 使用量(AIU)', '摩擦']);
    expect(await table.locator('tbody tr').count()).toBe(await plot.locator('[title]').count());
    expect(await table.locator('tbody tr th').first().innerText()).toBe(months[0]);
    // 記録期間の最後の日が月の途中なら、最後の月が途中までであることを、月の範囲の横と表の最後の行に出す
    const end = data.unjudged!.sessions.map((s) => s.createdAt ?? s.updatedAt ?? '').filter(Boolean).sort().at(-1);
    const mark = partialMonthText(months[months.length - 1], end);
    const caps = page.getByTestId('metric-sessions').getByTestId('month-partial');
    if (mark) {
      expect(mark).toMatch(/^\d+ 月は \d+ 日まで$/);
      expect(await caps.innerText()).toBe(`(${mark})`);
      expect(await plot.getAttribute('aria-label')).toContain(mark);
      expect(await table.locator('tbody tr').last().getByTestId('months-table-partial').innerText()).toBe(`(${mark})`);
    } else {
      expect(await caps.count()).toBe(0);
    }
    // 判定が無いレポート: 上の帯は「LLM は使っていません」のまま
    expect(await page.getByTestId('mast-llm').innerText()).toBe('GitHub Copilot のセッションログの集計(LLM は使っていません)');
  });

  it('b. 判定済みが下限未満: 比は「—」と件数・下限。AI 投入量 vs 推定人手工数の比も「—」', async () => {
    const xs = counted(visible(data.few!));
    const n = xs.length;
    const k = xs.filter((s) => s.activeMs != null).length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(EFFORT_RATIO_MIN_SESSIONS);
    await page.goto(fileUrl(html.few));
    await effect().waitFor({ state: 'visible' });
    expect(await effect().getAttribute('data-state')).toBe(k === 0 ? 'noActive' : 'few');
    // 主役の組の人手は「—」と理由、比の行は出さない
    expect(await page.getByTestId('effect-human').innerText()).toBe('—');
    expect(await page.getByTestId('effect-ratio').count()).toBe(0);
    expect(await page.getByTestId('effect-ratio-line').count()).toBe(0);
    // 件数は合計に入れた推定の数と、そのうち実働の記録がある数(推定が覆う範囲の「判定済み」と言葉を分ける)
    expect(await page.getByTestId('effect-ratio-why').innerText()).toBe(
      k === n ? `合計に入れた推定が ${n} 件のため、比は出していません(下限 ${EFFORT_RATIO_MIN_SESSIONS} 件)。` : `実働の記録がある推定が ${k} 件のため(合計に入れた推定 ${n} 件のうち)、比は出していません(下限 ${EFFORT_RATIO_MIN_SESSIONS} 件)。`,
    );
    // 推定の値を出さないので、枠に推定の文は付けない。限定の文の詳しい版(用語の説明の言い方)は「読み方」に
    expect(await page.getByTestId('effect-ratio-note').count()).toBe(0);
    expect(await page.getByTestId('effect-explain').textContent()).toContain('人が付き添った時間や確認の手間は AI の実働に含まれないため、削減量そのものではなく目安です');
    expect(await page.getByTestId('effect-ratio-range').count()).toBe(0);
    // 判定を取り込んだレポート: 上の帯とフッターは、集計に LLM を使っていないことと判定を取り込んだことを書き分ける
    expect(await page.getByTestId('mast-llm').innerText()).toContain('集計に LLM は使っていません。推定人手工数などの判定だけ、外部の LLM の結果を取り込んでいます');
    expect(await page.locator('footer').innerText()).toContain('推定人手工数などの判定だけ、外部の LLM の結果を取り込んでいます');
    // AI の時間は、判定の有無に関わらず表示中の全セッションの実働の合計(規模と推移の実働時間と同じ値)。細い棒は描かない
    expect(await page.getByTestId('effect-ai-total').innerText()).toBe(await page.getByTestId('metric-active').locator('.v').innerText());
    expect(await page.getByTestId('effect-times-of').innerText()).toMatch(/^AI が動いた時間は、表示中の全 [\d,]+ セッションの合計/);
    expect(await effect().locator('.track').count()).toBe(0);
    expect(await page.getByTestId('judgments-ratio').innerText()).toBe('—');
    // 推定が覆う範囲(枠から「信じてよいか」の先頭の行へ): 判定済み(確信度の低いものも含む)/ 表示中
    const judged = visible(data.few!).filter((s) => s.judgment?.hours != null).length;
    expect(await page.getByTestId('effect-cover').count()).toBe(0);
    expect(await page.getByTestId('trust-cover').innerText()).toContain(`判定済み ${judged} / ${int(visible(data.few!).length)} セッション`);
    // 確信度の低い推定(fixture には 1 件ある)も「信じてよいか」の 2 つの時間と比の母集団の行に
    expect(await effect().getByTestId('effort-uncertain').count()).toBe(0);
    expect(await page.getByTestId('trust-uncertain').innerText()).toMatch(/^確信度の低い推定 \d+ セッション\(計 [\d,.]+ 時間\)は入れていません$/);
    // プロジェクトごとの表: 合計に入れる推定が無い行(確信度の低い推定だけ)の AI の実働は「0秒」ではなく「—」
    const bases = await page.getByTestId('judgments-row-base').allInnerTexts();
    const ais = await page.getByTestId('judgments-row-ai').allInnerTexts();
    expect(bases.length).toBe(ais.length);
    expect(bases.some((b) => b.startsWith('0 /'))).toBe(true);
    bases.forEach((b, i) => {
      if (b.startsWith('0 /')) expect(ais[i]).toBe('—');
    });
    expect(ais).not.toContain('0秒');
  });

  it('c. 判定済みが下限以上: 比を主役の数字に出し、AI 投入量 vs 推定人手工数の欄と同じ値。行ごとの比は下限未満なら「—」と注記', async () => {
    const all = counted(visible(data.ratio!));
    // 比の母集団: 合計に入れた推定のうち、実働の記録もあるセッション(分子と分母を同じセッションで数える)
    const xs = all.filter((s) => s.activeMs != null);
    expect(xs.length).toBeGreaterThanOrEqual(EFFORT_RATIO_MIN_SESSIONS);
    const human = xs.reduce((a, s) => a + s.judgment!.hours!, 0);
    const active = xs.reduce((a, s) => a + s.activeMs!, 0) / 3_600_000;
    const expected = ratioText(human / active);
    const low = xs.reduce((a, s) => a + (s.judgment!.low ?? s.judgment!.hours!), 0);
    const high = xs.reduce((a, s) => a + (s.judgment!.high ?? s.judgment!.hours!), 0);
    const expectedRange = ratioRangeText({ low: low / active, high: high / active });
    const judgedN = visible(data.ratio!).filter((s) => s.judgment?.hours != null).length;
    // 「約」付きで、10 以上は整数(推定の幅があるので細かい桁を出さない)
    expect(expected).toMatch(/^約 [\d,.]+ 倍$/);
    await page.goto(fileUrl(html.ratio));
    await effect().waitFor({ state: 'visible' });
    expect(await effect().getAttribute('data-state')).toBe('ratio');
    expect(await page.getByTestId('effect-ratio').innerText()).toBe(expected);
    expect(await page.getByTestId('judgments-ratio').innerText()).toBe(expected);
    // 比の幅(推定の幅の下端・上端 ÷ AI の実働)を主役の数字の下と、AI 投入量 vs 推定人手工数の欄に同じ書き方で
    expect(await page.getByTestId('effect-ratio-range').innerText()).toBe(expectedRange);
    expect(await page.getByTestId('judgments-ratio-range').innerText()).toBe(expectedRange);
    // 主役の数字の近くには、何件の合計か(表示中の何 % か)だけを 1 行で(大きな数字だけを読む人が全体の比と受け取らないように)。
    // 比の母集団・合計に入れた推定・判定済みの違いの 1 文は「信じてよいか」の 2 つの時間と比の母集団の行に
    expect(await page.getByTestId('effect-ratio-scope').count()).toBe(0);
    expect(await page.getByTestId('effect-times-of').innerText()).toBe(`推定のある ${int(xs.length)} セッション(表示中の ${percent(xs.length, visible(data.ratio!).length)})の合計。LLM の推定で、削減量ではなく目安です。`);
    expect(await page.getByTestId('trust-ratio-scope').innerText()).toBe(
      ratioScopeText({ sessions: visible(data.ratio!).length, judgedSessions: judgedN, humanSessions: all.length, ratioBase: { sessions: xs.length, hours: human, low, high, activeMs: active * 3_600_000 } }),
    );
    expect(await page.getByTestId('trust-ratio-scope').innerText()).toMatch(new RegExp(`^表示中 ${int(visible(data.ratio!).length)} セッションのうち、`));
    if (xs.length < all.length) {
      expect(await page.getByTestId('trust-ratio-scope').innerText()).toContain(`実働の記録がある ${int(xs.length)} 件(`);
      expect(await page.getByTestId('trust-ratio-scope').innerText()).toContain(`で比べています(合計に入れた推定 ${int(all.length)} 件のうち`);
      // 合計に入れた推定全体の合計は、主役の組と別に「信じてよいか」の同じ行の補足に
      expect(await page.getByTestId('trust').getByTestId('effort-total').innerText()).toContain(`合計に入れた推定 ${int(all.length)} セッションの推定人手工数は計`);
    }
    expect(await effect().getByTestId('effort-total').count()).toBe(0);
    // 主役の組: 2 つの時間は比と同じ母集団(推定と実働の記録の両方があるセッション)の合計。母集団は組のすぐ下の共通の 1 行
    expect(await page.getByTestId('effect-human').innerText()).toBe(hoursText(human));
    expect(await page.getByTestId('effect-human-range').innerText()).toBe(`幅 ${hoursRangeText(low, high)}`);
    expect(await page.getByTestId('effect-ai').innerText()).toBe(hoursText(active));
    expect(await page.getByTestId('effect-ai-scope').count()).toBe(0);
    expect(await page.getByTestId('effect-time-human').innerText()).toContain('人手でやった場合(LLM の推定)');
    expect(await page.getByTestId('effect-time-human').locator('.est-tag').innerText()).toBe('推定');
    expect(await page.getByTestId('effect-time-ai').innerText()).toContain('AI が動いた時間(記録)');
    expect(await effect().locator('.times').innerText()).not.toMatch(/浮いた|削減/);
    // 値の下の細い棒は同じ物差し(推定 = 淡い塗りとひげ、記録 = 濃い塗り)。値の字は繰り返さない
    for (const c of ['.bar.est', '.whisker', '.bar.rec']) expect(await effect().locator(`.times ${c}`).count(), c).toBe(1);
    // AI の実働が分・秒で書く長さなら、比の行に注意の印と言葉(比は消さない)
    const short = page.getByTestId('effect-ratio-short');
    expect(await short.count()).toBe(shortActive(active) ? 1 : 0);
    if (shortActive(active)) {
      expect(await short.innerText()).toContain(SHORT_ACTIVE_TEXT);
      expect(await short.locator('svg').count()).toBe(1);
    }
    // 判定の出所は、各判定の記録から数えた件数(枠から「信じてよいか」の判定の出所の行へ)
    expect(await effect().locator('.hero-src').count()).toBe(0);
    expect(await page.getByTestId('trust-origin').locator('td').innerText()).toMatch(/^(判定: .+ \d+ 件|最後の判定: )/);
    // 推定が覆う範囲を実働でも(判定済みの実働 ÷ 表示中の実働。実働の記録が無いセッションはどちらにも入れない)。「信じてよいか」の先頭の行
    const vis = visible(data.ratio!);
    const noActive = vis.filter((s) => s.activeMs == null).length;
    expect(await page.getByTestId('effect-cover-active').count()).toBe(0);
    const cover = await page.getByTestId('trust-cover-active').innerText();
    expect(cover).toMatch(/^実働では .+ \/ .+\(\d+(\.\d)?%\)/);
    if (noActive > 0) expect(cover).toContain(`。実働の記録が無い ${int(noActive)} セッションは除く)`);
    expect(await page.getByTestId('metric-active-scope').innerText()).toContain(`表示中 ${int(visible(data.ratio!).length)} 件の合計`);
    // 1 時間未満の時間は、表や指標と同じ分・秒の書き方(「0.01 時間未満」「0.16 時間」とは書かない)
    const ai = await page.getByTestId('effect-ai').innerText();
    if (shortActive(active)) expect(ai).toMatch(/^\d+(秒|分)$/);
    else expect(ai).toMatch(/^[\d,.]+ 時間$/);
    expect(ai).not.toContain('時間未満');
    // 比の読み方の文(1 を超えるほど…)と限定の文の詳しい版は「読み方」に(枠には出さない)
    expect(await page.getByTestId('effect-ratio-hint').count()).toBe(0);
    expect(await page.getByTestId('effect-ratio-note').count()).toBe(0);
    expect(await effect().locator('.card').innerText()).not.toContain('1 を超えるほど');
    const explainText = await page.getByTestId('effect-explain').textContent();
    expect(explainText).toContain('1 を超えるほど、人手より短い時間で済んだと推定されます');
    expect(explainText).toContain('人が付き添った時間や確認の手間は AI の実働に含まれないため、削減量そのものではなく目安です');
    // AI 投入量 vs 推定人手工数の比の欄も同じ判定で注意
    expect(await page.getByTestId('judgments-ratio-short').count()).toBe(shortActive(active) ? 1 : 0);
    expect(await page.getByTestId('judgments-ratio-hint').count()).toBe(shortActive(active) ? 0 : 1);
    // 母集団の行は値ごとに繰り返さず、2 つの時間の下に 1 回だけ(上の effect-times-of)
    for (const id of ['effect-human-of', 'effect-ai-of']) expect(await page.getByTestId(id).count(), id).toBe(0);
    // 枠の中の文は短い行だけ(前の版の 20 行ほどから減らした)。費用の換算の前提は「信じてよいか」に
    expect(await effectTextLines(page)).toBeLessThanOrEqual(12);
    expect(await page.getByTestId('effect-cost-note').count()).toBe(0);
    expect(await page.getByTestId('trust-cost').innerText()).toContain('請求額ではありません');
    // 比の行の項目名は用語の説明(推定人手工数 ÷ AI の実働)へのリンク
    expect(await page.getByTestId('effect-ratio-line').locator('a.ratio-k').innerText()).toBe('推定人手工数 ÷ AI の実働');
    expect(await page.getByTestId('effect-ratio-line').locator('a.ratio-k').getAttribute('href')).toBe('glossary.html#human-vs-ai');
    // 主役の組(2 つの時間の数)がこの画面でいちばん大きい字。比の行は本文の大きさ以下
    const sizes = await page.evaluate<{ inTimes: boolean; t: string; s: number }[]>(
      `[...document.querySelectorAll('#main *')].filter((e) => e.offsetParent && e.childElementCount === 0 && e.textContent.trim()).map((e) => ({ inTimes: !!e.closest('[data-testid="effect-times"]'), t: e.closest('[data-testid]')?.dataset.testid ?? '', s: parseFloat(getComputedStyle(e).fontSize) }))`,
    );
    const max = Math.max(...sizes.map((x) => x.s));
    const top = sizes.filter((x) => x.s === max);
    expect(top.every((x) => x.inTimes)).toBe(true);
    expect(top.map((x) => x.t).sort()).toEqual(['effect-ai', 'effect-human']);
    expect(max).toBeGreaterThanOrEqual(48);
    const ratioSize = await page.evaluate<number>(`parseFloat(getComputedStyle(document.querySelector('[data-testid="effect-ratio"]')).fontSize)`);
    expect(ratioSize).toBeLessThanOrEqual(14);
    // fixture のプロジェクトはどれも 1 セッション: 行の比は下限未満なので —
    const rows = await page.getByTestId('judgments-row-ratio').allInnerTexts();
    expect(rows.length).toBeGreaterThan(0);
    // 「—」の下は短い理由(件数不足)。届かない理由の全文は「読み方」
    expect(new Set(rows.map((r) => r.split('\n')[0]))).toEqual(new Set(['—']));
    expect(new Set(rows.map((r) => r.split('\n')[1]))).toEqual(new Set(['件数不足']));
    expect(await page.getByTestId('judgments-ratio-few').textContent()).toContain(`${EFFORT_RATIO_MIN_SESSIONS} 件に届かない行`);
    // 詳細ページの 1 セッションの比: 実働が分かるセッションは概況と同じ書き方、実働の記録が無いセッションは比を出さずに理由
    const withActive = xs.find((s) => s.activeMs! > 0)!;
    await page.goto(fileUrl(join(out, withActive.href)));
    const r = withActive.judgment!;
    const aiHours = withActive.activeMs! / 3_600_000;
    expect(await page.getByTestId('detail-ratio').innerText()).toContain(`推定人手工数は AI の実働の${ratioText(r.hours! / aiHours)}(${ratioRangeText({ low: r.low! / aiHours, high: r.high! / aiHours })})。`);
    // 1 セッションの AI の実働が分・秒で書く長さなら、比の文の横に注意の印と言葉(概況と同じ判定・同じ言葉)。「1 を超えるほど」の文は無い
    const detailShort = page.getByTestId('detail-ratio').getByTestId('detail-ratio-short');
    expect(await detailShort.count()).toBe(shortActive(aiHours) ? 1 : 0);
    if (shortActive(aiHours)) {
      expect(await detailShort.innerText()).toContain(SHORT_ACTIVE_TEXT);
      expect(await detailShort.locator('svg').count()).toBe(1);
    }
    expect(await page.getByTestId('detail-ratio').innerText()).not.toContain('1 を超えるほど');
    const noActiveSession = all.find((s) => s.activeMs == null);
    if (noActiveSession) {
      await page.goto(fileUrl(join(out, noActiveSession.href)));
      expect(await page.getByTestId('detail-ratio-why').innerText()).toBe('このセッションには AI の実働の記録が無いため、比は出していません。');
      expect(await page.getByTestId('detail-ratio').count()).toBe(0);
    }
  });

  it('d. プロジェクト上位の名前で絞り込み、もう一度押すと解除。判定済みの無いプロジェクトでは主役の枠がその旨を出す', async () => {
    await page.goto(fileUrl(html.ratio));
    const top = page.getByTestId('top-projects');
    await top.waitFor({ state: 'visible' });
    expect(await top.getAttribute('data-mode')).toBe('effort');
    expect(await top.locator('.legend li').allInnerTexts()).toEqual(['人手でやった場合(LLM の推定)推定', 'AI の実働(記録)']);
    // 値はどちらが何かを言葉で。推定の棒には幅のひげ
    expect(await top.locator('.row .val').first().innerText()).toMatch(/^推定 .+ 時間 \/ AI .+$/);
    expect(await top.locator('.row').first().locator('.whisker').count()).toBe(1);
    const picks = top.getByTestId('top-project-pick');
    expect(await picks.count()).toBe(5);
    const all = await shown();
    const first = picks.first();
    const key = (await first.getAttribute('title'))!;
    await first.click();
    await expect.poll(shown).toBe(visible(data.ratio!).filter((s) => s.project === key).length);
    expect(await top.locator('.row.current').getAttribute('data-project')).toBe(key);
    expect(await top.locator('.row.current').innerText()).toContain('絞り込み中(もう一度押すと解除)');
    await top.locator('.row.current').getByTestId('top-project-pick').click();
    await expect.poll(shown).toBe(all);
    // 判定済みの無いプロジェクト(未判定の段階の atlas.html では判定の無いセッション)
    const none = visible(data.few!).find((s) => s.judgment == null)!;
    await page.goto(fileUrl(html.few) + `#project=${encodeURIComponent(none.project)}`);
    await expect.poll(() => effect().getAttribute('data-state')).toBe('none-in-filter');
    expect(await page.getByTestId('effect-none').innerText()).toContain('この絞り込みには判定済みのセッションがありません');
    // 判定の無いプロジェクトだけなので、プロジェクト上位は実働時間の順(棒 1 本)
    expect(await top.getAttribute('data-mode')).toBe('active');
    expect(await top.locator('.legend').count()).toBe(0);
  });

  it('e. 「読み方」は閉じていて、押すと開く。1440×900 の最初の 1 画面に主役の枠と「どこで効くか」の見出しが収まる', async () => {
    await page.goto(fileUrl(html.ratio));
    await effect().waitFor({ state: 'visible' });
    // 指標の 4 枚は 4 つの問いの後ろ(最初の 1 画面から外れてよい)
    for (const sel of ['#effect .card', '#where-h']) {
      const box = (await page.locator(sel).boundingBox())!;
      expect(box.y + box.height, sel).toBeLessThanOrEqual(900);
    }
    const ex = page.getByTestId('effect-explain');
    expect(await ex.getAttribute('open')).toBeNull();
    expect(await ex.locator('.explain-body').isVisible()).toBe(false);
    // 印は見出しの行の右(見出しと同じ高さ)
    const h = (await page.locator('#effect-h').boundingBox())!;
    const s = (await ex.locator('summary').boundingBox())!;
    expect(Math.abs(s.y + s.height / 2 - (h.y + h.height / 2))).toBeLessThan(4);
    expect(s.x).toBeGreaterThan(h.x + h.width);
    await ex.locator('summary').click();
    expect(await ex.getAttribute('open')).not.toBeNull();
    expect(await ex.locator('.explain-body').innerText()).toContain('未判定のセッションは両側の比較から除いています');
    // 開いた中身は見出しの下に幅いっぱい
    const body = (await ex.locator('.explain-body').boundingBox())!;
    expect(body.y).toBeGreaterThan(h.y + h.height);
    expect(body.width).toBeGreaterThan(600);
    await ex.locator('summary').click();
    expect(await ex.getAttribute('open')).toBeNull();
    // 「読み方」の開閉は地の色だけでなく山形の印の向きでも分かる(開くと上向き = 180 度回す)
    const turn = (): Promise<string> => page.evaluate<string>(`getComputedStyle(document.querySelector('[data-testid="effect-explain"] summary .chev')).transform`);
    await expect.poll(turn).toBe('none');
    await ex.locator('summary').click();
    await expect.poll(turn).toMatch(/^matrix\(-1, /);
    await ex.locator('summary').click();
    await expect.poll(turn).toBe('none');
    // 残存の節は、評価ではないことを畳まずに見せる(この fixture に照合があれば)
    if (await page.locator('#retention').count()) expect(await page.locator('#retention .section-head > p').innerText()).toContain('採用の意図や良し悪しではありません');
  });

  it('f. 件数と「解除」は、どのタブでも 1440×900 の最初の 1 画面にある(サイドバーの目次の上)。390px の上部の行では今のタブが隠れない', async () => {
    // 絞り込みを 1 つ効かせて(「K 条件で絞り込み中」と「解除」が出る状態)
    await page.goto(fileUrl(html.ratio) + `#project=${encodeURIComponent(visible(data.ratio!)[0].project)}`);
    await page.getByTestId('shown-count').waitFor({ state: 'visible' });
    for (const t of ['overview', 'tasks', 'breakdown', 'list'] as const) {
      // 広い幅では本文のタブの帯を出さないので、目次のタブで切り替える
      await page.getByTestId(`toc-tab-${t}`).click();
      await page.evaluate('window.scrollTo(0, 0)');
      for (const sel of ['[data-testid="shown-count"]', '.status .active.on', '.status .btn']) {
        const box = (await page.locator(sel).boundingBox())!;
        expect(box, `${t} ${sel}`).not.toBeNull();
        expect(box.y + box.height, `${t} ${sel}`).toBeLessThanOrEqual(900);
      }
      // 目次より上
      const status = (await page.locator('.status').boundingBox())!;
      const toc = (await page.locator('nav.toc').boundingBox())!;
      expect(status.y + status.height).toBeLessThanOrEqual(toc.y);
    }
    expect(await page.locator('.status .count').getAttribute('aria-live')).toBe('polite');
    await page.setViewportSize({ width: 390, height: 800 });
    try {
      await page.goto(fileUrl(html.ratio));
      await page.getByTestId('toc-tab-overview').click();
      // 節のリンクの行を右端まで流しても、今のタブ(概況)は行の先頭に見えたまま
      await page.evaluate("document.querySelector('nav.toc').scrollLeft = 99999");
      const current = page.locator('.toc-tabs a[aria-current="page"]');
      expect(await current.innerText()).toBe('概況');
      const box = (await current.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      // 留めたタブの上に、流れた節のリンクが重ならない(タブの位置で、いちばん上に見えるのがタブ自身)
      const hit = await page.evaluate<boolean>(`(() => { const a = document.querySelector('.toc-tabs a[aria-current="page"]'); const r = a.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return a.contains(e); })()`);
      expect(hit).toBe(true);
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  it('g. 1024px でも、1024×900 に主役の枠の全部が入る。上の帯は製品名の右から続けて流す', async () => {
    try {
      for (const [height, sel] of [[900, '#effect .card']] as const) {
        await page.setViewportSize({ width: 1024, height });
        await page.goto(fileUrl(html.ratio));
        await effect().waitFor({ state: 'visible' });
        await page.evaluate('window.scrollTo(0, 0)');
        expect(await effect().getAttribute('data-state')).toBe('ratio');
        const box = (await page.locator(sel).boundingBox())!;
        expect(box.y + box.height, `${height} ${sel}`).toBeLessThanOrEqual(height);
      }
      // 上の帯: 生成日時などの 1 行は製品名と同じ行から始まる(製品名の下に別の行を立てない)
      const h1 = (await page.locator('.mast-title h1').boundingBox())!;
      const sub = await page.locator('.mast-sub').evaluate((el) => {
        const r = el.getClientRects()[0];
        return { x: r.x, y: r.y };
      });
      expect(sub.x).toBeGreaterThan(h1.x + h1.width);
      expect(Math.abs(sub.y - h1.y)).toBeLessThan(12);
      // タブの中身の上端は整数の px(目次のタブを押して中身の先頭を上端の近くへ送ったときにずれない)。本文の上にタブの帯は無い(どの幅でも)
      const panelTop = (): Promise<number> => page.locator('[data-tab-panel="overview"]').evaluate((el) => el.getBoundingClientRect().top + (el.ownerDocument.defaultView?.scrollY ?? 0));
      expect(await page.getByTestId('report-tabs').count()).toBe(0);
      const top = await panelTop();
      expect(Math.abs(top - Math.round(top))).toBeLessThan(0.01);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('.toc-tabs').waitFor({ state: 'visible' });
      const narrowTop = await panelTop();
      expect(Math.abs(narrowTop - Math.round(narrowTop))).toBeLessThan(0.01);
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });
});
