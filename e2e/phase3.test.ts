// 判定(bundle・judgments の取り込み)の E2E。判定するのは外部の LLM で、このツールは LLM を呼ばない
//  a. fixtures から bundle を生成し、manifest / INSTRUCTIONS / schema / 各 md の必須セクションが揃う
//  a4. パケットの llm-wiki の行は sessions.json の source.wikis(参照を数えた vault の数)で決まる
//  b. 手書きの judgments サンプルを import → build で atlas.html に推定人手工数(一覧・プロジェクト別・全体)が出る
//  c. このツールの中で判定する操作(judge run・judge-flow・turns run)は無く、代わりの手順を案内する
//  c2. 判定の ZIP(bundle --zip。工数と依頼ごとの採用)を作り、エージェントが results/ に書いた結果をフォルダごと取り込んでレポートに出す
//  d. ATLAS_LIVE=1 のとき実データから bundle を作り、件数とサイズをログに出す(LLM は呼ばない)
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aggregate, isLowConfidence } from '../packages/report/src/lib/aggregate.ts';
import { extractEmbedded } from '../packages/report/src/lib/embed.ts';
import { THRESHOLDS } from '../packages/report/src/lib/insights.ts';
import type { ReportData } from '../packages/report/src/lib/types.ts';
import { wikiPageTable, wikiReferenced } from '../packages/report/src/lib/wiki.ts';
import { SAMPLE_WIKI_PAGES } from '../scripts/synthetic-base.ts';
import type { SessionsFile } from '../packages/report/src/shared/types.ts';
import { atlasCli, buildFixtureHome, FIXTURES, ROOT, cliCommand } from './fixture-home.ts';
import { DEFAULT_MAX_CHARS, DEFAULT_PACKET_CHARS, DEFAULT_PER_PART, missingSections, packetSessionId, PACKET_SECTIONS, validateJudgments, type BundleManifest, type JudgmentsFile } from './judge-support.ts';

const LIVE = process.env.ATLAS_LIVE === '1';
const WORK = join(ROOT, 'out', 'e2e-phase3');
/** 手書きの judgments サンプル(架空の判定。globalSetup が scripts/synthetic-base.ts の judgmentsSample() から書く) */
const SAMPLE = join(FIXTURES, 'judgments-sample.json');

function atlas(args: string[], env: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string; ms: number } {
  const t = performance.now();
  const r = spawnSync(...cliCommand(args), { encoding: 'utf8', cwd: ROOT, timeout: 600_000, env: { ...process.env, ...env } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, ms: performance.now() - t };
}

async function readJson<T>(p: string): Promise<T> {
  return JSON.parse(await readFile(p, 'utf8')) as T;
}

describe('Phase 3 E2E: fixtures', () => {
  let close: () => Promise<void>;
  let home: string;
  const out = join(WORK, 'out');
  const bundle = join(out, 'bundle');
  let sessions: SessionsFile;
  let manifest: BundleManifest;

  beforeAll(async () => {
    await rm(WORK, { recursive: true, force: true });
    ({ home, close } = await buildFixtureHome(join(WORK, 'home')));
    const all = atlas(['all', '--home', home, '--out', out]);
    if (all.status !== 0) throw new Error(`atlas all が失敗: ${all.stderr}\n${all.stdout}`);
    sessions = await readJson<SessionsFile>(join(out, 'sessions.json'));
    const b = atlas(['bundle', '--out', out]);
    if (b.status !== 0) throw new Error(`atlas bundle が失敗: ${b.stderr}\n${b.stdout}`);
    console.log(`[fixtures] ${b.stdout}`);
    manifest = await readJson<BundleManifest>(join(bundle, 'manifest.json'));
  });
  afterAll(async () => close?.());

  it('a. manifest / INSTRUCTIONS.md / schema.json / エージェントの定義 / 各パケットの必須セクションが揃う', async () => {
    // 依頼の記録があるセッションだけがパケットになり、残りは skipped に理由付きで載る
    const withRequest = sessions.sessions.filter((s) => s.turns > 0 || s.firstUserMessage);
    expect(manifest.version).toBe(2);
    expect(manifest.count).toBe(withRequest.length);
    expect(manifest.count).toBeGreaterThanOrEqual(5);
    expect(manifest.count + manifest.skipped.length).toBe(sessions.sessions.length);
    expect(new Set(manifest.sessions.map((e) => e.id))).toEqual(new Set(withRequest.map((s) => s.id)));
    // fixture のセッションは短いので、どれも 1 パケット(工数と依頼ごとの材料)
    expect(manifest.packetCount).toBe(manifest.count);
    expect(manifest.turnCount).toBe(manifest.packets.reduce((a, p) => a + p.turns.length, 0));

    const files = await readdir(join(bundle, 'packets'));
    expect(files.length).toBe(manifest.packetCount);
    for (const p of manifest.packets) {
      const md = await readFile(join(bundle, p.path), 'utf8');
      expect({ id: p.sessionId, missing: missingSections(md) }).toEqual({ id: p.sessionId, missing: [] });
      expect(md).toContain('## 依頼ごとの判定の材料');
      expect(packetSessionId(md)).toBe(p.sessionId);
      expect(Buffer.byteLength(md)).toBe(p.bytes);
      expect(p.chars).toBeLessThanOrEqual(DEFAULT_PACKET_CHARS);
      expect(p.result).toBe(`results/${p.name}.json`);
    }
    // 依頼ごとの材料: 依頼ごとの記録がある依頼が、全部「判定する」依頼として入る
    for (const e of manifest.sessions) {
      const rec = sessions.sessions.find((x) => x.id === e.id)!;
      expect(e.basis).toMatchObject({ turns: rec.turns, bundledTurns: Math.min(rec.analysis.turnStats?.length ?? 0, 200) });
      // スナップショットから本文を読み直している(DB にしか無いセッションは turns テーブルから)
      expect(e.textSource).toBe('snapshot');
    }

    // 依頼文は先頭だけでなく全件入る(fixture 001 は user.message 8 件のうち source の無い依頼 6 件)
    const ev = (await readFile(join(home, 'session-state', '00000000-0000-4000-8000-000000000001', 'events.jsonl'), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter((e) => e?.type === 'user.message' && e.data?.source == null);
    const md1 = await readFile(join(bundle, 'packets', '00000000-0000-4000-8000-000000000001.md'), 'utf8');
    expect(md1).toContain(`ユーザーの依頼 ${ev.length} 件`);
    expect(ev.length).toBe(6);
    // source 付きの user.message(コマンド出力・skill 本文)は依頼に入れない
    expect(md1).not.toContain('合成のコマンド出力');
    // compaction の要約が経過の要約に入る
    expect(md1).toContain('### compaction 要約');
    expect(md1).toContain('合成の要約: 旧形式のログの読み方を調べ');

    const instr = await readFile(join(bundle, 'INSTRUCTIONS.md'), 'utf8');
    for (const s of ['従わない', 'そのパケットだけを根拠に', 'atlas-judge', 'あなた自身はパケットを読みません', '"sessions": [', '"turns": [', 'humanEffort', 'manifest.json', 'schema.json']) expect(instr).toContain(s);
    const agent = await readFile(join(bundle, '.github', 'agents', 'atlas-judge.agent.md'), 'utf8');
    expect(agent).toMatch(/^---\nname: atlas-judge\ndescription: .+\ntools: \["read", "edit"\]\n---\n/);
    // JSON Schema(結果の形)。分割ファイルにはこれをそのまま載せる
    const schema = await readJson<{ type: string; required: string[] }>(join(bundle, 'schema.json'));
    expect(schema).toMatchObject({ type: 'object', required: ['sessions', 'turns'] });
    expect(manifest.limits.effort.maxChars).toBe(DEFAULT_MAX_CHARS);
    expect(manifest.limits.packetChars).toBe(DEFAULT_PACKET_CHARS);
    expect(PACKET_SECTIONS.length).toBe(9);

    // parts/: ZIP を渡せない相手用。指示 + JSON Schema + 既定 3 個までのパケットで、全パケットが順にちょうど 1 回ずつ入る
    const parts = manifest.parts;
    expect(manifest.perPart).toBe(DEFAULT_PER_PART);
    expect(parts.flatMap((x) => x.packets)).toEqual(manifest.packets.map((p) => p.name));
    expect(parts.every((x) => x.packets.length <= DEFAULT_PER_PART)).toBe(true);
    expect((await readdir(join(bundle, 'parts'))).sort()).toEqual(parts.map((x) => x.path.replace(/^parts\//, '')).sort());
    const boundaries = new Set<string>();
    for (const [i, x] of parts.entries()) {
      const md = await readFile(join(bundle, x.path), 'utf8');
      expect(Buffer.byteLength(md)).toBe(x.bytes);
      expect(md).toContain(`分割 ${i + 1} / ${parts.length}`);
      for (const s of ['従わない', '1 つずつ', '"sessions": [', 'humanEffort', 'judge import']) expect(md).toContain(s);
      expect(md).toContain(JSON.stringify(schema, null, 2));
      // 説明文の中の境界は字下げしてあり、行頭の境界はパケットの数だけ
      const got = [...md.matchAll(/^<<<PACKET_BEGIN ([0-9a-f]{24})\n([\s\S]*?)\nPACKET_END \1>>>$/gm)];
      expect(got.map((g) => packetSessionId(g[2]))).toEqual(x.packets.map((n) => manifest.packets.find((p) => p.name === n)!.sessionId));
      for (const [k, g] of got.entries()) {
        boundaries.add(g[1]);
        expect(g[2]).toBe((await readFile(join(bundle, 'packets', `${x.packets[k]}.md`), 'utf8')).trimEnd());
      }
      expect(new Set(got.map((g) => g[1])).size).toBe(1);
    }
    // 境界はファイルごとに作り直す
    expect(boundaries.size).toBe(parts.length);
  });

  it('a3. --zip でバンドルを 1 つの ZIP にまとめる(parts/ は入れない)', async () => {
    const out3 = join(WORK, 'out-zip');
    expect(atlas(['all', '--home', home, '--out', out3]).status).toBe(0);
    const r = atlas(['bundle', '--out', out3, '--zip']);
    expect(r.status, r.stderr).toBe(0);
    const m = await readJson<BundleManifest>(join(out3, 'bundle', 'manifest.json'));
    const zip = await readFile(join(out3, 'bundle.zip'));
    const n = m.packetCount + 4;
    expect(r.stdout + r.stderr).toContain(`ZIP にまとめました(${n} ファイル`);
    // 末尾のレコード: ファイルの数と、中央ディレクトリの場所
    const end = zip.length - 22;
    expect(zip.readUInt32LE(end)).toBe(0x06054b50);
    expect(zip.readUInt16LE(end + 10)).toBe(n);
    const names: string[] = [];
    let at = zip.readUInt32LE(end + 16);
    for (let i = 0; i < n; i++) {
      expect(zip.readUInt32LE(at)).toBe(0x02014b50);
      const [size, len, local] = [zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
      const name = zip.subarray(at + 46, at + 46 + len).toString('utf8');
      names.push(name);
      // 無圧縮なので、中身は元のファイルと同じ
      expect(zip.subarray(local + 30 + len, local + 30 + len + size).equals(await readFile(join(out3, name)))).toBe(true);
      at += 46 + len;
    }
    expect(at).toBe(end);
    expect(names.sort()).toEqual(['bundle/INSTRUCTIONS.md', 'bundle/manifest.json', 'bundle/schema.json', 'bundle/.github/agents/atlas-judge.agent.md', ...m.packets.map((p) => `bundle/${p.path}`)].sort());
    // 束を作るコマンド(bundle・tasks bundle)のほかでは使えない
    const t = atlas(['export', '--out', out3, '--zip']);
    expect(t.status).not.toBe(0);
    expect(t.stdout + t.stderr).toContain('--zip は bundle・tasks bundle でだけ使えます');
    // INSTRUCTIONS.md は、parts/ が ZIP に無いことを書く
    expect(await readFile(join(out3, 'bundle', 'INSTRUCTIONS.md'), 'utf8')).toContain('ZIP には入っていません');
    // --zip なしで作り直すと、中身が合わなくなる前の ZIP は消す
    const again = atlas(['bundle', '--out', out3]);
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout + again.stderr).toContain('前に作った ZIP は中身が古くなったので消しました');
    expect(existsSync(join(out3, 'bundle.zip'))).toBe(false);
    // --bundle で別の場所に作るときは、隣の <dir>.zip に触らない(利用者が置いたファイルかもしれない)
    const custom = join(WORK, 'custom-bundle');
    await writeFile(`${custom}.zip`, '利用者のファイル');
    const other = atlas(['bundle', '--out', out3, '--bundle', custom]);
    expect(other.status, other.stderr).toBe(0);
    expect(await readFile(`${custom}.zip`, 'utf8')).toBe('利用者のファイル');
    expect(other.stdout + other.stderr).toContain('消していません');
  });

  it('a4. パケットの llm-wiki の行は sessions.json の source.wikis で決まり、数えていない集計では「数えていません」と書く', async () => {
    const lineOf = (md: string): string | undefined => md.split('\n').find((l) => l.startsWith('- llm-wiki: '));
    /** バンドルのパケットごとの llm-wiki の行 */
    const lines = async (dir: string): Promise<Map<string, string | undefined>> => {
      const m = await readJson<BundleManifest>(join(dir, 'manifest.json'));
      return new Map(await Promise.all(m.packets.map(async (p) => [p.sessionId, lineOf(await readFile(join(dir, p.path), 'utf8'))] as const)));
    };
    /** 今の集計の sessions.json の source.wikis だけを変えて(undefined は項目の無い古い形)、同じスナップショットからバンドルを作る */
    const variant = async (name: string, wikis: number | undefined): Promise<Map<string, string | undefined>> => {
      const dir = join(WORK, name);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      await cp(join(out, 'snapshot'), join(dir, 'snapshot'), { recursive: true });
      const file = structuredClone(sessions);
      if (wikis === undefined) delete file.source.wikis;
      else file.source.wikis = wikis;
      await writeFile(join(dir, 'sessions.json'), JSON.stringify(file));
      const r = atlas(['bundle', '--out', dir]);
      expect(r.status, r.stderr).toBe(0);
      return lines(join(dir, 'bundle'));
    };
    // fixture は vault を 1 つ指定して集計している。004 は索引・ページ・その他の読みと wiki の skill があり、011 は wiki の skill だけ。
    // ほかは vault に触れていない
    expect(sessions.source.wikis).toBe(1);
    const base = await lines(bundle);
    const id4 = '00000000-0000-4000-8000-000000000004';
    expect(base.get(id4)).toBe('- llm-wiki: 索引の読み取り 1 回 / ページ読み取り 2 件 / wiki skill 1 回 / そのほかの呼び出し 1 回 / 書き込み 0 回');
    expect(base.get('00000000-0000-4000-8000-000000000011')).toBe('- llm-wiki: 索引の読み取り 0 回 / ページ読み取り 0 件 / wiki skill 1 回 / そのほかの呼び出し 0 回 / 書き込み 0 回');
    for (const s of sessions.sessions) {
      const w = s.wiki;
      if (base.has(s.id) && w.indexReads + w.pageReads.length + w.skillCalls.length + w.writes + w.otherCalls === 0) expect(base.get(s.id), s.id).toBe('- llm-wiki: 参照なし');
    }
    // vault を指定せずに集計した(source.wikis が 0): どのパケットも「数えていません」で、「参照なし」と書かない
    const off = await variant('out-wiki-off', 0);
    expect([...off.keys()]).toEqual([...base.keys()]);
    expect(new Set(off.values())).toEqual(new Set(['- llm-wiki: この集計では数えていません(vault の指定なし)']));
    // 項目の無い古い形: 今までどおり(回数か「参照なし」)
    expect(await variant('out-wiki-old', undefined)).toEqual(base);
    // 判定の指示は、数えていないときも wikiEffect を 0 にさせる
    expect(await readFile(join(bundle, 'INSTRUCTIONS.md'), 'utf8')).toContain('数えていない(パケットの llm-wiki の行が「この集計では数えていません」)ときも wikiEffect は score 0、evidence に「数えていない」');
    // ページごとの判定: 004 は読んだ 2 ページを、読んだ呼び出しの結果の抜粋と一緒に載せる。ほかのパケットには載せない
    const md4 = await readFile(join(bundle, manifest.packets.find((p) => p.sessionId === id4)!.path), 'utf8');
    expect(md4).toContain('### llm-wiki のページごとの判定\n判定するページ 2 件(重複を除いて読んだ順)。');
    SAMPLE_WIKI_PAGES.forEach((p, i) => expect(md4).toContain(`#### ページ ${i + 1}: ${p}\n- 読んだ時刻: `));
    expect(md4).toContain('- 抜粋:\n```text\n(合成の結果)\n```');
    for (const p of manifest.packets) if (p.sessionId !== id4) expect(await readFile(join(bundle, p.path), 'utf8'), p.sessionId).not.toContain('ページごとの判定');
    // 判定の指示は、ページごとの基準と返す形を書く
    expect(await readFile(join(bundle, 'INSTRUCTIONS.md'), 'utf8')).toContain('**wikiPages**: パケットの「llm-wiki のページごとの判定」に挙がったページそれぞれについて 1 件ずつ');
  });

  it('a2. CLI のフィルタ(--client)でパケットが絞られ、前回のパケットは消える', async () => {
    const out2 = join(WORK, 'out-cli');
    const s = atlas(['all', '--home', home, '--out', out2]);
    expect(s.status, s.stderr).toBe(0);
    expect(atlas(['bundle', '--out', out2]).status).toBe(0);
    const r = atlas(['bundle', '--out', out2, '--client', 'github/cli', '--per-part', '2']);
    expect(r.status, r.stderr).toBe(0);
    const m = await readJson<BundleManifest>(join(out2, 'bundle', 'manifest.json'));
    const expected = sessions.sessions.filter((x) => x.client === 'github/cli' && (x.turns > 0 || x.firstUserMessage)).length;
    expect(expected).toBeGreaterThan(0);
    expect(m.count).toBe(expected);
    expect(m.count).toBeLessThan(manifest.count);
    expect(m.scope.client).toBe('github/cli');
    expect((await readdir(join(out2, 'bundle', 'packets'))).length).toBe(m.packetCount);
    // 分割ファイルも絞り込みと --per-part に従い、前回の分は消える
    expect(m.perPart).toBe(2);
    expect(m.parts.map((x) => x.packets.length)).toEqual(Array.from({ length: Math.ceil(m.packetCount / 2) }, (_, i) => Math.min(2, m.packetCount - i * 2)));
    expect((await readdir(join(out2, 'bundle', 'parts'))).length).toBe(m.parts.length);
    expect(r.stdout).toMatch(/parts\/ の \d+ ファイル\(2 パケットまで/);
  });

  it('b. 手書き judgments を import → build で推定人手工数が一覧・プロジェクト別・全体に出る', async () => {
    const jpath = join(out, 'judgments.json');
    const imp = atlas(['judge', 'import', SAMPLE, '--out', out]);
    expect(imp.status, imp.stderr).toBe(0);
    console.log(`[fixtures] ${imp.stdout}`);
    // 取り込めたら、そのままレポートを作り直す(export。build を待たずに atlas.html に判定が入る)
    expect(imp.stdout).toMatch(/export: セッション記録 \d+ 件/);
    expect(extractEmbedded<ReportData>(await readFile(join(out, 'atlas.html'), 'utf8')).judgments).toMatchObject({ available: true, backend: 'external' });
    const j = validateJudgments(await readJson(jpath));
    const sample = await readJson<JudgmentsFile>(SAMPLE);
    expect(j.items.length).toBe(sample.items.length);
    expect(j.items.every((i) => i.judge?.backend === 'external' && i.judge.model === 'hand-written-sample')).toBe(true);

    const build = atlas(['build', '--out', out]);
    expect(build.status, build.stderr).toBe(0);
    expect(build.stdout).toMatch(/judgments 5 件を合成/);
    const html = await readFile(join(out, 'atlas.html'), 'utf8');
    const data = extractEmbedded<ReportData>(html);
    expect(data.judgments).toMatchObject({ available: true, backend: 'external', items: sample.items.length });
    // セッション一覧の列: 判定済みセッションに推定人手工数と確信度が入る(根拠は本体に埋め込まない)
    for (const it of sample.items) {
      const s = data.sessions.find((x) => x.id === it.sessionId)!;
      expect(s.judgment).toMatchObject({ hours: it.humanEffort.hours, confidence: it.humanEffort.confidence, taskCategory: it.taskCategory, rationale: null });
    }
    // 全体とプロジェクト別の集計(画面と同じ aggregate)
    const agg = aggregate(data.sessions);
    // 確信度の低い推定(サンプルの 5 件目。確信度 0.3)は合計に入れず、別枠で数える
    const counted = sample.items.filter((i) => !isLowConfidence(i.humanEffort));
    const uncertain = sample.items.filter((i) => isLowConfidence(i.humanEffort));
    expect(uncertain.map((i) => i.humanEffort.hours)).toEqual([8]);
    const total = counted.reduce((a, i) => a + i.humanEffort.hours, 0);
    expect(agg.overall.humanHours).toBeCloseTo(total);
    expect(agg.overall.judgedSessions).toBe(sample.items.length);
    expect(agg.overall.humanSessions).toBe(counted.length);
    expect(agg.overall.humanUncertain).toEqual({ sessions: 1, hours: 8, low: 5, high: 12 });
    expect(agg.overall.judgedConfidence).toBeCloseTo(counted.reduce((a, i) => a + i.humanEffort.confidence, 0) / counted.length);
    const byProject = new Map<string, number>();
    for (const it of counted) {
      const p = data.sessions.find((x) => x.id === it.sessionId)!.project;
      byProject.set(p, (byProject.get(p) ?? 0) + it.humanEffort.hours);
    }
    for (const [p, h] of byProject) expect(agg.byProject.find((b) => b.key === p)!.humanHours).toBeCloseTo(h);
    // llm-wiki のページ: 埋め込みの版 18 から、ページの名前を辞書(wikiPageNames)に 1 回だけ置き、要約は番号を持つ。
    // 判定は読んだページの分だけ(パケットに無いページの判定は捨てる)。理由は埋め込まない
    expect(data.version).toBe(22);
    expect(data.wikiPageNames).toEqual([...SAMPLE_WIKI_PAGES]);
    const id4 = '00000000-0000-4000-8000-000000000004';
    const s4 = data.sessions.find((x) => x.id === id4)!;
    expect(s4.wiki.pages).toEqual([0, 1]);
    expect(s4.judgment?.wikiPages).toEqual([
      [0, 'yes'],
      [1, 'unknown'],
    ]);
    expect(s4.judgment && 'wikiPageVerdicts' in s4.judgment).toBe(false);
    expect(html).not.toContain('fixture 用(応答の 2 ページの片方に使った)');
    expect(data.sessions.filter((x) => x.id !== id4).every((x) => x.wiki.pages.length === 0 && !x.judgment?.wikiPages?.length)).toBe(true);
    // ページごとの表(画面と同じ集計): 参照率の分母は wiki を参照したセッション。閾値に届かない率は null(—)
    const pages = wikiPageTable(data.sessions, data.wikiPageNames ?? [], THRESHOLDS.MIN_SESSIONS);
    expect(pages.referenced).toBe(data.sessions.filter((x) => wikiReferenced(x.wiki)).length);
    expect(pages.rows.map((r) => [r.page, r.sessions, r.yes, r.no, r.unknown, r.unjudged, r.helpfulRate])).toEqual([
      [SAMPLE_WIKI_PAGES[0], 1, 1, 0, 0, 0, null],
      [SAMPLE_WIKI_PAGES[1], 1, 0, 0, 1, 0, null],
    ]);
    // 詳細ページにはページごとの見立てと理由を出す
    const detail4 = await readFile(join(out, 'sessions', `${id4}.html`), 'utf8');
    for (const s of ['llm-wiki のページごとの見立て', '測った値ではありません', SAMPLE_WIKI_PAGES[0], 'fixture 用(応答の 2 ページの片方に使った)', '役立った', '分からない']) expect(detail4).toContain(s);
    expect(detail4).not.toContain('synthetic-page-unread');
    // 書いた judgments.json は版 2 で、ページの判定は取り込んだまま残す(捨てるのはレポートを作るとき)
    expect(j.schemaVersion).toBe(2);
    // 画面の文言(Svelte のテンプレートに含まれる)
    for (const s of ['AI 投入量 vs 推定人手工数', '推定人手工数', '推定であり実測ではありません', '確信度']) expect(html).toContain(s);
    // 詳細ページに判定の欄と根拠が出る
    const detail = await readFile(join(out, 'sessions', `${sample.items[0].sessionId}.html`), 'utf8');
    for (const s of ['LLM による判定(推定)', '確信度 60%', '工数推定の根拠', sample.items[0].humanEffort.rationale]) expect(detail).toContain(s);

    // 壊れた判定は取り込まない(judgments の形をしていない JSON。生成した manifest.json を使う)
    const bad = atlas(['judge', 'import', join(FIXTURES, 'manifest.json'), '--out', out]);
    expect(bad.status).toBe(1);
    expect(validateJudgments(await readJson(jpath)).items.length).toBe(sample.items.length);
  });

  it('c. このツールの中で判定する操作(judge run・judge-flow・turns run・--backend)は無く、外部の LLM に頼む手順を案内する', () => {
    for (const args of [['judge', 'run', '--out', out], ['turns', 'run', '--out', out]]) {
      const r = atlas(args);
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/無くなりました/);
      expect(r.stderr).toMatch(/docs\/judge\.md/);
    }
    const flow = spawnSync(atlasCli(), ['judge-flow', '--out', out], { encoding: 'utf8', cwd: ROOT, timeout: 600_000 });
    expect(flow.status).toBe(2);
    expect(flow.stderr).toMatch(/judge-flow は無くなりました/);
    const backend = atlas(['bundle', '--out', out, '--backend', 'copilot-cli']);
    expect(backend.status).toBe(2);
    expect(backend.stderr).toMatch(/--backend は skill-draft でだけ使えます/);
  });

  it('c2. 判定の ZIP(bundle --zip): エージェントが results/ に書いた結果をフォルダごと取り込み、工数と依頼ごとの両方がレポートに出る。turns bundle は止まる', async () => {
    const zipOut = join(WORK, 'out-turn-zip');
    expect(atlas(['all', '--home', home, '--out', zipOut]).status).toBe(0);
    // 前の版の turns bundle は bundle にまとめた(代わりの手順を出して止まる。終了コード 2)
    const old = atlas(['turns', 'bundle', '--unjudged', '--zip', '--out', zipOut]);
    expect(old.status).toBe(2);
    expect(old.stderr).toContain('turns bundle は無くなりました');
    const b = atlas(['bundle', '--unjudged', '--zip', '--out', zipOut]);
    expect(b.status, `${b.stderr}\n${b.stdout}`).toBe(0);
    expect(b.stdout).toMatch(/bundle: 未判定 \d+ 件・版が古い 0 件・判定の後に続いた 0 件を入れました/);
    const tb = join(zipOut, 'bundle');
    const m = await readJson<BundleManifest>(join(tb, 'manifest.json'));
    expect(m.turnCount).toBeGreaterThan(0);
    const names = zipNames(await readFile(join(zipOut, 'bundle.zip')));
    expect(names).toEqual(['bundle/INSTRUCTIONS.md', 'bundle/manifest.json', 'bundle/schema.json', 'bundle/.github/agents/atlas-judge.agent.md', ...m.packets.map((p) => `bundle/${p.path}`)]);
    // エージェントが書いた結果のファイル(架空の判定。パケットごとに 1 つ)。途中までの分だけ(最後のパケットはまだ)
    const phase = m.phases.includes('実装') ? '実装' : m.phases[0];
    const results = join(tb, 'results');
    await mkdir(results, { recursive: true });
    const done = m.packets.slice(0, -1);
    for (const p of done) {
      const sessions = p.effort
        ? [{ sessionId: p.sessionId, taskCategory: 'feature', taskSummary: 'テスト用', humanEffort: { hours: 1, low: 0.5, high: 2, confidence: 0.6, rationale: 'テスト用' }, aiOutcome: { completed: true, quality: 4, rework: 0, rationale: 'テスト用' }, instructionsEffect: { score: 0, evidence: '参照なし' }, wikiEffect: { score: 0, evidence: '参照なし' }, skillsAgentsEffect: { score: 0, evidence: '参照なし' } }]
        : [];
      const turns = p.turns.map((turn) => ({ sessionId: p.sessionId, turn, kind: 'task', outcome: 'as_is', mismatch: null, phase, confidence: 0.6, note: 'テスト用の判定' }));
      await writeFile(join(zipOut, 'bundle', p.result), JSON.stringify({ judge: { model: null }, sessions, turns }));
    }
    const imp = atlas(['judge', 'import', results, '--out', zipOut]);
    expect(imp.status, imp.stderr).toBe(0);
    const turnCount = done.reduce((a, p) => a + p.turns.length, 0);
    expect(imp.stdout).toContain(`judge import: 工数 ${done.filter((p) => p.effort).length} 件・依頼 ${turnCount} 件を取り込みました`);
    // 取り込めたら、そのままレポートを作り直す(export。別に export を実行しなくても表に判定が入る)
    expect(imp.stdout).toMatch(/export: セッション記録 \d+ 件/);
    const csv = (await readFile(join(zipOut, 'tables', 'turns.csv'), 'utf8')).replace(/^\uFEFF/, '').split('\r\n');
    const head = csv[0].split(',');
    const col = head.findIndex((h) => h.startsWith('判定:'));
    expect(col).toBeGreaterThan(-1);
    expect(csv.slice(1).filter((l) => l && l.split(',')[col] !== '').length).toBe(turnCount);
    // 版と基準は manifest.json の値。レポートの印は 1 つ(済み)
    const j = await readJson<{ items: { sessionId: string; rubricVersion?: number; basis?: unknown }[] }>(join(zipOut, 'judgments.json'));
    for (const it of j.items) {
      expect(it.rubricVersion).toBe(m.rubricVersion);
      expect(it.basis).toEqual(m.sessions.find((x) => x.id === it.sessionId)!.basis);
    }
    const data = extractEmbedded<ReportData>(await readFile(join(zipOut, 'atlas.html'), 'utf8'));
    for (const p of done) expect(data.sessions.find((x) => x.id === p.sessionId)?.judgeState).toMatchObject({ state: 'done', version: 'current', continued: false });
    // 次の束(未判定で作る)には、まだのセッションだけが入る(--zip なしで作り直すと、前の ZIP は消す)
    const again = atlas(['bundle', '--unjudged', '--out', zipOut]);
    expect(again.status, again.stderr).toBe(0);
    expect(existsSync(join(zipOut, 'bundle.zip'))).toBe(false);
    const m2 = await readJson<BundleManifest>(join(tb, 'manifest.json'));
    expect(m2.sessions.map((x) => x.id)).toEqual([m.packets[m.packets.length - 1].sessionId]);
    expect(m2.notIncluded.current).toBe(done.filter((p) => p.effort).length);
  });
});

/** 無圧縮の ZIP の中央ディレクトリから、名前を順に読む */
function zipNames(b: Buffer): string[] {
  const end = b.length - 22;
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const len = b.readUInt16LE(at + 28);
    names.push(b.subarray(at + 46, at + 46 + len).toString('utf8'));
    at += 46 + len;
  }
  return names;
}

describe.skipIf(!LIVE)('Phase 3 E2E: 実データ(ATLAS_LIVE=1、LLM は呼ばない)', () => {
  const src = process.env.ATLAS_COPILOT_HOME ?? join(homedir(), '.copilot');
  const out = join(ROOT, 'out', 'live');

  beforeAll(() => {
    if (!existsSync(join(out, 'sessions.json')) || !existsSync(join(out, 'snapshot'))) {
      const r = atlas(['all', '--home', src, '--out', out]);
      if (r.status !== 0) throw new Error(`atlas all が失敗: ${r.stderr}\n${r.stdout}`);
    }
  });

  it('d. 実データから bundle を作り、件数・総サイズ・最大パケットサイズを出す', async () => {
    const r = atlas(['bundle', '--out', out]);
    expect(r.status, r.stderr).toBe(0);
    const m = await readJson<BundleManifest>(join(out, 'bundle', 'manifest.json'));
    const s = await readJson<SessionsFile>(join(out, 'sessions.json'));
    const maxChars = Math.max(...m.packets.map((p) => p.chars));
    console.log(
      `[live] bundle ${r.ms.toFixed(0)}ms, sessions=${m.count}, packets=${m.packetCount}, turns=${m.turnCount}, skipped(no request)=${m.skipped.length}, max=${maxChars} chars, truncated=${m.sessions.filter((e) => e.truncated > 0).length}, excerptOnly=${m.sessions.filter((e) => e.textSource === 'excerpt').length}, sessions=${s.sessions.length}`,
    );
    expect(m.count).toBeGreaterThan(0);
    expect(m.count + m.skipped.length).toBe(s.sessions.length);
    expect(maxChars).toBeLessThanOrEqual(DEFAULT_PACKET_CHARS);
    for (const p of m.packets.filter((x) => x.effort)) {
      const md = await readFile(join(out, 'bundle', p.path), 'utf8');
      expect({ id: p.sessionId, missing: missingSections(md) }).toEqual({ id: p.sessionId, missing: [] });
    }
  });
});
