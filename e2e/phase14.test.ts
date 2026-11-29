// 「画面からの操作」の E2E(docs/PLAN.md の同じ題の節): 架空の fixture で atlas all → atlas serve(同じプロセス、port 0)を立て、
// 本物の子プロセス(atlas all・bundle・export)とサーバ内の全文の書き出しを API から動かす。LLM は呼ばない(判定するのは外部の LLM)。
//  a. refresh: 集計し直すと atlas.html が作り直され(埋め込みの生成日時が変わる)、記録(.md)もある
//  b. full: out/full/<id>.md(と assets/)だけができ、atlas.html・詳細ページ・他のファイルは 1 バイトも変わらず、coverage.json も作らない。表示の API で描ける
//  c. このツールの中で判定するジョブ(judge・turn-judge・task-link)は無い(前の版の画面が送っても、分かる文言で断る)
//  c2. チャットでの判定: 添付ファイルを未判定のセッションだけで作り(bundle --unjudged)、貼った返答を取り込み、export でレポートに反映する
//  c3. 判定の ZIP(bundle --unjudged --zip)を作り、結果のファイルをいくつか選んで(results/ のファイル)工数と依頼ごとを取り込み、レポートに出す。依頼ごとだけの束のジョブは無い(410)
//  d. cancel: 実行中の集計を止めると canceled になり、次の要求を受け付ける
//  d2. cancel はジョブの子の子まで止める: M365 Copilot の自動の判定(画面の操作は偽物 fixtures/fake-m365.mjs。30 秒待つ)を止めると、数秒で終わり、偽物のプロセスも残らない
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractEmbedded } from '../packages/report/src/lib/embed.ts';
import type { ReportData } from '../packages/report/src/lib/types.ts';
import type { SessionsFile } from '../packages/report/src/shared/types.ts';
import { buildFixtureHome, FIXTURE_CODE, P11_SESSION, ROOT, cliCommand, startServer, type ServeHandle } from './fixture-home.ts';
import { openReadOnly } from './sqlite.ts';

const WORK = join(ROOT, 'out', 'e2e-phase14');

async function listFiles(dir: string, skip: (rel: string) => boolean): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      const rel = relative(dir, p).replace(/\\/g, '/');
      if (skip(rel)) continue;
      if (e.isDirectory()) await walk(p);
      else {
        const st = await stat(p);
        out.set(rel, `${st.size}:${st.mtimeMs}:${createHash('sha1').update(await readFile(p)).digest('hex')}`);
      }
    }
  };
  await walk(dir);
  return out;
}

/** CSV を行と列に分ける(引用符の中の改行・カンマ・"" を読む。failures.csv はエラー文や引数に改行が入るので、行末では分けられない) */
function parseCsv(text: string): string[][] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\r' && s[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows;
}

describe('Phase 14 E2E: 画面からの操作(jobs)', () => {
  const out = join(WORK, 'out');
  const notes = join(WORK, 'notes');
  let home: string;
  let close: () => Promise<void>;
  let h: ServeHandle;

  beforeAll(async () => {
    await rm(WORK, { recursive: true, force: true });
    ({ home, close } = await buildFixtureHome(join(WORK, 'home'), { phase11: true }));
    const r = spawnSync(...cliCommand(['all', '--home', home, '--out', out, '--notes-dir', notes]), { cwd: ROOT, encoding: 'utf8', timeout: 300_000 });
    if (r.status !== 0) throw new Error(`atlas all が失敗: ${r.stderr}\n${r.stdout}`);
    // 子プロセスの all は --home を付けない(atlas.bat の serve と同じ形)ので、fixture の場所は環境変数で渡す
    h = await startServer({
      outDir: out,
      notesDir: notes,
      port: 0,
      open: false,
      idleMs: 600_000,
      firstHeartbeatMs: 600_000,
      jobs: { env: { ATLAS_COPILOT_HOME: home } },
    });
  });
  afterAll(async () => {
    await h?.close('テスト終了');
    await close?.();
  });

  const api = async (path: string, init: RequestInit = {}, server: ServeHandle = h): Promise<{ status: number; body: any }> => {
    const r = await fetch(`http://127.0.0.1:${server.port}${path}`, { ...init, headers: { 'content-type': 'application/json', 'x-atlas-token': server.token, ...(init.headers ?? {}) } });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const startJob = (body: unknown, server: ServeHandle = h) => api('/api/jobs', { method: 'POST', body: JSON.stringify(body) }, server);
  const waitJob = async (server: ServeHandle = h, ms = 300_000): Promise<any> => {
    const t = Date.now();
    for (;;) {
      const j = (await api('/api/jobs/current', {}, server)).body;
      if (j && j.state !== 'running') return j;
      if (Date.now() - t > ms) throw new Error('ジョブが終わりませんでした');
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const embedded = async (): Promise<ReportData> => extractEmbedded<ReportData>(await readFile(join(out, 'atlas.html'), 'utf8'));

  it('0. atlas all は表計算ソフトで開く表(out/tables/ の turns.csv・sessions.csv)も書く', async () => {
    const lines = async (name: string): Promise<string[]> => (await readFile(join(out, 'tables', name), 'utf8')).trimEnd().split('\r\n');
    const m = JSON.parse(await readFile(join(out, 'metrics.json'), 'utf8')) as { overall: { sessions: number }; turns: { turns: number } };
    const turns = await lines('turns.csv');
    expect(turns[0].startsWith(`${String.fromCharCode(0xfeff)}セッションID,`)).toBe(true);
    expect(turns.length - 1).toBe(m.turns.turns);
    const sess = await lines('sessions.csv');
    expect(sess.length - 1).toBe(m.overall.sessions);
    // 本体のモデルと推論強度(サブエージェントを除いて決める)・利用者の列。00…003 の本体は gpt-5.5 の medium(サブエージェントは low)
    const header = sess[0].replace(/^﻿/, '').split(',');
    expect(header.slice(header.indexOf('モデル'), header.indexOf('モデル') + 3)).toEqual(['モデル', '本体のモデル', '本体の推論強度']);
    expect(header[header.indexOf('ブランチ') + 1]).toBe('利用者');
    const row3 = sess.find((l) => l.startsWith('00000000-0000-4000-8000-000000000003,'))!.split(',');
    expect([row3[header.indexOf('本体のモデル')], row3[header.indexOf('本体の推論強度')], row3[header.indexOf('利用者')]]).toEqual(['gpt-5.5', 'medium', '']);
    // 終了時の累計だけのセッション(00…001)は本体の記録なし
    const row1 = sess.find((l) => l.startsWith('00000000-0000-4000-8000-000000000001,'))!.split(',');
    expect(row1[header.indexOf('本体の推論強度')]).toBe('記録なし');
  });

  it('0b. ツールの失敗・拒否 1 件ごとの表(failures.csv と atlas.sqlite の failures)も書く。行の数はセッションごとに tools.results の失敗 + 拒否と同じ', async () => {
    const file = JSON.parse(await readFile(join(out, 'sessions.json'), 'utf8')) as SessionsFile;
    // 表に載るのは空でないセッション。fixture には、行数の上限で台帳に残らなかった失敗(failuresDropped)は無い
    const listed = file.sessions.filter((s) => !s.empty);
    const want = new Map<string, number>();
    for (const s of listed) {
      expect(s.analysis.failuresDropped, s.id).toBe(0);
      const n = Object.values(s.tools.results).reduce((a, r) => a + r.failure + r.denied, 0);
      expect(s.analysis.failures, s.id).toHaveLength(n);
      if (n > 0) want.set(s.id, n);
    }
    expect(want.size).toBeGreaterThan(0);

    expect(existsSync(join(out, 'tables', 'failures.csv'))).toBe(true);
    const text = await readFile(join(out, 'tables', 'failures.csv'), 'utf8');
    expect(text.startsWith(`${String.fromCharCode(0xfeff)}セッションID,セッション名,プロジェクト,依頼番号,開始,種類,要因,ツール,`)).toBe(true);
    const [header, ...rows] = parseCsv(text);
    expect(header).toEqual([
      'セッションID',
      'セッション名',
      'プロジェクト',
      '依頼番号',
      '開始',
      '種類',
      '要因',
      'ツール',
      'MCP サーバー',
      'MCP のツール',
      'MCP の設定元',
      'モデル',
      'エージェント',
      'エージェントの呼び出し',
      'エージェントへの依頼',
      '所要(ミリ秒)',
      'エラー文',
      '引数',
      'その後',
      '次のツール',
      '次の結果',
      '呼び直し',
      'そろえたエラー文',
    ]);
    expect(rows.every((r) => r.length === header.length)).toBe(true);
    const col = (name: string): number => header.indexOf(name);
    const countBy = (ids: string[]): Map<string, number> => {
      const m = new Map<string, number>();
      for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
      return m;
    };
    expect(countBy(rows.map((r) => r[0]))).toEqual(want);
    // セッションの中は台帳の順。種類と、turns.csv の依頼番号に合わせた番号(台帳の turn は 0 から、表は 1 から。最初の依頼より前は空)
    for (const s of listed) {
      const mine = rows.filter((r) => r[0] === s.id);
      const ledger = s.analysis.failures ?? [];
      expect(mine.map((r) => r[col('種類')]), s.id).toEqual(ledger.map((f) => (f.kind === 'denied' ? '拒否' : '失敗')));
      expect(mine.map((r) => r[col('依頼番号')]), s.id).toEqual(ledger.map((f) => (f.turn === null ? '' : String(f.turn + 1))));
      expect(mine.map((r) => r[col('ツール')]), s.id).toEqual(ledger.map((f) => f.tool));
    }
    // synthetic-usage の MCP の失敗と、拒否
    const mcp = rows.find((r) => r[col('ツール')] === 'github-mcp-server-get_file_contents')!;
    expect([mcp[col('種類')], mcp[col('要因')], mcp[col('MCP サーバー')], mcp[col('MCP のツール')], mcp[col('エラー文')]]).toEqual(['失敗', '対象が見つからない', 'github-mcp-server', 'get_file_contents', 'failure: not found']);
    const denied = rows.find((r) => r[col('エラー文')] === 'denied: denied by user')!;
    expect([denied[col('種類')], denied[col('要因')], denied[col('ツール')]]).toEqual(['拒否', '', 'view']);

    // SQLite にも同じ行が入り、依頼番号で turns と結べる(turnStats に載っていない依頼の分を除く)
    const beyond = listed.flatMap((s) => (s.analysis.failures ?? []).filter((f) => f.turn !== null && f.turn >= (s.analysis.turnStats?.length ?? 0))).length;
    const db = await openReadOnly(join(out, 'tables', 'atlas.sqlite'));
    try {
      const got = new Map(db.prepare('select "セッションID" id, count(*) n from failures group by 1').all().map((x) => [String(x.id), Number(x.n)] as const));
      expect(got).toEqual(want);
      const unjoined = db
        .prepare('select count(*) n from failures f where f."依頼番号" is not null and not exists (select 1 from turns t where t."セッションID" = f."セッションID" and t."依頼番号" = f."依頼番号")')
        .get();
      expect(Number(unjoined?.n)).toBe(beyond);
    } finally {
      db.close();
    }
  });

  it('a. refresh: 集計し直すと atlas.html が作り直され、記録(.md)もある', async () => {
    const before = (await embedded()).generatedAt;
    const t = performance.now();
    const r = await startJob({ kind: 'refresh' });
    expect(r.status).toBe(202);
    const j = await waitJob();
    const ms = performance.now() - t;
    expect(j.state, j.log.join('\n')).toBe('done');
    expect(j.exitCode).toBe(0);
    expect(j.log.some((l: string) => /^all: 完了/.test(l))).toBe(true);
    const after = await embedded();
    expect(Date.parse(after.generatedAt)).toBeGreaterThan(Date.parse(before));
    expect(Date.parse(after.generatedAt)).toBeGreaterThanOrEqual(Date.parse(j.startedAt));
    const sessions = JSON.parse(await readFile(join(out, 'sessions.json'), 'utf8')) as SessionsFile;
    expect((await readdir(join(out, 'sessions'))).filter((f) => f.endsWith('.md'))).toHaveLength(sessions.sessions.length);
    console.log(`[phase14] refresh(fixture ${sessions.sessions.length} セッション)${(ms / 1000).toFixed(1)} 秒`);
  });

  it('b. full: out/full/<id>.md だけができ、他のファイルは変わらず、coverage.json も作らない', async () => {
    await rm(join(out, 'full'), { recursive: true, force: true });
    const skip = (rel: string): boolean => rel === 'full' || rel.startsWith('full/') || rel === '.serve.json';
    const before = await listFiles(out, skip);
    const t = performance.now();
    expect((await startJob({ kind: 'full', id: P11_SESSION })).status).toBe(202);
    const j = await waitJob();
    const ms = performance.now() - t;
    expect(j.state, j.log.join('\n')).toBe('done');
    expect(await listFiles(out, skip)).toEqual(before);
    expect(existsSync(join(out, 'coverage.json'))).toBe(false);
    const made = [...(await listFiles(join(out, 'full'), () => false)).keys()];
    expect(made).toContain(`${P11_SESSION}.md`);
    expect(made.filter((f) => !f.startsWith(`assets/${P11_SESSION}/`))).toEqual([`${P11_SESSION}.md`]);
    const md = await readFile(join(out, 'full', `${P11_SESSION}.md`), 'utf8');
    expect(md).toContain(P11_SESSION);
    const v = await api(`/api/view/${P11_SESSION}?kind=full`);
    expect(v.status).toBe(200);
    expect(v.body.tooLarge).toBe(false);
    expect(v.body.html).not.toMatch(/<script/i);
    expect(v.body.headings.length).toBeGreaterThan(0);
    // 書き出した画像(binary_asset)へのリンクは、そのセッションの assets/ を指すものだけが通る
    expect(made.some((f) => f.startsWith(`assets/${P11_SESSION}/`))).toBe(true);
    expect(v.body.html).toContain(`href="../full/assets/${P11_SESSION}/`);
    console.log(`[phase14] full(${P11_SESSION})${(ms / 1000).toFixed(2)} 秒、${(Buffer.byteLength(md) / 1024).toFixed(1)} KB、assets ${made.length - 1} ファイル`);
  });

  it('c. このツールの中で判定するジョブは無く(410)、件数だけを返す', async () => {
    await rm(join(out, 'judgments.json'), { force: true });
    for (const body of [{ kind: 'judge', limit: 2, backend: 'copilot-cli' }, { kind: 'turn-judge', limit: 3 }, { kind: 'task-link' }]) {
      const r = await startJob(body);
      expect(r.status, JSON.stringify(body)).toBe(410);
      expect(r.body.error).toMatch(/無くなりました/);
    }
    // 始めていない(前のジョブのまま)
    expect((await api('/api/jobs/current')).body.kind).toBe('full');
    const preview = (await api('/api/jobs/judge-preview')).body;
    expect(preview).toEqual({ eligible: preview.pending, judged: 0, pending: preview.pending, reasons: { unjudged: preview.pending, stale: 0, continued: 0, noVersion: 0, current: 0 } });
    expect(preview.pending).toBeGreaterThanOrEqual(2);
    // 依頼ごとの判定だけの束のジョブ(前の版の画面が送る)は、工数とまとめたと書いて断る
    for (const kind of ['turn-bundle', 'turn-bundle-zip']) {
      const r = await startJob({ kind });
      expect(r.status, kind).toBe(410);
      expect(r.body.error).toMatch(/工数と 1 つの判定にまとめました/);
    }
  });

  it('c2. チャットでの判定: 未判定だけの添付ファイル → 返答の取り込み → 反映', async () => {
    const before = (await api('/api/jobs/judge-preview')).body;
    expect(before.judged).toBe(0);
    expect((await startJob({ kind: 'bundle' })).status).toBe(202);
    const b = await waitJob();
    expect(b.state, b.log.join('\n')).toBe('done');
    const list = (await api('/api/judge/parts')).body;
    // 束の数はパケット(fixture のセッションは短いので、セッションと同じ数)
    expect(list).toMatchObject({ exists: true, unjudgedOnly: true, packets: true, sessions: before.pending, count: before.pending });
    // 判定済みの 2 件は入らない
    const judged = new Set(existsSync(join(out, 'judgments.json')) ? (JSON.parse(await readFile(join(out, 'judgments.json'), 'utf8')) as { items: { sessionId: string }[] }).items.map((i) => i.sessionId) : []);
    const first = list.parts[0];
    expect(first).toMatchObject({ name: 'part-01.md', judged: 0 });
    const text = (await api(`/api/judge/parts/${first.name}`)).body.text as string;
    const ids = [...text.matchAll(/^# 評価パケット: セッション (\S+)$/gm)].map((m) => m[1]);
    expect(ids).toHaveLength(first.sessions);
    expect(ids.some((id) => judged.has(id))).toBe(false);

    // チャットの返答のつもりで、そのファイルの全セッションの判定を書いて貼る(前の版の形: 工数だけの items。依頼ごとは未判定のまま)
    const item = (id: string) => ({
      sessionId: id,
      taskCategory: 'feature',
      taskSummary: 'チャットで判定',
      humanEffort: { hours: 3, low: 2, high: 5, confidence: 0.5, rationale: '根拠' },
      aiOutcome: { completed: true, quality: 4, rework: 0, rationale: '成果' },
      instructionsEffect: { score: 0, evidence: '参照なし' },
      wikiEffect: { score: 0, evidence: '参照なし' },
      skillsAgentsEffect: { score: 0, evidence: '参照なし' },
    });
    const reply = `判定結果です。\n\n\`\`\`json\n${JSON.stringify({ schemaVersion: 1, judge: { backend: 'external', model: 'm365-copilot', ranAt: null }, items: ids.map(item) })}\n\`\`\`\n`;
    const r = await api('/api/judge/import', { method: 'POST', body: JSON.stringify({ text: reply }) });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ imported: ids.length, overwritten: 0, unknownIds: [], detail: { sessions: ids.length, turns: 0, files: 1 } });
    // 依頼ごとの判定がまだなので、パケットは取り込み済みにならない
    expect(r.body.parts.parts[0]).toMatchObject({ name: 'part-01.md', judged: 0 });

    expect((await startJob({ kind: 'export' })).status).toBe(202);
    const e = await waitJob();
    expect(e.state, e.log.join('\n')).toBe('done');
    expect((await embedded()).judgments).toMatchObject({ available: true, items: ids.length });
    // export なので記録(.md)は消えない
    expect(existsSync(join(out, 'sessions', `${ids[0]}.md`))).toBe(true);
  });

  it('c3. 判定の ZIP: 結果のファイルをいくつか選んで、工数と依頼ごとを 1 回で取り込み、レポートに出す', async () => {
    const pre = (await api('/api/jobs/judge-preview')).body;
    expect(pre.pending).toBeGreaterThan(2);
    // 判定するセッション(工数だけ取り込んだセッションは、依頼ごとが未判定なので入る)で、添付ファイルと ZIP を同じ回に作る
    expect((await startJob({ kind: 'bundle-zip' })).status).toBe(202);
    expect((await waitJob()).state).toBe('done');
    const parts = (await api('/api/judge/parts')).body;
    expect(parts).toMatchObject({ exists: true, unjudgedOnly: true, packets: true, judged: 0, zip: { path: 'bundle.zip' } });
    // ZIP は out/ の下のファイルとして取れる(保存のリンク)。中に INSTRUCTIONS.md・サブエージェントの定義・パケットが入る
    const z = await fetch(`http://127.0.0.1:${h.port}/${parts.zip.path}`);
    expect(z.status).toBe(200);
    const zip = Buffer.from(await z.arrayBuffer()).toString('latin1');
    for (const n of ['bundle/INSTRUCTIONS.md', 'bundle/.github/agents/atlas-judge.agent.md', 'bundle/packets/']) expect(zip).toContain(n);
    expect(zip).not.toContain('bundle/parts/');
    const m = JSON.parse(await readFile(join(out, 'bundle', 'manifest.json'), 'utf8')) as { phases: string[]; packets: { name: string; sessionId: string; effort: boolean; turns: number[] }[] };
    // エージェントが results/ に書いた結果のつもりで、パケットごとに 1 ファイル
    const files = m.packets.map((p) => ({
      name: `${p.name}.json`,
      text: JSON.stringify({
        sessions: p.effort ? [{ sessionId: p.sessionId, taskCategory: 'docs', taskSummary: 'ZIP で判定', humanEffort: { hours: 1, low: 1, high: 2, confidence: 0.5, rationale: '根拠' }, aiOutcome: { completed: true, quality: 4, rework: 0, rationale: '成果' }, instructionsEffect: { score: 0, evidence: '参照なし' }, wikiEffect: { score: 0, evidence: '参照なし' }, skillsAgentsEffect: { score: 0, evidence: '参照なし' } }] : [],
        turns: p.turns.map((turn) => ({ sessionId: p.sessionId, turn, kind: 'question', outcome: 'follow_up', mismatch: null, phase: '調査', confidence: 0.5, note: 'ZIP(テスト用)' })),
      }),
    }));
    const turns = m.packets.reduce((a, p) => a + p.turns.length, 0);
    // 1 ファイルでも形が合わなければ、何も取り込まない(どのファイルの何件目かを出す)
    const broken = [...files.slice(0, -1), { name: 'bad.json', text: JSON.stringify({ sessions: [], turns: [{ sessionId: m.packets[0].sessionId, turn: 1, kind: 'question', outcome: 'as_is', mismatch: null, phase: '調査', confidence: 0.5, note: 'x' }] }) }];
    const bad = await api('/api/judge/import', { method: 'POST', body: JSON.stringify({ files: broken }) });
    expect(bad.status).toBe(400);
    expect(bad.body.problems.join()).toMatch(/^bad\.json: 1 件目\(セッション \S+ の依頼 1\)の outcome は kind が question のとき/);
    const ok = await api('/api/judge/import', { method: 'POST', body: JSON.stringify({ files }) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.detail).toEqual({ sessions: m.packets.filter((p) => p.effort).length, turns, files: files.length });
    expect(ok.body.parts.judged).toBe(m.packets.length);
    // 取り込んだ後は、どのセッションも今の版で判定済み
    const after = (await api('/api/jobs/judge-preview')).body;
    expect(after.reasons).toMatchObject({ unjudged: 0, stale: 0, continued: 0, current: m.packets.filter((p) => p.effort).length });
    expect((await startJob({ kind: 'export' })).status).toBe(202);
    expect((await waitJob()).state).toBe('done');
    const e = await embedded();
    expect(e.turnJudgments).toMatchObject({ available: true, items: turns });
    expect(e.sessions.some((x) => (x.turnVerdicts?.length ?? 0) > 0)).toBe(true);
    for (const p of m.packets.filter((x) => x.effort)) expect(e.sessions.find((x) => x.id === p.sessionId)?.judgeState?.state).toBe('done');
    // 表にも判定の列が付く
    expect((await readFile(join(out, 'tables', 'turns.csv'), 'utf8')).split('\r\n')[0]).toContain('判定:扱い');
    // ZIP なしで作り直すと、前の ZIP は消える(画面にも出ない)
    expect((await startJob({ kind: 'bundle' })).status).toBe(202);
    expect((await waitJob()).state).toBe('done');
    expect((await api('/api/judge/parts')).body.zip).toBeUndefined();
    expect(existsSync(join(out, 'bundle.zip'))).toBe(false);
  });

  it('d. cancel: 実行中の集計を止めると canceled になり、次の要求を受け付ける', async () => {
    expect((await startJob({ kind: 'refresh' })).status).toBe(202);
    // 集計は fixture では 0.5 秒ほどで終わるので、待たずに止める
    expect((await api('/api/jobs/current/cancel', { method: 'POST' })).status).toBe(200);
    const j = await waitJob(h, 60_000);
    expect(j.state).toBe('canceled');
    // 止めた後は次を受け付ける(作り直して以降の検査の前提を戻す)
    expect((await startJob({ kind: 'refresh' })).status).toBe(202);
    expect((await waitJob()).state).toBe('done');
  });

  it('d2. cancel は子プロセスの子まで止める: 1 ファイル 30 秒かかる M365 Copilot の自動の判定(偽の画面の操作)を止めると数秒で終わり、偽物のプロセスも残らない', async () => {
    const pidFile = join(WORK, 'fake-m365.pid');
    await rm(pidFile, { force: true });
    const h3 = await startServer({
      outDir: out,
      notesDir: notes,
      port: 0,
      open: false,
      idleMs: 600_000,
      firstHeartbeatMs: 600_000,
      jobs: { env: { ATLAS_COPILOT_HOME: home, ATLAS_M365_FAKE_DRIVER: join(FIXTURE_CODE, 'fake-m365.mjs'), FAKE_M365_DELAY_MS: '30000', FAKE_M365_PID_FILE: pidFile } },
    });
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    try {
      // 送るファイルがあるように、判定を消してから未判定の添付ファイルを作り直す
      await rm(join(out, 'judgments.json'), { force: true });
      expect((await startJob({ kind: 'bundle' }, h3)).status).toBe(202);
      expect((await waitJob(h3)).state).toBe('done');
      expect((await startJob({ kind: 'm365' }, h3)).status).toBe(202);
      // 子(atlas judge m365)が偽の画面の操作(node。ジョブの子の子)を起動するまで待つ
      const t0 = Date.now();
      while (!existsSync(pidFile) || !(await readFile(pidFile, 'utf8')).trim()) {
        if (Date.now() - t0 > 60_000) throw new Error(`偽の画面の操作が始まりませんでした: ${(await api('/api/jobs/current', {}, h3)).body.log.join(' / ')}`);
        await new Promise((r) => setTimeout(r, 100));
      }
      const pid = Number((await readFile(pidFile, 'utf8')).trim());
      expect(alive(pid)).toBe(true);
      const c = Date.now();
      expect((await api('/api/jobs/current/cancel', { method: 'POST' }, h3)).status).toBe(200);
      const j = await waitJob(h3, 60_000);
      // 止める処理が効かなければ、偽物の 30 秒を待ってから終わる
      expect(j.state).toBe('canceled');
      expect(Date.now() - c).toBeLessThan(10_000);
      // 子の子(偽の画面の操作)も止まっている
      const t1 = Date.now();
      while (alive(pid) && Date.now() - t1 < 5_000) await new Promise((r) => setTimeout(r, 100));
      expect(alive(pid)).toBe(false);
      // 何も取り込んでいない
      expect(existsSync(join(out, 'judgments.json'))).toBe(false);
    } finally {
      await h3.close('テスト終了');
    }
  });
});
