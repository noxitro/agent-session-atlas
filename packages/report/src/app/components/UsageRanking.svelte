<script lang="ts">
  import Icon from './Icon.svelte';
  import { FAILURE_CAUSE_LABELS, sortedCauses, type FailureCauses } from '../../shared/tool-failure.ts';
  import { failureRate, unusedSkills, type UsageRanking } from '../../lib/aggregate.ts';
  import { compact, int, percent } from '../../lib/format.ts';
  import Explain from './Explain.svelte';

  type Tab = 'tools' | 'mcp' | 'causes' | 'skills' | 'agents' | 'hooks' | 'instructions';

  let {
    usage,
    installed,
    failuresPage = false,
    tab = $bindable('tools'),
  }: {
    usage: UsageRanking;
    /** インストール済みの skill(snapshot の記録。無ければ null) */
    installed: { skills: string[]; disabled: string[] } | null;
    /** 失敗の台帳の集計のページ(failures.html)があるか */
    failuresPage?: boolean;
    /** 表示中の種類(要点欄のリンクから skill に切り替えられるよう親と共有する) */
    tab?: Tab;
  } = $props();

  const tabs: { key: Tab; label: string }[] = [
    { key: 'tools', label: 'ツール' },
    { key: 'mcp', label: 'MCP サーバー' },
    { key: 'causes', label: '失敗の要因' },
    { key: 'skills', label: 'skill' },
    { key: 'agents', label: 'agent' },
    { key: 'hooks', label: 'hook' },
    { key: 'instructions', label: '指示ファイル' },
  ];
  type ToolOrder = 'calls' | 'rate';
  let toolOrder = $state<ToolOrder>('calls');

  const TOP_N = 10;
  /** 失敗率で並べるときの下限(結果のあった回数)。少ない回数の 100% が上位を占めないように */
  const RATE_MIN = 5;

  /** 1 行の表示: 名前・棒の値・棒の右の値・補足 */
  interface Row {
    key: string;
    name: string;
    tag?: string;
    value: number;
    valueText: string;
    note: string;
  }

  const pct = (part: number, whole: number): string => (whole > 0 ? percent(part, whole) : '—');
  const rateText = (r: { completed: number; failure: number; denied: number }): string => {
    const v = failureRate(r);
    return v == null ? '結果の記録なし' : `失敗率 ${pct(r.failure + r.denied, r.completed)}(失敗 ${int(r.failure)}・拒否 ${int(r.denied)} / ${int(r.completed)} 回)`;
  };
  /** MCP のツール名は「<サーバー>-<ツール>」なので、表示ではサーバー名の接頭辞を外す */
  const mcpToolLabel = (server: string, name: string): string => (name.startsWith(`${server}-`) ? name.slice(server.length + 1) : name);
  /** 失敗の要因を多い順に n 件(「時間切れ 30・その他 8」)。記録が無ければ空 */
  const causeText = (causes: FailureCauses, n = 2): string => {
    const list = sortedCauses(causes);
    return list
      .slice(0, n)
      .map(([c, k]) => `${FAILURE_CAUSE_LABELS[c]} ${int(k)}`)
      .join('・')
      .concat(list.length > n ? '・…' : '');
  };
  const causeTotal = $derived(usage.causes.reduce((a, c) => a + c.count, 0));
  const causeToolText = (t: { label: string; mcpServer: string | null; count: number }): string => `${t.mcpServer ? `MCP ${t.mcpServer} の ` : ''}${t.label} ${int(t.count)}`;

  const rows = $derived.by((): Row[] => {
    switch (tab) {
      case 'tools': {
        const list =
          toolOrder === 'rate'
            ? usage.tools
                .filter((t) => t.completed >= RATE_MIN)
                .map((t) => ({ t, rate: failureRate(t) ?? 0 }))
                .filter((x) => x.rate > 0)
                .sort((a, b) => b.rate - a.rate || b.t.calls - a.t.calls || a.t.key.localeCompare(b.t.key))
                .map((x) => x.t)
            : usage.tools;
        return list.map((t) => ({
          key: t.key,
          name: t.label,
          tag: t.mcpServer ? 'MCP' : undefined,
          value: toolOrder === 'rate' ? (failureRate(t) ?? 0) : t.calls,
          valueText: toolOrder === 'rate' ? pct(t.failure + t.denied, t.completed) : int(t.calls),
          note: `${toolOrder === 'rate' ? `${int(t.calls)} 回・失敗 ${int(t.failure)}・拒否 ${int(t.denied)}` : rateText(t)}${causeText(t.causes) ? `・主な要因: ${causeText(t.causes)}` : ''}`,
        }));
      }
      case 'causes':
        return usage.causes.map((c) => ({
          key: c.cause,
          name: c.label,
          value: c.count,
          valueText: int(c.count),
          note: `失敗の ${pct(c.count, causeTotal)}・${int(c.sessions)} セッション・${c.tools.slice(0, 3).map(causeToolText).join('・')}${c.tools.length > 3 ? '・…' : ''}`,
        }));
      case 'mcp':
        return usage.mcp.map((m) => ({
          key: m.server,
          name: m.server,
          value: m.calls,
          valueText: int(m.calls),
          note: `ツール ${m.tools.length} 種(${m.tools
            .slice(0, 3)
            .map((t) => `${mcpToolLabel(m.server, t.name)} ${int(t.calls)}`)
            .join('・')}${m.tools.length > 3 ? '・…' : ''})・${rateText(m)}`,
        }));
      case 'skills':
        return usage.skills.map((s) => ({
          key: s.name,
          name: s.name,
          value: s.uses,
          valueText: int(s.uses),
          note: `利用者が呼んだ ${int(s.user)}・エージェントが呼んだ ${int(s.agent)}${s.unknown ? `・不明 ${int(s.unknown)}` : ''}・${int(s.sessions)} セッション`,
        }));
      case 'agents':
        return usage.agents.map((a) => ({
          key: a.name,
          name: a.name,
          value: a.runs,
          valueText: int(a.runs),
          note: `失敗 ${int(a.failed)}(${pct(a.failed, a.runs)})・トークン ${compact(a.tokens)}・${int(a.sessions)} セッション`,
        }));
      case 'hooks':
        return usage.hooks.map((h) => ({ key: h.name, name: h.name, value: h.count, valueText: int(h.count), note: `${int(h.sessions)} セッション` }));
      case 'instructions':
        return usage.instructions.map((i) => ({
          key: i.name,
          name: i.name === 'unknown' ? '不明(特定できず)' : i.name,
          value: i.sessions,
          valueText: `${int(i.sessions)}`,
          note: 'セッションに注入',
        }));
    }
  });
  const shown = $derived(rows.slice(0, TOP_N));
  const max = $derived(Math.max(tab === 'tools' && toolOrder === 'rate' ? 0 : 1, ...shown.map((r) => r.value)) || 1);
  const tabLabel = $derived(tabs.find((t) => t.key === tab)!.label);
  const total = $derived(tab === 'tools' ? usage.tools.length : tab === 'mcp' ? usage.mcp.length : tab === 'causes' ? usage.causes.length : tab === 'skills' ? usage.skills.length : tab === 'agents' ? usage.agents.length : tab === 'hooks' ? usage.hooks.length : usage.instructions.length);

  /** 「読み方」に畳む続きがある種類か */
  const hasMore = $derived(tab === 'tools' || tab === 'causes' || tab === 'skills' || tab === 'instructions');

  const unused = $derived(installed ? unusedSkills(installed.skills, usage.skills.map((s) => s.name)) : []);
  const disabled = $derived(new Set((installed?.disabled ?? []).map((n) => n.toLowerCase())));
</script>

<section class="section" id="usage" aria-labelledby="usage-h">
  <!-- 種類ごとの説明は最初の 1 文だけを見せ、続きは「読み方」に畳む(続きの無い種類では印を出さない)。
       記録の欠けで数えていないもの(要因の記録が無い失敗)は、読み違えないよう畳まずに見せる -->
  <div class="section-head" class:explained={hasMore}>
    <h2 id="usage-h">利用ランキング</h2>
    <div class="seg" role="group" aria-label="ランキングの種類">
      {#each tabs as t}
        <button type="button" aria-pressed={tab === t.key} onclick={() => (tab = t.key)}>{t.label}</button>
      {/each}
    </div>
    <p data-testid="usage-lead">
      {#if tab === 'tools'}
        絞り込み後のツール呼び出しの多い順。
      {:else if tab === 'mcp'}
        MCP サーバー(tool.execution_start の mcpServerName)ごとの呼び出し数と、よく使ったツール。
      {:else if tab === 'causes'}
        ツールの失敗(拒否を除く)を、エラーの種類と文の 1 行目から決まった規則で分けた要因の多い順。{#if usage.causesUnrecorded > 0}要因の記録が無い失敗 {int(usage.causesUnrecorded)} 回(以前の版で集計したセッション)は数えていません。{/if}
      {:else if tab === 'skills'}
        skill の呼び出し回数。
      {:else if tab === 'agents'}
        サブエージェントの起動回数・失敗・使ったトークン(subagent.completed の totalTokens の和)。
      {:else if tab === 'hooks'}
        hook の種類(hookType)ごとの実行回数。
      {:else}
        指示ファイルが注入されたセッション数(ファイル別)。
      {/if}
    </p>
    {#if hasMore}
      <Explain of="利用ランキング" testid="usage-explain">
        {#if tab === 'tools'}
          <p>MCP ツールはサーバーごとに 1 行にまとめています(「MCP」の印)。失敗率は(失敗 + 拒否)÷ 結果の記録がある回数です。</p>
        {:else if tab === 'causes'}
          <p>右に、その要因で失敗したツール(MCP はサーバーの中のツール)を多い順に出します。エラーの文は、秘密らしい文字列を伏せて、失敗 1 件ごとの記録(sessions.json の失敗の台帳)に残しています。{#if failuresPage}ツール・エージェント・skill ごとの集計は<a href="failures.html">失敗の台帳の集計のページ</a>にあります(レポートに入れた記録の全体で計算し、この画面の絞り込みは掛かりません)。{/if}</p>
        {:else if tab === 'skills'}
          <p>「利用者が呼んだ」は skill.invoked の trigger が user-invoked のもの、「エージェントが呼んだ」は agent-invoked と skill ツールの呼び出しです。</p>
        {:else}
          <p>「(user)」はユーザー単位の指示ファイルです。</p>
        {/if}
      </Explain>
    {/if}
  </div>

  {#if tab === 'tools'}
    <div class="order">
      <span class="muted" id="tool-order-l">並べ方</span>
      <div class="seg" role="group" aria-labelledby="tool-order-l">
        <button type="button" aria-pressed={toolOrder === 'calls'} onclick={() => (toolOrder = 'calls')}>呼び出し回数</button>
        <button type="button" aria-pressed={toolOrder === 'rate'} onclick={() => (toolOrder = 'rate')}>失敗率({RATE_MIN} 回以上)</button>
      </div>
    </div>
  {/if}

  {#if shown.length === 0}
    <p class="note" data-testid="usage-empty">
      {tab === 'tools' && toolOrder === 'rate' ? `失敗・拒否のあったツール(結果の記録が ${RATE_MIN} 回以上)はありません。` : `この条件で${tabLabel}の記録はありません。`}
    </p>
  {:else}
    <ol class="bars" aria-label="{tabLabel}のランキング(上位 {shown.length} 件)" data-testid="usage-{tab}">
      {#each shown as r (r.key)}
        <li title="{r.name}: {r.valueText}・{r.note}">
          <span class="name">{#if r.tag}<span class="mark">{r.tag}</span>{/if}{r.name}</span>
          <span class="track">
            <span class="bar" class:rate={tab === 'tools' && toolOrder === 'rate'} style="width:calc((100% - 5em) * {r.value / max})"></span>
            <span class="val">{r.valueText}</span>
          </span>
          <span class="sub">{r.note}</span>
        </li>
      {/each}
    </ol>
  {/if}

  {#if total > 0}
    <details class="tableview">
      <summary class="disc"><Icon name="chevron" />全件を表で見る({int(total)} 件)</summary>
      <div class="table-scroll">
        {#if tab === 'tools'}
          <table class="ledger">
            <thead>
              <tr>
                <th scope="col">ツール</th>
                <th scope="col" class="num">呼び出し</th>
                <th scope="col" class="num">成功</th>
                <th scope="col" class="num">失敗</th>
                <th scope="col" class="num">拒否</th>
                <th scope="col" class="num">結果なし</th>
                <th scope="col" class="num">失敗率</th>
                <th scope="col" class="num">セッション</th>
                <th scope="col">主な失敗の要因</th>
              </tr>
            </thead>
            <tbody>
              {#each usage.tools as t (t.key)}
                <tr>
                  <th scope="row">{#if t.mcpServer}<span class="mark">MCP</span>{/if}{t.label}</th>
                  <td class="num">{int(t.calls)}</td>
                  <td class="num">{int(t.success)}</td>
                  <td class="num">{int(t.failure)}</td>
                  <td class="num">{int(t.denied)}</td>
                  <td class="num">{int(t.calls - t.completed)}</td>
                  <td class="num">{pct(t.failure + t.denied, t.completed)}</td>
                  <td class="num">{int(t.sessions)}</td>
                  <td>{causeText(t.causes, 3) || '—'}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else if tab === 'mcp'}
          <table class="ledger">
            <thead>
              <tr>
                <th scope="col">MCP サーバー</th>
                <th scope="col" class="num">呼び出し</th>
                <th scope="col" class="num">失敗率</th>
                <th scope="col" class="num">セッション</th>
                <th scope="col">ツール(回数)</th>
              </tr>
            </thead>
            <tbody>
              {#each usage.mcp as m (m.server)}
                <tr>
                  <th scope="row">{m.server}</th>
                  <td class="num">{int(m.calls)}</td>
                  <td class="num">{pct(m.failure + m.denied, m.completed)}</td>
                  <td class="num">{int(m.sessions)}</td>
                  <td>{m.tools.map((t) => `${mcpToolLabel(m.server, t.name)} ${int(t.calls)}${t.failure ? `(失敗 ${int(t.failure)}${causeText(t.causes) ? `: ${causeText(t.causes)}` : ''})` : ''}`).join('、')}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else if tab === 'causes'}
          <table class="ledger">
            <thead>
              <tr>
                <th scope="col">失敗の要因</th>
                <th scope="col" class="num">回数</th>
                <th scope="col" class="num">失敗に占める割合</th>
                <th scope="col" class="num">セッション</th>
                <th scope="col">ツール(回数)</th>
              </tr>
            </thead>
            <tbody>
              {#each usage.causes as c (c.cause)}
                <tr>
                  <th scope="row">{c.label}</th>
                  <td class="num">{int(c.count)}</td>
                  <td class="num">{pct(c.count, causeTotal)}</td>
                  <td class="num">{int(c.sessions)}</td>
                  <td>{c.tools.map(causeToolText).join('、')}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else if tab === 'skills'}
          <table class="ledger">
            <thead>
              <tr>
                <th scope="col">skill</th>
                <th scope="col" class="num">回数</th>
                <th scope="col" class="num">利用者が呼んだ</th>
                <th scope="col" class="num">エージェントが呼んだ</th>
                <th scope="col" class="num">不明</th>
                <th scope="col" class="num">セッション</th>
              </tr>
            </thead>
            <tbody>
              {#each usage.skills as s (s.name)}
                <tr>
                  <th scope="row">{s.name}</th>
                  <td class="num">{int(s.uses)}</td>
                  <td class="num">{int(s.user)}</td>
                  <td class="num">{int(s.agent)}</td>
                  <td class="num">{int(s.unknown)}</td>
                  <td class="num">{int(s.sessions)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else if tab === 'agents'}
          <table class="ledger">
            <thead>
              <tr>
                <th scope="col">agent</th>
                <th scope="col" class="num">回数</th>
                <th scope="col" class="num">失敗</th>
                <th scope="col" class="num">トークン</th>
                <th scope="col" class="num">セッション</th>
              </tr>
            </thead>
            <tbody>
              {#each usage.agents as a (a.name)}
                <tr>
                  <th scope="row">{a.name}</th>
                  <td class="num">{int(a.runs)}</td>
                  <td class="num">{int(a.failed)}</td>
                  <td class="num">{int(a.tokens)}</td>
                  <td class="num">{int(a.sessions)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else}
          {@const list = tab === 'hooks' ? usage.hooks : usage.instructions}
          <table class="ledger">
            <thead>
              <tr>
                <th scope="col">{tab === 'hooks' ? 'hook の種類' : '指示ファイル'}</th>
                {#if tab === 'hooks'}<th scope="col" class="num">実行回数</th>{/if}
                <th scope="col" class="num">セッション</th>
              </tr>
            </thead>
            <tbody>
              {#each list as h (h.name)}
                <tr>
                  <th scope="row">{h.name === 'unknown' ? '不明(特定できず)' : h.name}</th>
                  {#if tab === 'hooks'}<td class="num">{int(h.count)}</td>{/if}
                  <td class="num">{int(h.sessions)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
      </div>
    </details>
  {/if}

  {#if tab === 'skills'}
    <div class="unused" id="unused-skills" tabindex="-1" data-testid="unused-skills">
      <h3>インストール済みで未使用の skill</h3>
      {#if !installed}
        <p class="note">インストール済みの記録がありません(スナップショットを取り直すと記録されます。送られたフォルダから集計したときは、送った人が新しい版の atlas で送り直すと付きます)。</p>
      {:else if installed.skills.length === 0}
        <p class="note">~/.copilot/skills/ とプラグインに skill がありません。</p>
      {:else if unused.length === 0}
        <p class="note">インストール済みの {int(installed.skills.length)} 件はすべて、この条件のセッションで使われています。</p>
      {:else}
        <p class="note">
          インストール済み {int(installed.skills.length)} 件のうち、この条件のセッションで一度も呼ばれなかったもの {int(unused.length)} 件(~/.copilot/skills/ とプラグインのディレクトリ名。settings.json で無効にしたものには「無効」と付けています)。
        </p>
        <ul class="names">
          {#each unused as n (n)}
            <li><span class="tag">{n}{#if disabled.has(n.toLowerCase())}<span class="off">無効</span>{/if}</span></li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</section>

<style>
  /* 種類ごとの説明と並べ方は面の上に置き、ランキングの棒だけを角の丸い面にする */
  .order {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin: 0 0 8px;
    font-size: 0.75rem;
  }
  .bars {
    list-style: none;
    margin: 0;
    padding: var(--pad-card);
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    display: grid;
    gap: 8px;
  }
  .bars li {
    display: grid;
    grid-template-columns: minmax(8em, 15em) 1fr;
    gap: 0 12px;
    align-items: center;
    font-size: 0.8125rem;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ink-2);
  }
  .mark {
    display: inline-block;
    margin-right: 6px;
    padding: 0 4px;
    border: 1px solid var(--rule-strong);
    border-radius: var(--r-tag);
    font-size: 0.75rem;
    line-height: 1.4;
    color: var(--ink-2);
    vertical-align: 1px;
  }
  .track {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  /* 棒の根元は直角、値の側の端だけ角 4px(記録の値なので濃い塗り) */
  .bar {
    display: block;
    height: 14px;
    min-width: 2px;
    background: var(--s1);
    border-radius: 0 var(--r-bar) var(--r-bar) 0;
  }
  /* 失敗率は割合で、系列ではない。推定の色(橙)にも注意の色にも見えないよう、中立の濃い灰(記録)で塗る */
  .bar.rate {
    background: var(--ink-3);
  }
  .val {
    font-size: 0.75rem;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .sub {
    grid-column: 2;
    font-size: 0.75rem;
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
  }
  .unused {
    margin-top: var(--gap-grid);
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    padding: var(--pad-card);
  }
  .unused {
    /* 要点欄のリンクで飛んできたときの余白(固定表示の帯の分は html の scroll-padding-top が持つ) */
    scroll-margin-top: 12px;
  }
  .unused:focus {
    outline: none;
  }
  .unused:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .unused .note {
    margin: 4px 0 0;
  }
  .names {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .off {
    margin-left: 6px;
    font-size: 0.75rem;
    color: var(--ink-3);
  }
  @media (max-width: 720px) {
    .bars li {
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
    }
    .sub {
      grid-column: 1;
    }
  }
  /* ハイコントラスト(forced-colors): 塗りが消えるので、棒は文字の色で塗る */
  @media (forced-colors: active) {
    .bar {
      forced-color-adjust: none;
      background: CanvasText;
    }
  }
</style>
