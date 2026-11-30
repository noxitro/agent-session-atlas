<script lang="ts">
  import { aggregate } from '../lib/aggregate.ts';
  import { turnAggregate } from '../lib/turns.ts';
  import { turnsOverLimit, verdictAggregate } from '../lib/verdicts.ts';
  import { wikiReferenced, wikiState } from '../lib/wiki.ts';
  import { flushSync, tick, untrack } from 'svelte';
  import { applyFilter, decodeFilter, decodeTab, decodeView, DEFAULT_TAB, emptyFilter, encodeFilter, encodeState, filterHref, filterOptions, inScope, isEmptyFilter, isStateHash, isTabId, joinIds, knownSelection, taskOf, taskOptions, type FilterState, type TabId } from '../lib/filter.ts';
  import { highlights } from '../lib/highlights.ts';
  import { date, dateTime, int } from '../lib/format.ts';
  import { WIKI_PAGES_DATA_VERSION, type ReportData, type TasksReport } from '../lib/types.ts';
  import FilterBar from './components/FilterBar.svelte';
  import Overview from './components/Overview.svelte';
  import Effect from './components/Effect.svelte';
  import TopProjects from './components/TopProjects.svelte';
  import JudgmentPanel from './components/JudgmentPanel.svelte';
  import Retention from './components/Retention.svelte';
  import Compare from './components/Compare.svelte';
  import ProjectTable from './components/ProjectTable.svelte';
  import UsageRanking from './components/UsageRanking.svelte';
  import Highlights from './components/Highlights.svelte';
  import Insights from './components/Insights.svelte';
  import ExecProfile from './components/ExecProfile.svelte';
  import TurnPhases from './components/TurnPhases.svelte';
  import MonthlyChart from './components/MonthlyChart.svelte';
  import ModelChart from './components/ModelChart.svelte';
  import ModelValue from './components/ModelValue.svelte';
  import SessionTable from './components/SessionTable.svelte';
  import TaskPanel from './components/TaskPanel.svelte';
  import TaskSummary from './components/TaskSummary.svelte';
  import PhaseValue from './components/PhaseValue.svelte';
  import SettingValue from './components/SettingValue.svelte';
  import TrustPanel from './components/TrustPanel.svelte';
  import { effectCost, taskEffectState } from '../lib/task-effect.ts';
  import { costTally } from '../lib/cost.ts';
  import type { ComparePreset } from '../lib/setting-groups.ts';
  import { applyTheme, loadTheme, type ThemeChoice } from './theme.ts';
  import { watchScrollFocus } from './scroll-focus.ts';
  import { STALE_MESSAGE } from '../lib/code-check.ts';
  import { api, foldersApi, serveToken, startHeartbeat, tasksApi, type TasksPayload, type UploadHandlers, type UploadSetting } from './api.ts';
  import { currentView, restoreDone, restoredView, saveView } from './view-restore.ts';
  import { JobStore } from './jobs.svelte.ts';
  import JobActions from './components/JobActions.svelte';
  import SettingsDialog from './components/SettingsDialog.svelte';
  import OpenFolder from './components/OpenFolder.svelte';
  import JobBand from './components/JobBand.svelte';
  import Icon from './components/Icon.svelte';
  import type { MemoSummary } from '../lib/memo.ts';

  let { data, error }: { data: ReportData | null; error: string | null } = $props();

  /** API から読んだメモ(編集モードではこちらを使う。ビルド後に書いたメモも一覧に出る) */
  let liveMemos = $state<Record<string, MemoSummary> | null>(null);
  const sessions = $derived.by(() => {
    const list = data?.sessions ?? [];
    const memos = liveMemos;
    return memos ? list.map((s) => ({ ...s, memo: memos[s.id] ?? null })) : list;
  });
  /** llm-wiki の参照を数えた集計か。絞り込みで変わらないよう、絞り込み前の全セッションと vault の数で 1 度だけ決める(lib/wiki.ts) */
  const wiki = $derived(wikiState(data?.sessions ?? [], data?.wikiVaults));
  const memoCount = $derived(sessions.filter((s) => s.memo).length);
  const wikiCount = $derived(sessions.filter((s) => wikiReferenced(s.wiki)).length);
  const emptyCount = $derived(sessions.filter((s) => s.empty).length);
  const judged = $derived(!!data?.judgments.available);
  /**
   * LLM の判定(工数・依頼ごと)を取り込んだレポートか。集計そのものは LLM を使わないが、判定の値は外部の LLM の結果なので、
   * 上の帯とフッターの「LLM は使っていません」を書き分ける(判定の値と同じ画面で食い違わないように)
   */
  const hasLlmJudgments = $derived(judged || !!data?.turnJudgments?.available);
  /**
   * 管理ツールのタスク。serve から開いた画面は API から読んだもの(詳細ページで直した紐づけも出る)、ほかは埋め込み。
   * 値はすべて集計(Rust)が決めたもので、ここでは数え直さない。紐づけは絞り込み(filter.task)と一覧の 1 行に使う
   */
  let liveTasks = $state<TasksPayload | null>(null);
  // 絞り込んだセッション(--task など)だけで作ったレポートは、絞り込まない API の値で置き換えない(埋め込みのまま)
  const tasks = $derived<TasksReport | null>(liveTasks && !data?.tasks?.scoped ? liveTasks.tasks : (data?.tasks ?? null));
  const taskMap = $derived(taskOf(tasks?.links));
  const taskNames = $derived(new Map((tasks?.items ?? []).map((t) => [t.id, t.name || t.id])));
  /** 詳細ページ(out/tasks/)を書いたタスク: 埋め込みの記録で、セッションが紐づいていたもの(serve で紐づけを変えた後も、集計し直すまでページは前のまま) */
  const taskPages = $derived(new Map((data?.tasks?.items ?? []).filter((t) => t.sessions > 0 && t.page).map((t) => [t.id, t.page!])));

  function initialFilter(): FilterState {
    try {
      return location.hash.length > 1 ? decodeFilter(location.hash) : emptyFilter();
    } catch {
      return emptyFilter();
    }
  }

  let filter = $state<FilterState>(initialFilter());
  // 開いたときの表示の指定(#…&view=unused-skills)。絞り込みの $effect が URL を書き換える前に読んでおく
  const initialView = ((): string | null => {
    try {
      return decodeView(location.hash);
    } catch {
      return null;
    }
  })();
  // 空のセッションを含めるかどうかで母集団が変わる(選択肢の件数・「全 N セッション」もこの範囲で数える)
  const scoped = $derived(sessions.filter((s) => inScope(s, filter)));
  const options = $derived(filterOptions(scoped));
  const filtered = $derived.by(() => applyFilter(sessions, filter, taskMap));
  /** タスクの絞り込みの選択肢(集計対象の範囲で数える) */
  const taskOpts = $derived(tasks ? taskOptions(scoped, taskMap, taskNames) : null);
  const agg = $derived(aggregate(filtered, options.person.length > 0));
  const turnAgg = $derived(turnAggregate(filtered));
  const verdictAgg = $derived(data?.turnJudgments?.available ? verdictAggregate(filtered, data.turnJudgments.phases) : null);
  const all = $derived(aggregate(sessions));
  /** 主役をタスク単位で出すか(Effect の中と同じ関数・同じ入力) */
  const taskState = $derived(taskEffectState(tasks, sessions));
  /** 主役の枠の費用(「信じてよいか」の AIU の記録の割合も同じ母集団で出す。Effect の中と同じ関数・同じ入力) */
  const cost = $derived(effectCost(taskState, filtered, sessions, tasks));
  /** 表示中のセッション全体の費用(「どこで効くか」の依頼に割り振れた分と並べる) */
  const shownCost = $derived(costTally(filtered));
  /** 「何が効くか」の群から「比べる」を開くときの条件(押すたびに seq を進めて当て直す) */
  let compareRequest = $state<(NonNullable<ComparePreset> & { seq: number }) | null>(null);
  let compareSeq = 0;
  const openCompare = (p: NonNullable<ComparePreset>): void => void (compareRequest = { ...p, seq: ++compareSeq });
  // インストール済みの skill: 人に絞っていれば、その人が添えた記録(無ければ全員分)
  const installed = $derived((filter.person && data?.installedByPerson?.[filter.person]) || (data?.installed ?? null));
  const points = $derived(highlights(filtered, agg.usage, { filter, installed }));
  /** 利用ランキングの表示中の種類(要点欄の「未使用の skill」から skill に切り替える) */
  let usageTab = $state<'tools' | 'mcp' | 'causes' | 'skills' | 'agents' | 'hooks' | 'instructions'>('tools');

  /**
   * 本文のタブ(概況・タスク・内訳・一覧。目次の群と同じ)。どのタブの節も描いておき、ほかのタブは hidden で隠す
   * (ページ内リンクの行き先を getElementById で引ける。印刷では全部出す)。
   * 開いたときは URL の tab=…(無ければ概況)。ページ内リンク(#phases など)の行き先が別のタブにあれば、描いた後でそのタブに移る
   */
  let tab = $state<TabId>(
    ((): TabId => {
      try {
        return decodeTab(location.hash) ?? DEFAULT_TAB;
      } catch {
        return DEFAULT_TAB;
      }
    })(),
  );
  /** 要素が入っているタブ(タブの外の要素や null なら null) */
  function panelOf(el: Element | null): TabId | null {
    const v = el?.closest<HTMLElement>('[data-tab-panel]')?.dataset.tabPanel;
    return isTabId(v) ? v : null;
  }
  /** ページ内リンクのハッシュ(#phases)の行き先。空や、絞り込み・タブ・表示の指定(a=b を含む)なら null */
  function anchorTarget(hash: string): HTMLElement | null {
    const frag = hash.replace(/^#/, '');
    if (!frag || isStateHash(frag)) return null;
    let id = frag;
    try {
      id = decodeURIComponent(frag);
    } catch {
      /* そのまま */
    }
    return document.getElementById(id);
  }
  /** 表示の指定(view=…)の行き先と、タブを決めるのに使う節(未使用の skill は種類を切り替えてから描かれるので、利用ランキングの節で決める) */
  const VIEWS: Record<string, { target: string; section: string }> = {
    'unused-skills': { target: 'unused-skills', section: 'usage' },
    sessions: { target: 'sessions', section: 'sessions' },
  };
  /** 今の URL が指すタブ(戻る / 進むで移った先に合わせる) */
  function tabOfLocation(): TabId {
    const h = location.hash;
    if (h.length <= 1) return DEFAULT_TAB;
    // ページ内リンク: 行き先のタブ(#main のようにタブの外なら今のまま)
    if (!isStateHash(h)) return panelOf(anchorTarget(h)) ?? tab;
    const v = VIEWS[decodeView(h) ?? ''];
    return (v ? panelOf(document.getElementById(v.section)) : null) ?? decodeTab(h) ?? DEFAULT_TAB;
  }

  /** URL ハッシュの表示の指定(view=…)に従って、その場所のタブを出してから移る */
  function showView(view: string | null): void {
    const v = VIEWS[view ?? ''];
    if (!v) return;
    if (view === 'unused-skills') usageTab = 'skills';
    const p = panelOf(document.getElementById(v.section));
    if (p) tab = p;
    requestAnimationFrame(() => {
      const el = document.getElementById(v.target);
      el?.scrollIntoView({ block: 'start' });
      if (view === 'unused-skills') el?.focus({ preventScroll: true });
    });
  }

  /**
   * 今の URL が指す絞り込みとタブ。絞り込みは、# が空なら無し、絞り込み・タブ・表示の指定のハッシュならその中身、
   * ページ内リンク(#phases)なら null(今の絞り込みのまま。ページ内リンクの URL は絞り込みを持たない)
   */
  function stateOfLocation(): { filter: FilterState | null; tab: TabId } {
    const h = location.hash;
    if (h.length <= 1) return { filter: emptyFilter(), tab: DEFAULT_TAB };
    if (!isStateHash(h)) return { filter: null, tab: tabOfLocation() };
    return { filter: decodeFilter(h), tab: tabOfLocation() };
  }

  /** 今の絞り込みとタブを URL に書く(履歴には積まない。history.state(戻ったときの見た目。view-restore.ts)は消さずに URL だけ変える) */
  function writeStateUrl(): void {
    const h = encodeState(filter, tab);
    try {
      history.replaceState(history.state, '', h ? `#${h}` : location.pathname + location.search);
    } catch {
      /* file:// で履歴を書けない環境では URL に残さないだけ */
    }
  }

  /** 今のスクロール位置を今の履歴の項目に書く(戻る / 進むでタブが変わったときに、その位置へ戻すため。スクロール中は止まってから書く) */
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  function saveScroll(): void {
    clearTimeout(saveTimer);
    saveView({ y: window.scrollY });
  }
  /**
   * 戻る / 進むで描き直して位置を戻している間(この時刻まで)は、スクロールの位置を書かない(この時刻を過ぎてから 1 回だけ書く)。
   * 描き直しの途中の位置(上の節の高さが変わってブラウザがずらした位置)を、移った先の項目に残さないため
   */
  let settleUntil = 0;

  // 要点欄などの #… リンク(絞り込みの状態)を押したときに絞り込みを切り替える。
  // #overview のようなページ内リンクは、行き先が隠れたタブにあるときだけそのタブに移る
  $effect(() => {
    const onHash = (): void => {
      const h = location.hash;
      // 戻る / 進むで # の無い URL(絞り込みの無い状態は # を書かない)に戻ったら、絞り込みも外す(タブは概況)。
      // 以前は読み飛ばしていたので、要点のリンクで絞り込んでから「戻る」を押しても絞り込みが残っていた
      if (h.length <= 1) {
        if (!isEmptyFilter(filter)) filter = emptyFilter();
        tab = DEFAULT_TAB;
        return;
      }
      if (!isStateHash(h)) {
        // ふつうは押したとき(下の click)か popstate で移り終えている。popstate を出さないブラウザや、URL を手で書き換えたときのため
        const el = anchorTarget(h);
        const p = panelOf(el);
        if (el && p && p !== tab) {
          tab = p;
          void tick().then(() => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
        }
        return;
      }
      // 戻る / 進むでは popstate で同じ絞り込みにしてある。同じなら置き換えない(描き直すと、戻した位置が上の節の高さの変化でずれる)
      const f = decodeFilter(h);
      if (encodeFilter(f) !== encodeFilter(filter)) filter = f;
      // 表示の指定があればその場所(のタブ)へ。無ければ tab=… のタブ(戻る / 進むで移った先。位置はブラウザと popstate が戻す)
      const view = decodeView(h);
      if (view) {
        showView(view);
        // 表示の指定は 1 回だけ効かせるもので、URL には残さない(絞り込みとタブだけにする)。絞り込みが変わらなければ上の
        // 書き換えの effect は動かないので、ここで書き換える。残すと、戻る / 進むでこの項目に来るたびにその場所へ飛び直す
        writeStateUrl();
      } else tab = decodeTab(h) ?? DEFAULT_TAB;
    };
    // 戻る / 進む: 移った先の絞り込みとタブを両方ここで当てて描き直してから(flushSync)、位置を戻す。
    // popstate → ブラウザが位置を戻す → hashchange の順に来るので、絞り込みを hashchange まで待つと、
    // 戻した後で上の節の高さが変わり(絞り込みを外すと要点などが伸びる)、ブラウザのスクロールの固定(scroll anchoring)で位置がずれる。
    // その項目に残した位置(saveScroll)があれば自分でも戻す。ブラウザが覚えた位置は、別のタブの節へのリンクを押したとき、
    // タブを切り替えた後(ページの長さが変わった後)の位置になっていることがあるので、ブラウザが戻した後(次の描画の前)にもう一度合わせる
    const onPop = (): void => {
      clearTimeout(saveTimer); // 前の項目の位置を、移った先の項目に書かない
      const next = stateOfLocation();
      const tabChanged = next.tab !== tab;
      const filterChanged = next.filter != null && encodeFilter(next.filter) !== encodeFilter(filter);
      if (!tabChanged && !filterChanged) return;
      settleUntil = performance.now() + 500;
      if (filterChanged) filter = next.filter!;
      tab = next.tab;
      flushSync();
      const y = currentView()?.y;
      if (y == null && !tabChanged) return; // 絞り込みだけが変わり、残した位置も無い: 描き終えた後でブラウザが戻す位置のまま
      const go = (): void => {
        if (y != null) window.scrollTo({ top: y, behavior: 'instant' });
        else anchorTarget(location.hash)?.scrollIntoView({ block: 'start', behavior: 'instant' });
      };
      go();
      requestAnimationFrame(go);
    };
    const onScroll = (): void => {
      clearTimeout(saveTimer);
      // 戻している間のスクロールは、戻し終えた後(その時刻の 0.2 秒後)の位置を 1 回だけ書く。
      // 途中の位置は書かず、その間に自分でスクロールして止めた位置も落とさない
      const wait = Math.max(0, settleUntil - performance.now());
      saveTimer = setTimeout(saveScroll, wait + 200);
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onPop);
    window.addEventListener('scroll', onScroll, { passive: true });
    if (initialView) showView(initialView);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('scroll', onScroll);
      clearTimeout(saveTimer);
    };
  });

  /** タブへのリンク(今の絞り込みはそのまま。概況は tab を書かない) */
  const tabHref = (t: TabId): string => filterHref(filter, null, t);
  /**
   * タブを開く(目次のタブ。広い幅はサイドバーの第 1 段、狭い幅は上の帯の先頭)。履歴に積むので「戻る」で前のタブに戻る。
   * 新しいタブで開くなどの修飾つきの押し方はブラウザに任せる(リンクの href がそのタブの URL)
   */
  function openTab(e: MouseEvent, t: TabId): void {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (t !== tab) {
      saveScroll(); // 今の項目に今の位置を残してから積む(戻ったときにその位置へ)
      const h = encodeState(filter, t);
      try {
        history.pushState(null, '', h ? `#${h}` : location.pathname + location.search);
      } catch {
        /* file:// で履歴を書けない環境では、タブだけ切り替える */
      }
      tab = t;
      flushSync();
    }
    // ページがタブの中身の先頭より下までスクロールしていれば、中身の先頭が上端(狭い幅では固定した目次の行の下)から
    // 節の飛び先と同じ余白(12px)の位置へ(ページの先頭までは戻さない)
    const top = document.querySelector<HTMLElement>('[data-tab-panel]:not([hidden])')?.getBoundingClientRect().top;
    const gap = topbarPx + PANEL_GAP;
    // 上端は小数の位置になることがある(上の行の高さが字の大きさから決まるため)。切り捨てて、中身が上の帯の下に少しも隠れないようにする
    if (top != null && top < gap) window.scrollTo({ top: Math.floor(window.scrollY + top - gap), behavior: 'instant' });
  }
  /** タブを押したときの、タブの中身の先頭と画面の上端(狭い幅では固定した目次の行の下)の間(節の飛び先の scroll-margin-top と同じ) */
  const PANEL_GAP = 12;

  // タブを切り替えて、焦点のあった要素が隠れたタブに入ったら(戻る / 進む・ページ内リンクで切り替えたとき)、焦点を目次の今のタブのリンクへ移す
  // (広い幅はサイドバー、狭い幅は上の帯)。目次の節のリンク(タブが替わると目次から消える)に焦点があったときも同じ。
  // そのままだと焦点が body に落ち、キーボードで続けて操作できない。スクロールはさせない
  let lastFocus: Element | null = null;
  let lastFocusInToc = false;
  $effect(() => {
    const onFocus = (e: FocusEvent): void => {
      lastFocus = e.target as Element | null;
      lastFocusInToc = !!lastFocus?.closest?.('nav.toc');
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  });
  // 幅が変わったとき(wide。matchMedia の change は描画の段で遅れて届く)も同じ: 目次は広い幅の木と狭い幅の行で別の要素なので、
  // 描き直すと焦点のあったタブのリンクが消えて body に落ちる。タブを替えた直後に幅の切り替えが届くと、ここで移した焦点も消えるため、
  // 描き直した後の今のタブのリンクへ移し直す
  $effect(() => {
    void tab;
    void wide;
    untrack(() => {
      const inHidden = (el: Element | null): boolean => !!el?.isConnected && !!el.closest('[data-tab-panel]')?.hasAttribute('hidden');
      const now = document.activeElement;
      // ブラウザが隠れた要素から焦点を外すのは次の描画のとき(それまでは隠れた要素のまま)。外れた後なら body。
      // 目次の節のリンクは、タブが替わると描き直して消える(この effect の時点で消えていて、焦点は body)
      const lost = inHidden(now) || ((!now || now === document.body) && (inHidden(lastFocus) || (lastFocusInToc && !!lastFocus && !lastFocus.isConnected)));
      if (lost) railEl?.querySelector<HTMLElement>('.toc-tabs a.toc-tab[aria-current="page"]')?.focus({ preventScroll: true });
    });
  });

  // あふれてスクロールする表の枠にキーボードで届くようにする(描画が変わるたびに付け直す)
  $effect(() => watchScrollFocus(document.body));

  // 開いたとき: ページ内リンクのハッシュ(詳細ページからの atlas.html#phases、#exec-modes-h など)の行き先が別のタブにあれば、そのタブを出してから行き先へ移る。
  // 戻る / 進む・再読み込みで別のページから開かれたら、離れたときのスクロール位置に戻す(描いてから。ブラウザに任せると描く前の短いページで先頭になる)。
  // 離れるときに今の位置を履歴の項目に書く(view-restore.ts)。
  // URL を書き換える effect(下)より先に置く(ここで決めたタブを、その effect が書く URL に残すため)
  $effect(() =>
    untrack(() => {
      const y = restoredView()?.y;
      const target = anchorTarget(location.hash);
      const p = panelOf(target);
      const moved = !!p && p !== tab;
      if (p && moved) tab = p;
      // scrollRestoration は 'auto' のままにする('manual' にすると、目次や要点のリンクで移ってからの「戻る」でブラウザが位置を戻さなくなる)
      // 本文を描き終えてから戻す。後から高さが変わる(サーバから読んだ帯が出るなど)ときのため、
      // 少し後にもう一度だけ合わせる(その間に自分でスクロールしたら合わせない)。1px のずれでも合わせる
      // (ブラウザが戻す位置や、端数の高さの要素によるずれが、ちょうど 1px のことがある)
      const restore = y != null && y > 0;
      const go = (): void => {
        if (restore) window.scrollTo({ top: y, behavior: 'instant' });
        else target?.scrollIntoView({ block: 'start', behavior: 'instant' });
      };
      const start = (): void => {
        if (!restore && !target) return;
        const before = (): number => (restore ? window.scrollY : (target?.getBoundingClientRect().top ?? 0));
        go();
        const at = before();
        let userMoved = false;
        const stop = (): void => void (userMoved = true);
        addEventListener('wheel', stop, { once: true, passive: true });
        addEventListener('keydown', stop, { once: true });
        addEventListener('touchstart', stop, { once: true, passive: true });
        setTimeout(() => {
          if (!userMoved && (restore ? Math.abs(window.scrollY - y) >= 1 : Math.abs(before() - at) >= 1)) go();
          removeEventListener('wheel', stop);
          removeEventListener('keydown', stop);
          removeEventListener('touchstart', stop);
        }, 300);
      };
      // 描き終えてから(タブを替えたときの hidden と、狭い幅の目次の行の高さ --topbar-h が入ってから)移る
      void tick().then(start);
      restoreDone();
      const onHide = (): void => saveView({ y: window.scrollY });
      addEventListener('pagehide', onHide);
      return () => removeEventListener('pagehide', onHide);
    }),
  );

  // 絞り込みを変えたら URL を書き換える(履歴には積まない)。今のタブの指定は残す(タブを変えたときは、ここでは書かない)
  $effect(() => {
    void encodeFilter(filter);
    untrack(writeStateUrl);
  });

  let theme = $state<ThemeChoice>(loadTheme());
  function setTheme(t: ThemeChoice): void {
    theme = t;
    applyTheme(t);
  }

  function setFilter(patch: Partial<FilterState>): void {
    filter = { ...filter, ...patch };
  }
  function reset(): void {
    filter = emptyFilter();
  }

  // セッションの選択(一覧のチェック欄)。状態は画面内だけ(保存しない)。
  // filter.ids が変わったとき(「集計」、ハッシュから開いた、戻る)は選択を ids に揃える = 絞り込み中の一覧は全てチェック済みで出る
  let selected = $state<Set<string>>(new Set());
  const knownIds = $derived(new Set(sessions.map((s) => s.id)));
  // 依存は ids の文字列だけ(文字列が同じなら走らない = 外したチェックが戻らない)
  const filterIds = $derived.by(() => filter.ids);
  // 選んだ N 件の絞り込みを外したときはチェックも外す(残すと、別のページにあって見えないセッションが次の集計に黙って混ざる)
  let prevIds = '';
  $effect(() => {
    const ids = filterIds;
    // 記録に無い id(共有された URL に混じるもの)は選択に入れない(件数を記録どおりにする)
    if (ids) selected = knownSelection(ids, knownIds);
    else if (prevIds) selected = new Set();
    prevIds = ids;
  });
  /** チェックしたものだけで集計する(他の条件と AND) */
  function applySelection(): void {
    if (selected.size) setFilter({ ids: joinIds(selected) });
  }
  /** 選択を外す。選択で集計中ならその条件も外す(チェックが無いのに「選んだ N 件」で絞られたままにしない) */
  function clearSelection(): void {
    selected = new Set();
    if (filter.ids) setFilter({ ids: '' });
  }
  // --- 編集モード(atlas serve から開いたとき)。画面と保存の境界は api.ts の小さな API だけ ---
  /** serve が meta に入れた token(file:// や共有用の 1 ファイルでは null) */
  const token = serveToken();
  /** http(s) で開かれ、token があり、GET api/state が成功した */
  let editable = $state(false);
  /** 別のフォルダを開いた画面(サーバが読むだけと答えた)。集計し直す・判定は使えるが、メモ・アップロード先は書き換えない */
  let readOnly = $state(false);
  /** アップロード先・まとめて送る印を書き換えられるか */
  const canEdit = $derived(editable && !readOnly);
  /** heartbeat が失敗した(サーバが止まった)。閲覧はそのまま、編集だけ無効 */
  let serverDown = $state(false);
  /** サーバがこの画面と違う版(atlas を更新した後も、前から動いているサーバが応えている)。閲覧と編集はそのまま、帯で知らせる */
  let serverStale = $state(false);
  /** 「別のフォルダを開く」で開いた画面なら、そのフォルダ(サーバに聞く。~/.copilot の形のフォルダは埋め込みの source に出ないため) */
  let liveSource = $state<{ name: string; path: string; settings?: { name: string; path: string } | null } | null>(null);
  /** この画面が使っている設定のフォルダ(共有の AtlasSettings。サーバに聞く。使っていなければ null) */
  const settingsLabel = $derived(liveSource?.settings ?? null);
  /** この画面が集計しているフォルダ(この PC のセッションなら null) */
  const sourceLabel = $derived(liveSource ?? (data?.source ? { name: data.source.name, path: data.source.path } : null));
  $effect(() => {
    if (sourceLabel) document.title = `${sourceLabel.name} | Copilot Session Atlas`;
  });
  $effect(() => {
    if (!token) return;
    const stop = startHeartbeat(
      token,
      () => {
        serverDown = true;
        editable = false;
      },
      { onStale: () => (serverStale = true) },
    );
    // 1 回だけ試す。失敗しても(古い serve など)黙って閲覧専用にする
    api
      .state()
      .then((s) => {
        liveMemos = s.memos ?? null; // 古い serve には無い(埋め込みの抜粋を残す)
        uploadSetting = s.upload ?? null; // 古い serve には無い(アップロードの操作を出さない)
        readOnly = s.readOnly === true;
        editable = true;
        // 古い serve には無い(失敗しても、埋め込みのタスクだけで出す)
        tasksApi
          .get(token)
          .then((t) => (liveTasks = t))
          .catch(() => {});
        // 古い serve には無い(失敗しても、埋め込みの source だけで出す)
        foldersApi
          .list(token)
          .then((l) => (liveSource = l.current))
          .catch(() => {});
      })
      .catch(() => {});
    return stop;
  });
  // 画面からの操作(集計し直す・判定の添付ファイルを作る)。編集できるとき(serve から開いた画面)だけ。サーバが止まったら読むのもやめる
  const jobStore = token ? new JobStore(token) : null;
  $effect(() => {
    if (!jobStore || !editable || serverDown) return;
    jobStore.startPolling();
    return () => jobStore.stopPolling();
  });
  // 今の絞り込み(空を含めるかの条件を除く)に当てはまる空のセッション数。表紙の「除外」の件数に使う
  /** 今の絞り込みで、空のセッションも含めたときに出るセッション */
  const emptyRelaxed = $derived(applyFilter(sessions, { ...filter, empty: '1' }, taskMap));
  const emptyInFilter = $derived(emptyRelaxed.filter((s) => s.empty).length);
  /** アップロード先(atlas.config.json の uploadRoot)。serve が教えてくれたときだけ設定に出す */
  let uploadSetting = $state<UploadSetting | null>(null);
  const uploadHandlers = $derived<UploadHandlers | undefined>(
    uploadSetting
      ? {
          setting: uploadSetting,
          pick: async () => {
            const r = await api.pickUploadRoot(token!);
            if (r.root && uploadSetting) uploadSetting = { ...uploadSetting, root: r.root, error: null };
            return r.root;
          },
          setRoot: async (root) => {
            const r = await api.setUploadRoot(token!, root);
            if (uploadSetting) uploadSetting = { ...uploadSetting, root: r.root, error: null };
            return r.root;
          },
        }
      : undefined,
  );
  /** upload-project.bat がまとめて送るプロジェクトの印(プロジェクト別の表)。serve が教えてくれたときだけ出す */
  let sendIssued = 0;
  const projectSend = $derived(
    uploadSetting?.projects
      ? {
          projects: uploadSetting.projects,
          error: uploadSetting.error,
          toggle: async (project: string, on: boolean) => {
            const seq = ++sendIssued;
            const r = await api.setUploadProject(token!, project, on);
            if (!uploadSetting) return;
            // 最後に出した要求の答えなら、サーバの一覧(ほかで書き換えた分も入る)をそのまま使う。
            // 先に出した要求の答えが後から届いたときは、その印だけを反映する(新しい一覧を古い一覧で上書きしない)
            const cur = uploadSetting.projects ?? [];
            const projects = seq === sendIssued ? r.projects : on ? (cur.includes(project) ? cur : [...cur, project]) : cur.filter((x) => x !== project);
            uploadSetting = { ...uploadSetting, projects };
          },
        }
      : undefined,
  );
  /**
   * 画面の設定の「まとめて送るプロジェクト」に出す、集計のプロジェクト(絞り込みに関係なく全部)。
   * 空のセッションだけのプロジェクトは出さない(upload-project.bat は空のセッションを送らないので、印を付けても何も送られない)
   */
  const settingsProjects = $derived(aggregate(sessions.filter((x) => !x.empty)).byProject.map((b) => ({ key: b.key, label: b.label, sessions: b.sessions })));

  /** 効いている絞り込みの条件の数(期間は開始・終了で 1 つ、セッションの選択は 1 つ) */
  const activeConditions = $derived.by(() => {
    let n = filter.from || filter.to ? 1 : 0;
    for (const k of ['project', 'person', 'client', 'model', 'branch', 'coverage', 'taskCategory', 'tool', 'ids', 'memo', 'wiki', 'task'] as const) if (filter[k]) n++;
    if (filter.empty === '1') n++;
    return n;
  });

  /** 目次の節の 1 項目(ページ内の節) */
  type TocItem = { id: string; label: string };
  /**
   * 目次。広い画面(768px 以上)では左のサイドバーに開閉できる木(タブ 4 つの行に開閉の印と節の数。今のタブは開き、ほかのタブは閉じておく。
   * 閉じたタブも開けば節が並ぶ)、狭い画面では上部の固定した 1 行(タブ 4 つ + 今のタブの節。木にしない)。どちらも最後に別のページ。
   * タブ(概況・タスク・内訳・一覧)ごとの節の並びは本文の並びと同じにし、そのタブに実際に出る節だけを入れる(節の数はこの項目の数)。
   * タスクのタブは、タスクの設定が無いときも出す(設定の仕方の案内だけ)
   */
  const tocGroups = $derived.by((): { title: string; tab: TabId; items: TocItem[] }[] => [
    {
      title: '概況',
      tab: 'overview',
      items: [
        { id: 'effect', label: '効いているか' },
        { id: 'where', label: 'どこで効くか' },
        { id: 'what', label: '何が効くか' },
        { id: 'trust', label: '信じてよいか' },
        { id: 'overview', label: '規模と推移' },
        { id: 'top-projects', label: 'プロジェクト上位' },
        { id: 'highlights', label: '要点' },
        ...(judged ? [{ id: 'judgments', label: 'AI 投入量 vs 推定人手工数' }] : []),
        ...(data?.retention ? [{ id: 'retention', label: 'AI の変更の残存' }] : []),
        { id: 'phases', label: '工程と詰まり' },
        { id: 'insights', label: '改善点' },
        ...(wiki === 'counted' ? [{ id: 'insights-wiki', label: 'llm-wiki' }] : []),
        { id: 'detail', label: '集計明細' },
        { id: 'compare', label: '比べる' },
      ],
    },
    {
      title: 'タスク',
      tab: 'tasks',
      items: tasks
        ? [
            { id: 'task-effect', label: 'タスクの効果' },
            { id: 'tasks', label: 'タスクごと' },
          ]
        : [{ id: 'tasks', label: 'タスクの設定' }],
    },
    {
      title: '内訳',
      tab: 'breakdown',
      items: [
        { id: 'usage', label: '利用ランキング' },
        { id: 'exec', label: '実行の性質' },
        ...(options.person.length > 0 ? [{ id: 'people', label: '人別' }] : []),
        { id: 'projects', label: 'プロジェクト別' },
        { id: 'monthly', label: '月別推移' },
        { id: 'models', label: 'モデル別' },
        { id: 'model-value', label: 'モデルと推論強度の効果' },
      ],
    },
    { title: '一覧', tab: 'list', items: [{ id: 'sessions', label: 'セッション一覧' }] },
  ]);
  /** 今のタブの群(現在地の印を付ける群。狭い幅の行に節を出す群) */
  const currentGroup = $derived(tocGroups.find((g) => g.tab === tab) ?? tocGroups[0]);
  /**
   * 目次の木(広い幅)の開閉。今のタブは開いておき、ほかのタブは閉じておく。利用者が印で開いたタブ(tocOpened)は、
   * タブを替えても開いたまま(替えて離れたタブは、自分で開いたもの以外は閉じる)。利用者が今のタブを閉じたら、そのタブにいる間だけ閉じる(tocClosed)。
   * 画面の中だけの状態で、読み込み直すと初期(今のタブだけ開く)に戻る
   */
  let tocOpened = $state<TabId[]>([]);
  let tocClosed = $state<TabId | null>(null);
  // タブが替わったら、今のタブを閉じた印を忘れる(戻ってきたタブは開く)
  $effect.pre(() => {
    void tab;
    untrack(() => (tocClosed = null));
  });
  const tocOpen = (t: TabId): boolean => (t === tab ? tocClosed !== t : tocOpened.includes(t));
  function toggleToc(t: TabId): void {
    const open = tocOpen(t);
    tocOpened = open ? tocOpened.filter((x) => x !== t) : [...tocOpened, t];
    if (t === tab) tocClosed = open ? t : null;
  }
  /** 付録(別のページ。同じウィンドウで開く)。目次では線で区切った「別のページ」の群にし、項目に「別のページ」の印を付ける */
  const pageLinks = $derived<{ href: string; label: string }[]>([
    ...(data?.failures ? [{ href: 'failures.html', label: '失敗の台帳の集計' }] : []),
    ...(data?.library ? [{ href: 'instructions.html', label: '指示文と skill' }] : []),
    { href: 'glossary.html', label: '用語の説明' },
  ]);
  /** 広い画面(768px 以上。目次はサイドバー)。目次の作り(節をタブの下に入れ子にするか、行に続けて並べるか)を分ける */
  const wideQuery = matchMedia('(min-width: 768px)');
  let wide = $state(wideQuery.matches);
  $effect(() => {
    const on = (): void => void (wide = wideQuery.matches);
    wideQuery.addEventListener('change', on);
    return () => wideQuery.removeEventListener('change', on);
  });

  /** 読んでいる節(目次の現在地の印)。今のタブの節のうち、見出しが画面上部 1/3(固定行の下)を越えた最後の節 */
  let current = $state('effect');
  /** 目次と件数の帯の高さ。狭い画面では上部に固定するので、ページ内リンクの飛び先をこの分だけ下げる(--topbar-h) */
  let railHeight = $state(0);
  let topbarPx = 0;
  let railEl = $state<HTMLElement | null>(null);
  $effect(() => {
    topbarPx = wide ? 0 : railHeight;
    document.documentElement.style.setProperty('--topbar-h', `${topbarPx}px`);
  });
  $effect(() => {
    const ids = currentGroup.items.map((i) => i.id);
    if (!ids.length) return;
    let queued = false;
    const mark = (): void => {
      queued = false;
      const line = topbarPx + Math.min(160, window.innerHeight / 3);
      let cur = ids[0];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) cur = id;
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) cur = ids[ids.length - 1];
      current = cur;
    };
    const onScroll = (): void => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(mark);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    mark();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  });
  // 狭い画面の目次行は横に流れるので、現在地の項目が見える位置まで行をずらす(ページは動かさない)
  $effect(() => {
    void current;
    void tab;
    // 節の現在地(aria-current="true")。タブのリンク(aria-current="page")は行の先頭にある
    const a = railEl?.querySelector<HTMLElement>('.toc a[aria-current="true"]');
    const ol = a?.closest<HTMLElement>('.toc');
    if (!a || !ol || ol.scrollWidth <= ol.clientWidth) return;
    // 行(.toc)の中身の座標で測る(offsetLeft は位置の基準が行の外の帯になり、行の余白の分ずれる)
    const l = a.getBoundingClientRect().left - ol.getBoundingClientRect().left + ol.scrollLeft;
    const r = l + a.offsetWidth;
    // 行の先頭に留めたタブの幅の分は、リンクが隠れる
    const pinned = ol.querySelector<HTMLElement>('.toc-tabs')?.offsetWidth ?? 0;
    if (l < ol.scrollLeft + pinned) ol.scrollLeft = l - pinned - 12;
    else if (r > ol.scrollLeft + ol.clientWidth) ol.scrollLeft = r - ol.clientWidth + 12;
  });
  // 詳細・用語ページの「← 戻る」が history.back() で絞り込みを保てるよう、このページから別ページへ移るときに印を残す(file:// では referrer が無い)
  $effect(() => {
    const onClick = (e: MouseEvent): void => {
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!a) return;
      const href = a.getAttribute('href') ?? '';
      if (!href.startsWith('#')) {
        try {
          sessionStorage.setItem('atlas-return', '1');
        } catch {
          /* 保存できない環境では普通のリンクとして戻る */
        }
        return;
      }
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      // ページ内リンク: 移る前の位置を今の履歴の項目に残す(戻るでタブが変わるときに使う)。
      // 行き先が隠れたタブにあれば先にそのタブを出す(そのあとブラウザがいつもどおり行き先へスクロールし、履歴にも積む)
      saveScroll();
      const el = anchorTarget(href);
      const p = panelOf(el);
      if (el && !p) {
        // どのタブにも入っていない行き先(「本文へ移動」の #main など): URL を書き換えない(書くと tab=… が消え、再読み込みで概況に戻る)。
        // ブラウザのページ内移動と同じく、そこへスクロールして、焦点を受けられる要素なら焦点も移す
        e.preventDefault();
        el.scrollIntoView({ block: 'start' });
        if (el.hasAttribute('tabindex') || el.tabIndex >= 0) el.focus({ preventScroll: true });
        return;
      }
      if (el && p && p !== tab) {
        tab = p;
        flushSync();
      }
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  });

  const scopeNotes = $derived.by(() => {
    if (!data) return [];
    const s = data.scope;
    const notes: string[] = [];
    if (s.since) notes.push(`${s.since} 以降`);
    if (s.project) notes.push(`プロジェクト ${s.project}`);
    if (s.client) notes.push(`クライアント ${s.client}`);
    if (s.model) notes.push(`モデル ${s.model}`);
    if (s.branch) notes.push(`ブランチ ${s.branch}`);
    return notes;
  });
</script>

<!-- 目次のタブの節(広い幅ではタブの下の入れ子、狭い幅では行のタブの後ろ)。ほかのタブの節(.other)は現在地の印を付けず、字を一段淡くする。
     押すと、そのタブに切り替えてその節へ移る(ページ内リンクの行き先が隠れたタブにあるときの動き) -->
{#snippet sections(g: { title: string; tab: TabId; items: TocItem[] })}
  <ol class="toc-secs" class:other={g.tab !== tab} id="toc-secs-{g.tab}" aria-label="{g.title}の節">
    {#each g.items as it (it.id)}
      <li><a href="#{it.id}" aria-current={g.tab === tab && current === it.id ? 'true' : undefined}>{it.label}</a></li>
    {/each}
  </ol>
{/snippet}
<!-- 目次のタブへのリンク(広い幅は木の行、狭い幅は行の先頭) -->
{#snippet tabLink(g: { title: string; tab: TabId })}
  <a class="toc-tab" href={tabHref(g.tab)} aria-current={tab === g.tab ? 'page' : undefined} onclick={(e) => openTab(e, g.tab)} data-testid="toc-tab-{g.tab}">{g.title}</a>
{/snippet}

{#if !data}
  <main class="wrap error-page">
    <h1 translate="no">Copilot Session Atlas</h1>
    <p role="alert" class="error-box">{error ?? 'データを読めませんでした。'}</p>
  </main>
{:else}
  <a class="skip" href="#main">本文へ移動</a>
  <header class="masthead">
    <div class="wrap mast-row" class:wide={tab === 'list'}>
      <div class="mast-title">
        <h1 translate="no">Copilot Session Atlas</h1>
        <!-- 生成日時と集計対象を 1 行に。区切りの「・」で項目を分け、日付と件数の項目の途中では折り返さない(狭い幅では項目ごとに次の行へ。先頭の説明は長いので途中でも折り返す) -->
        <p class="mast-sub">
          <span data-testid="mast-llm">{#if hasLlmJudgments}GitHub Copilot のセッションログの集計(集計に LLM は使っていません。推定人手工数などの判定だけ、外部の LLM の結果を取り込んでいます){:else}GitHub Copilot のセッションログの集計(LLM は使っていません){/if}</span><span class="sep">・</span><span class="nw">生成 {dateTime(data.generatedAt)}</span><span class="sep">・</span><span class="nw">記録期間 {date(all.overall.firstAt)}〜{date(all.overall.lastAt)}</span><span class="sep">・</span>{#if filter.empty === '1'}<span class="nw">記録 {int(sessions.length)} 件すべてを集計</span><span class="nw">(うち空のセッション {int(emptyCount)} 件)</span>{:else}<span class="nw">記録 {int(sessions.length)} 件のうち {int(scoped.length)} 件を集計</span><span class="nw">(空のセッション {int(emptyCount)} 件を除外)</span>{/if}
        </p>
      </div>
      <div class="mast-tools">
        {#if editable && jobStore}<JobActions jobs={jobStore} disabled={serverDown} tasks={liveTasks?.tasks ? { configured: liveTasks.tasks.configured, readOnly: liveTasks.readOnly } : null} /><SettingsDialog jobs={jobStore} disabled={serverDown} upload={uploadHandlers} send={canEdit ? projectSend : undefined} projects={settingsProjects} /><OpenFolder token={jobStore.token} disabled={serverDown} />{/if}
        {#if sourceLabel}<span class="tag" title={sourceLabel.path} data-testid="source-tag">対象: {sourceLabel.name}</span>{/if}
        {#if settingsLabel}<span class="tag" title={settingsLabel.path} data-testid="settings-tag">設定: {settingsLabel.name}</span>{/if}
        {#if readOnly}<span class="tag" title={liveTasks && !liveTasks.readOnly && liveTasks.tasks ? 'メモは、送った人が付けたものを出します。この画面では書き換えません(集計し直す・判定はできます)。管理ツールのタスクの紐づけは、設定のフォルダに書くので、この画面で変えられます' : 'メモは、送った人が付けたものを出します。この画面では書き換えません(集計し直す・判定はできます)'} data-testid="readonly-tag">読むだけ</span>{/if}
        {#if data.atlasBuilds}<span class={data.atlasBuilds.ok ? 'tag' : 'tag warn'} title={[data.atlasBuilds.headline, ...data.atlasBuilds.lines].join('\n')} data-testid="atlas-builds-tag">送った atlas: {data.atlasBuilds.short}</span>{/if}
        {#if scopeNotes.length}<span class="tag" title="atlas build の実行時に絞り込んだ条件">出力時の絞り込み: {scopeNotes.join('、')}</span>{/if}
        <div class="seg" role="group" aria-label="配色">
          {#each [['auto', '自動'], ['light', 'ライト'], ['dark', 'ダーク']] as [v, label]}
            <button type="button" aria-pressed={theme === v} onclick={() => setTheme(v as ThemeChoice)}>{label}</button>
          {/each}
        </div>
      </div>
    </div>
  </header>

  <!-- 一覧タブは横に長い表なので、幅の上限を外して画面の幅まで使う -->
  <div class="shell" class:wide={tab === 'list'}>
    <div class="rail" bind:this={railEl} bind:offsetHeight={railHeight}>
      <div class="rail-in wrap">
        <!-- 件数と絞り込みの解除。広い幅では目次の上(どのタブでも最初の 1 画面に入る)、狭い幅では上部の 1 行の右端(order で後ろへ) -->
        <div class="status">
          <p class="count" aria-live="polite" aria-atomic="true">
            <span class="w">表示中</span> <strong data-testid="shown-count">{int(filtered.length)}</strong> / <span class="w">集計対象</span> {int(scoped.length)} <span class="w">セッション</span><span class="u" aria-hidden="true">件</span>
          </p>
          <p class="active" class:on={activeConditions > 0}>
            {#if activeConditions > 0}<span class="badge">{activeConditions}</span> <span class="w">条件で絞り込み中</span><span class="u" aria-hidden="true">条件</span><span class="sr-only">条件で絞り込み中</span>{/if}
          </p>
          <button type="button" class="btn" disabled={isEmptyFilter(filter)} onclick={reset}>解除</button>
        </div>
        <!-- 目次: タブ 4 つ(節を入れ子にする)→ 別のページ(付録)。広い幅では開閉できる木: どのタブの行にも開閉の印(リンクとは別のボタン)と節の数を付け、
             開いたタブの節をその下に字下げして並べる(今のタブは開き、ほかのタブは閉じておく)。
             狭い幅ではタブを行の先頭に留めて、続けて今のタブの節と別のページを横に流す(木にしない。ほかのタブの節は、そのタブを押すと出る) -->
        <nav class="toc" aria-label="ページ内の移動">
          <div class="toc-group toc-tabs" role="group" aria-label="タブ">
            <ol>
              {#each tocGroups as g (g.tab)}
                {@const t = g.tab}
                <li>
                  {#if wide}
                    {@const open = tocOpen(t)}
                    <div class="toc-row">
                      <button type="button" class="toc-disc" aria-expanded={open} aria-controls={open ? `toc-secs-${t}` : undefined} aria-label="{g.title}の節({g.items.length} 件)" onclick={() => toggleToc(t)} data-testid="toc-disc-{t}"><Icon name="chevron" /></button>
                      {@render tabLink(g)}
                      <span class="cnt" aria-hidden="true" data-testid="toc-count-{t}">{g.items.length}</span>
                    </div>
                    {#if open}{@render sections(g)}{/if}
                  {:else}
                    {@render tabLink(g)}
                  {/if}
                </li>
              {/each}
            </ol>
          </div>
          {#if !wide}
            <div class="toc-group" role="group" aria-label={currentGroup.title}>{@render sections(currentGroup)}</div>
          {/if}
          <div class="toc-group toc-pages" role="group" aria-label="別のページ">
            <span class="toc-title" aria-hidden="true">別のページ</span>
            <ol>
              {#each pageLinks as p (p.href)}
                <li><a href={p.href}>{p.label}<span class="pg" aria-hidden="true"><Icon name="page" /></span></a></li>
              {/each}
            </ol>
          </div>
        </nav>
      </div>
    </div>

    <div class="content">
      {#if serverDown}
        <div class="down-band" role="alert">サーバが止まっています。atlas.bat を実行し直してください(閲覧はそのままできます)。</div>
      {:else if serverStale}
        <div class="down-band stale-band" role="alert">{STALE_MESSAGE}</div>
      {/if}
      {#if editable && jobStore}<JobBand jobs={jobStore} generatedAt={data.generatedAt} />{/if}
      <FilterBar {filter} {options} {judged} {emptyCount} {memoCount} {wikiCount} wikiCounted={wiki === 'counted'} lastDay={all.overall.lastAt ? date(all.overall.lastAt) : null} onchange={setFilter} {editable} tasks={taskOpts ? { options: taskOpts.tasks, none: taskOpts.none } : null} />

      <main class="wrap" id="main" tabindex="-1">
        <div class="empty" class:show={filtered.length === 0} role="status">
          {#if filtered.length === 0}
            <p>この条件に合うセッションはありません。</p>
            <button type="button" class="btn" onclick={reset}>絞り込みを解除</button>
          {/if}
        </div>

        <!-- 本文のタブ。切り替えは目次のタブ(広い幅はサイドバーの第 1 段、狭い幅は上の帯の先頭)の 1 か所だけで、本文の上にタブの帯は置かない。
             隠れたタブも描いておく(ページ内リンクの行き先を引ける。印刷では全部出す) -->
        <div class="tab-panel" data-tab-panel="overview" hidden={tab !== 'overview'}>
          <!-- 概況の順: 上長の 4 つの問い(効いているか(主役)→ どこで効くか → 何が効くか → 信じてよいか)→ 規模と推移(指標の 4 枚)→ プロジェクト上位と要点 → 根拠の節 -->
          <Effect {agg} sessions={filtered} allSessions={sessions} {judged} meta={data.judgments} {editable} {tasks} retention={!!data.retention} personFiltered={!!filter.person} />
          <PhaseValue sessions={filtered} verdicts={verdictAgg} {editable} sessionCost={shownCost} sameAsEffect={cost.mode === 'sessions'} />
          <SettingValue sessions={filtered} {wiki} wikiPageNames={data.wikiPageNames ?? []} verdicts={!!data.turnJudgments?.available} retention={!!data.retention} oncompare={openCompare} />
          <TrustPanel {agg} sessions={filtered} {scoped} {judged} meta={data.judgments} turns={turnAgg} verdicts={verdictAgg} {cost} {tasks} {taskState} />
          <Overview part="cover" {agg} warnings={data.warnings} filtered={!isEmptyFilter(filter)} includeEmpty={filter.empty === '1'} {emptyCount} {emptyInFilter} periodEnd={all.overall.lastAt} />
          <div class="pair">
            <TopProjects rows={agg.byProject} {judged} current={filter.project} onpick={(p) => setFilter({ project: p })} />
            <Highlights groups={points} />
          </div>
          {#if judged}<JudgmentPanel {agg} sessions={filtered} meta={data.judgments} />{/if}
          {#if data.retention}<Retention sessions={filtered} meta={data.retention} />{/if}
          <TurnPhases agg={turnAgg} verdicts={verdictAgg} verdictModel={data.turnJudgments?.model ?? null} verdictRanAt={data.turnJudgments?.ranAt ?? null} overLimit={turnsOverLimit(filtered)} {editable} />
          <Insights sessions={filtered} allSessions={data.sessions} installed={installed?.skills ?? null} disabled={installed?.disabled ?? []} meta={data.insights?.meta ?? {}} candidates={data.insights?.candidates ?? []} candidateTotal={data.insights?.candidateTotal ?? data.insights?.candidates.length ?? 0} computedOver={data.insights?.computedOver ?? sessions.length} hasPage={true} libraryHref={data.library ? 'instructions.html' : null} {wiki} wikiPagesRecorded={(data.version ?? 0) >= WIKI_PAGES_DATA_VERSION} wikiPageNames={data.wikiPageNames ?? []} />
          <Overview part="detail" {agg} warnings={data.warnings} filtered={!isEmptyFilter(filter)} includeEmpty={filter.empty === '1'} {emptyCount} {emptyInFilter} {wiki} />
          <Compare sessions={scoped} projects={options.project} lastAt={all.overall.lastAt} retention={!!data.retention} {wiki} request={compareRequest} />
        </div>
        <!-- タスクのタブ: 管理ツールのタスクごとの評価(値は集計したときのもので、絞り込みに従わない)。設定が無いときは設定の仕方の案内だけ -->
        <div class="tab-panel" data-tab-panel="tasks" hidden={tab !== 'tasks'}>
          {#if tasks}
            <TaskSummary {tasks} allSessions={sessions} {agg} {judged} />
            <TaskPanel {tasks} current={filter.task} noneCount={taskOpts?.none ?? 0} onpick={(t) => setFilter({ task: t })} allSessions={sessions} retention={!!data.retention} pages={taskPages} />
          {:else}
            <section class="section" id="tasks" aria-labelledby="tasks-h" data-testid="tasks-empty-state">
              <div class="section-head">
                <h2 id="tasks-h">タスク</h2>
              </div>
              <p class="note">管理ツールから書き出したタスクの XML を設定すると、タスクごとの評価が出ます(浮いた工数・費用・採用・AI の変更の残存と、着手から完了までの流れ)。</p>
              <p class="note">設定の仕方は README の「管理ツールのタスクと工数(任意)」と、<a href="glossary.html#task-tool" data-testid="tasks-setup-link">用語の説明の「管理ツールのタスク」</a>にあります。設定ファイル(<code>atlas.config.json</code>)の <code>tasks.file</code> に XML のパスを書き、集計し直してください。</p>
            </section>
          {/if}
        </div>
        <div class="tab-panel" data-tab-panel="breakdown" hidden={tab !== 'breakdown'}>
          <UsageRanking usage={agg.usage} {installed} failuresPage={data.failures === true} bind:tab={usageTab} />
          <ExecProfile exec={agg.exec} sessions={filtered.length} />
          <!-- 人別は、送り先(<人>/<プロジェクト>)をまとめて集計したレポートだけ -->
          {#if options.person.length > 0}<ProjectTable kind="person" rows={agg.byPerson} {judged} {wiki} verdicts={!!data?.turnJudgments?.available} current={filter.person} onpick={(p) => setFilter({ person: p })} />{/if}
          <ProjectTable rows={agg.byProject} {judged} {wiki} current={filter.project} onpick={(p) => setFilter({ project: p })} send={canEdit && !serverDown ? projectSend : undefined} />
          <MonthlyChart months={agg.byMonth} lastAt={all.overall.lastAt} />
          <ModelChart rows={agg.byModel} />
          <ModelValue sessions={filtered} />
        </div>
        <div class="tab-panel" data-tab-panel="list" hidden={tab !== 'list'}>
          <SessionTable
            sessions={filtered}
            allSessions={sessions}
            {emptyRelaxed}
            emptyIncluded={filter.empty === '1'}
            {judged}
            {selected}
            idsActive={filter.ids !== ''}
            onselect={(s) => (selected = s)}
            onapply={applySelection}
            onclear={clearSelection}
            tasks={tasks ? { links: tasks.links, names: taskNames } : null}
          />
        </div>
      </main>
      <footer class="wrap foot">
        <p>
          このレポートはローカルのログ(~/.copilot)を複製して集計したもので、{#if hasLlmJudgments}集計に LLM は使っていません。推定人手工数などの判定だけ、外部の LLM の結果を取り込んでいます。{:else}LLM は使っていません。{/if}入力トークン・AI 使用量(AIU)・premium request・変更行数は記録が残っているセッションだけの合計です。
          {#if data.warnings.unknownEventTypes > 0 || data.warnings.badLines > 0}
            読み取り時の注意: 未知のイベント種別 {int(data.warnings.unknownEventTypes)} 件、読めなかった行 {int(data.warnings.badLines)} 行。
          {/if}
          {#if data.warnings.notes?.length}
            集計の注意 {int(data.warnings.notes.length)} 件(概況の集計明細に理由)。
          {/if}
        </p>
      </footer>
    </div>
  </div>
{/if}

<style>
  /* 上の帯: 製品名と、生成日時・集計対象の 1 行。右に操作・札・配色 */
  .masthead {
    background: var(--surface);
    border-bottom: 1px solid var(--rule);
  }
  .mast-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px 24px;
    flex-wrap: wrap;
    padding-top: 12px;
    padding-bottom: 12px;
  }
  /* 製品名と、生成日時・集計対象の 1 行は、続けて流して折り返す(製品名の右から始める)。
     製品名の下に別の行を立てると、判定を取り込んだときの長い文で上の帯が 3 行になり、最初の 1 画面の主役と指標を押し下げるため。
     タブの中身より上の行は、行の高さを整数の px にする(中身の上端が小数の位置になると、タブを押して中身の先頭を上端の近くへ送ったときに 1px 未満ずれる)。
     行の高さは字の大きさに比べた値にして(文字を大きくしたときに行が重ならないように)、字の段ごとに整数の px になる値を選ぶ */
  .mast-title {
    font-size: 0.75rem;
    line-height: 1.6667;
  }
  .mast-title h1 {
    display: inline;
    margin-right: 12px;
    font-size: 1rem;
    line-height: 1.25;
    vertical-align: baseline;
  }
  .mast-sub {
    display: inline;
    margin: 0;
    color: var(--ink-2);
    font-size: 0.75rem;
    line-height: 1.6667;
  }
  .mast-sub .nw {
    white-space: nowrap;
  }
  /* 表題の側は残りの幅に収めて折り返し(長い 1 行で、右の操作と配色を次の行へ押し出さない) */
  .mast-title {
    flex: 1 1 24em;
    min-width: 0;
  }
  .mast-tools {
    flex: 0 1 auto;
  }
  .mast-sub .sep {
    margin: 0 0.4em;
    color: var(--ink-3);
  }
  .mast-tools {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  /* 件数と解除(目次の帯の中。帯そのものの見た目は base.css の .rail / .toc) */
  .status {
    flex: 0 0 auto;
    order: 1;
    display: flex;
    align-items: center;
    gap: 10px;
    margin-left: auto;
  }
  .status p {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
    white-space: nowrap;
  }
  .status strong {
    font-size: 1rem;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
  }
  .status .active {
    display: none;
  }
  .status .active.on {
    display: block;
  }
  /* 絞り込みの条件の数。数字の字があるので色だけに頼らない */
  .status .badge {
    display: inline-block;
    min-width: 1.6em;
    padding: 0 5px;
    border-radius: var(--r-tag);
    background: var(--accent-wash);
    color: var(--accent);
    font-weight: 600;
    font-size: 0.75rem;
    line-height: 1.5;
    text-align: center;
  }
  .status .btn {
    min-height: 28px;
    padding: 2px 10px;
  }
  .status .u {
    display: none;
  }
  @media (max-width: 720px) {
    .status .w {
      display: none;
    }
    .status .u {
      display: inline;
    }
  }
  @media (min-width: 768px) {
    /* マストヘッドの幅をサイドバー + 本文(.shell)に揃える */
    .mast-row {
      max-width: calc(1360px + 13em + 32px);
    }
    .mast-row.wide {
      max-width: none;
    }
    /* サイドバーでは、目次の上の小さな面(目次が長くても、件数と「解除」が最初の 1 画面に入る) */
    .status {
      display: block;
      margin: 0 0 20px;
      padding: 12px 14px;
      background: var(--surface);
      border: 1px solid var(--rule);
      border-radius: var(--r-card);
    }
    .status p {
      white-space: normal;
      font-size: 0.75rem;
    }
    .status strong {
      display: block;
      font-size: 1.375rem;
      font-weight: 600;
      line-height: 1.25;
      margin: 2px 0;
    }
    .status .active.on {
      margin-top: 8px;
    }
    .status .btn {
      margin-top: 10px;
      width: 100%;
      min-height: 32px;
    }
  }
  .skip {
    position: absolute;
    left: 8px;
    top: -100px;
    z-index: 20;
    padding: 6px 12px;
    border-radius: var(--r-ctl);
    background: var(--accent);
    color: var(--on-accent);
  }
  .skip:focus {
    top: 8px;
  }
  main:focus {
    outline: none;
  }
  .empty {
    display: none;
  }
  .empty.show {
    margin-top: 20px;
    padding: var(--pad-card);
    background: var(--warn-wash);
    border: 1px solid var(--warn);
    border-radius: var(--r-card);
    display: flex;
    gap: 16px;
    align-items: center;
    flex-wrap: wrap;
  }
  .empty p {
    margin: 0;
  }
  .error-page {
    padding-top: 40px;
  }
  .error-box {
    margin-top: 16px;
    padding: var(--pad-card);
    border: 1px solid var(--warn);
    border-radius: var(--r-card);
    background: var(--warn-wash);
    max-width: 75ch;
  }
  .foot {
    margin: 48px auto 32px;
    color: var(--ink-3);
    font-size: 0.75rem;
  }
  .foot p {
    max-width: 90ch;
    margin: 0;
  }
  /* プロジェクト上位と要点: 広い幅では横に並べる(5 : 7)。狭い幅は縦 */
  @media (min-width: 1200px) {
    .pair {
      display: grid;
      grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
      gap: 0 var(--gap-grid);
      align-items: start;
    }
  }
  /* 印刷ではどのタブの節も出す */
  @media print {
    .tab-panel[hidden] {
      display: block;
    }
  }

  /* 目次(帯そのものと節のリンクの見た目は base.css の .rail / .toc)。第 1 段はタブ 4 つ(.toc-tab。広い幅では開閉の印 .toc-disc と節の数 .cnt を添えた木の行 .toc-row)、
     開いたタブの節(.toc-secs。ほかのタブのものは .other)、別のページ(.toc-pages。base.css)。
     タブの今のものは塗り(淡いアクセントの地とアクセントの字)、今いる節は塗らずにアクセントの字と線(狭い幅は下の 2px、広い幅は左の 2px)で、見分けがつくようにする */
  @media (max-width: 767.98px) {
    /* 狭い幅の行: タブ 4 つは行の先頭に留め(横に流れる範囲の外。切り替えの .seg と同じ形)、流れるのは節と別のページのリンクだけ。今いるタブが流れて隠れないように */
    .toc .toc-tabs {
      position: sticky;
      left: 0;
      z-index: 1;
      padding-right: 10px;
      background: var(--surface);
    }
    .toc .toc-tabs > ol {
      gap: 0;
      border: 1px solid var(--rule-strong);
      border-radius: var(--r-ctl);
      overflow: clip;
    }
    .toc a.toc-tab {
      min-width: 0;
      min-height: 28px;
      padding: 0 10px;
      font-weight: 600;
      color: var(--ink-2);
      border: 0;
      background: var(--surface);
    }
    .toc .toc-tabs li + li a.toc-tab {
      border-left: 1px solid var(--rule);
    }
    .toc a.toc-tab:hover {
      color: var(--ink);
      background: var(--surface-2);
      text-decoration: none;
    }
    .toc a.toc-tab[aria-current='page'] {
      color: var(--accent);
      background: var(--accent-wash);
    }
  }
  .toc a.toc-tab:focus-visible {
    outline-offset: -2px;
  }
  @media (min-width: 768px) {
    /* タブ: 1 行ずつのリンク(節より一回り大きい字)。今のタブは淡いアクセントの地にアクセントの太字 */
    .toc a.toc-tab {
      min-height: 32px;
      font-size: 0.875rem;
      font-weight: 600;
      color: var(--ink-2);
    }
    .toc a.toc-tab:hover {
      color: var(--ink);
    }
    .toc a.toc-tab[aria-current='page'] {
      color: var(--accent);
      background: var(--accent-wash);
    }
    /* 木の行: 左に開閉の印(タブへのリンクとは別のボタン)、続いてタブへのリンク(行の残りの幅)、右端に節の数(リンクに重ねて置き、押すとリンクが受ける) */
    .toc .toc-row {
      position: relative;
      display: flex;
      align-items: center;
    }
    .toc .toc-disc {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 32px;
      padding: 0;
      font-size: 0.75rem;
      color: var(--ink-3);
      background: none;
      border: 0;
      border-radius: var(--r-ctl);
      cursor: pointer;
    }
    .toc .toc-disc:hover {
      color: var(--ink);
      background: var(--surface-2);
    }
    .toc .toc-disc:focus-visible {
      outline-offset: -2px;
    }
    /* 閉じているときは右向き、開くと下向き(向きでも状態が分かる。本文の開閉の印と同じ) */
    .toc .toc-disc > :global(.chev) {
      transform: rotate(-90deg);
      transition: transform var(--dur-fast) var(--ease-out);
    }
    .toc .toc-disc[aria-expanded='true'] > :global(.chev) {
      transform: none;
    }
    .toc .toc-row a.toc-tab {
      flex: 1 1 auto;
      padding-right: 36px;
    }
    .toc .toc-row .cnt {
      position: absolute;
      right: 10px;
      margin: 0;
      pointer-events: none;
    }
    /* タブの節: タブの下に字下げし、左の細い罫(1px)を開閉の印の真下に縦に通す(節の字はタブの名前の字の位置にそろえる)。
       今いる節は塗らず、アクセントの字と、罫に重ねた 2px の線 */
    .toc .toc-secs {
      gap: 0;
      margin: 2px 0 8px 11px;
      border-left: 1px solid var(--rule);
    }
    .toc .toc-secs a {
      margin-left: -1px;
      padding-left: 21px;
      border-left: 2px solid transparent;
      border-radius: 0 var(--r-ctl) var(--r-ctl) 0;
    }
    /* ほかのタブの節(開いて覗いているもの): 字を一段淡くする(押すとそのタブに切り替わる。今のタブの節と見分ける) */
    .toc .toc-secs.other a {
      color: var(--ink-3);
    }
    .toc .toc-secs.other a:hover {
      color: var(--ink);
    }
    .toc .toc-secs a[aria-current] {
      color: var(--accent);
      background: none;
      border-left-color: var(--accent);
    }
    .toc .toc-secs a[aria-current]:hover {
      background: var(--surface-2);
    }
  }
</style>
