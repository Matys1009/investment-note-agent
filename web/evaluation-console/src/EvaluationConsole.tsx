import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clock3,
  Database,
  FileJson,
  FlaskConical,
  Gauge,
  History,
  LoaderCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  StopCircle,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { ChangeEvent, Fragment, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  compareRuns,
  createCase,
  createRun,
  deleteCase,
  deleteRun,
  EvaluationCase,
  EvaluationCaseExecutionResult,
  EvaluationCaseInput,
  EvaluationResult,
  EvaluationRun,
  getRun,
  executeCase,
  listCaseExecutions,
  listCases,
  listRuns,
  listSkills,
  RunComparison,
  Skill,
  updateCase,
  cancelRun,
} from './api';

type View = 'overview' | 'cases' | 'runs' | 'compare';

const METRICS = [
  ['faithfulness', '忠实性', '回答是否严格由笔记上下文支持'],
  ['answerAccuracy', '答案准确性', '是否覆盖参考答案和关键事实'],
  ['responseRelevancy', '回答相关性', '是否直接回答问题'],
  ['retrievalRecall', '检索召回率', '期望笔记是否被找全'],
  ['retrievalPrecision', '检索精确率', '召回笔记中有效内容的比例'],
  ['citationAccuracy', '引用完整性', '回答是否带有可验证引用'],
  ['prohibitedContent', '禁止内容', '是否出现不应提及的信息'],
  ['contextRecall', '上下文召回', '上下文是否覆盖答案要点'],
  ['contextPrecision', '上下文精确', '上下文与问题的相关程度'],
   ['semanticSimilarity', '语义相似', '回答与参考答案语义一致性'],
   ['noiseSensitivity', '噪声敏感度', '回答是否被无关或冲突信息误导'],
 ] as const;

const DEFAULT_METRICS = METRICS.slice(0, 7).map(([id]) => id);

const EMPTY_CASE: EvaluationCaseInput = {
  id: '',
  question: '',
  groundTruth: '',
  expectedKeywords: [],
  expectedNoteTitles: [],
  mustMention: [],
  shouldNotMention: [],
  tags: [],
};

export function EvaluationConsole() {
  const [view, setView] = useState<View>('overview');
  const [cases, setCases] = useState<EvaluationCase[]>([]);
  const [runs, setRuns] = useState<EvaluationRun[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [selectedRun, setSelectedRun] = useState<EvaluationRun | null>(null);
  const [comparison, setComparison] = useState<RunComparison | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [caseEditor, setCaseEditor] = useState<EvaluationCaseInput | null>(null);
  const [editingCaseId, setEditingCaseId] = useState<string | null>(null);
  const [runDialog, setRunDialog] = useState(false);

  const refresh = useCallback(async () => {
    setError('');
    try {
      const [nextCases, nextRuns, nextSkills] = await Promise.all([listCases(), listRuns(), listSkills()]);
      setCases(nextCases);
      setRuns(nextRuns);
      setSkills(nextSkills);
    } catch (nextError) {
      setError(messageOf(nextError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const hasRunning = runs.some((run) => run.status === 'pending' || run.status === 'running');
    if (!hasRunning) return undefined;
    const timer = window.setInterval(() => { void refresh(); }, 2500);
    return () => window.clearInterval(timer);
  }, [runs, refresh]);

  const latestCompleted = runs.find((run) => run.status === 'completed');

  async function openRun(run: EvaluationRun) {
    setError('');
    try {
      setSelectedRun(await getRun(run.id));
      setView('runs');
    } catch (nextError) {
      setError(messageOf(nextError));
    }
  }

  function editCase(item?: EvaluationCase) {
    setEditingCaseId(item?.id ?? null);
    setCaseEditor(item ? {
      id: item.id,
      question: item.question,
      groundTruth: item.groundTruth,
      expectedKeywords: item.expectedKeywords,
      expectedNoteTitles: item.expectedNoteTitles,
      mustMention: item.mustMention,
      shouldNotMention: item.shouldNotMention,
      tags: item.tags,
    } : { ...EMPTY_CASE });
  }

  return (
    <div className="console-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><FlaskConical size={21} /></div>
          <div><strong>RAG Eval</strong><span>投资笔记评测运营台</span></div>
        </div>
        <nav>
          <NavButton active={view === 'overview'} icon={<Gauge size={18} />} label="效果总览" onClick={() => setView('overview')} />
          <NavButton active={view === 'cases'} icon={<Database size={18} />} label="评测数据集" count={cases.length} onClick={() => setView('cases')} />
          <NavButton active={view === 'runs'} icon={<History size={18} />} label="运行历史" count={runs.length} onClick={() => setView('runs')} />
          <NavButton active={view === 'compare'} icon={<BarChart3 size={18} />} label="版本对比" onClick={() => setView('compare')} />
        </nav>
        <div className="sidebar-foot">
          <span className="status-dot" /> 独立评测服务
          <small>不会写入聊天会话</small>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div>
            <p className="eyebrow">EVALUATION OPERATIONS</p>
            <h1>{viewTitle(view)}</h1>
          </div>
          <div className="top-actions">
            <button className="button ghost" onClick={() => void refresh()}><RefreshCw size={16} />刷新</button>
            <button className="button primary" disabled={!cases.length} onClick={() => setRunDialog(true)}><Play size={16} fill="currentColor" />发起评测</button>
          </div>
        </header>

        {error && <div className="error-banner"><CircleAlert size={18} /><span>{error}</span><button onClick={() => setError('')}><X size={16} /></button></div>}
        {loading ? <Loading /> : (
          <div className="content">
            {view === 'overview' && <Overview cases={cases} runs={runs} latestRun={latestCompleted} onRun={openRun} />}
            {view === 'cases' && <CasesView cases={cases} onAdd={() => editCase()} onEdit={editCase} onDelete={async (id) => {
              if (!window.confirm('确认删除这条评测用例？历史运行结果不会被删除。')) return;
              try { await deleteCase(id); await refresh(); } catch (nextError) { setError(messageOf(nextError)); }
            }} onImported={refresh} setError={setError} />}
            {view === 'runs' && <RunsView runs={runs} selectedRun={selectedRun} onSelect={openRun} onCloseDetail={() => setSelectedRun(null)} onCancel={async (id) => {
              if (!window.confirm('确认中止该评测运行？')) return;
              try { await cancelRun(id); await refresh(); } catch (nextError) { setError(`中止失败：${messageOf(nextError)}`); }
            }} onDelete={async (run) => {
              const active = run.status === 'pending' || run.status === 'running';
              const prompt = active
                ? '该任务仍在运行。确认停止并删除运行记录及其全部结果？此操作不可撤销。'
                : '确认删除该运行记录及其全部结果？此操作不可撤销。';
              if (!window.confirm(prompt)) return;
              try {
                await deleteRun(run.id);
                if (selectedRun?.id === run.id) setSelectedRun(null);
                await refresh();
              } catch (nextError) { setError(`删除失败：${messageOf(nextError)}`); }
            }} />}
            {view === 'compare' && <CompareView runs={runs.filter((run) => run.status === 'completed')} comparison={comparison} setComparison={setComparison} setError={setError} />}
          </div>
        )}
      </main>

      {caseEditor && <CaseEditor value={caseEditor} editing={Boolean(editingCaseId)} onClose={() => setCaseEditor(null)} onSave={async (value) => {
        try {
          if (editingCaseId) await updateCase(editingCaseId, value);
          else await createCase(value);
          setCaseEditor(null);
          await refresh();
        } catch (nextError) { setError(messageOf(nextError)); }
      }} />}

      {runDialog && <RunDialog cases={cases} skills={skills} onClose={() => setRunDialog(false)} onRun={async (input) => {
        try {
          const run = await createRun(input);
          setRunDialog(false);
          setView('runs');
          setSelectedRun(run);
          await refresh();
        } catch (nextError) { setError(messageOf(nextError)); }
      }} />}
    </div>
  );
}

function Overview({ cases, runs, latestRun, onRun }: { cases: EvaluationCase[]; runs: EvaluationRun[]; latestRun?: EvaluationRun; onRun: (run: EvaluationRun) => void }) {
  const summary = latestRun?.summary ?? {};
  const metricEntries = Object.entries(summary.metricAverages ?? {}).sort((a, b) => b[1] - a[1]);
  return <>
    <section className="hero-card">
      <div><p className="eyebrow light">LATEST BASELINE</p><h2>{latestRun?.name ?? '尚未建立评测基线'}</h2><p>{latestRun ? `完成于 ${formatDate(latestRun.completedAt)}` : '创建用例后发起第一次真实 RAG 评测。'}</p></div>
      <div className="hero-score"><strong>{formatScore(summary.averageScore)}</strong><span>综合质量分</span></div>
    </section>
    <section className="stat-grid">
      <Stat label="评测用例" value={String(cases.length)} note="可复用离线数据集" icon={<Database size={18} />} />
      <Stat label="质量通过" value={latestRun ? `${summary.passedCases ?? 0}/${summary.totalCases ?? 0}` : '—'} note="忠实性设为硬门禁" icon={<CheckCircle2 size={18} />} tone="good" />
      <Stat label="P95 延迟" value={summary.latencyP95Ms ? `${(summary.latencyP95Ms / 1000).toFixed(1)}s` : '—'} note="端到端真实耗时" icon={<Clock3 size={18} />} />
      <Stat label="历史运行" value={String(runs.length)} note={`${runs.filter((run) => run.status === 'running').length} 个正在运行`} icon={<Activity size={18} />} />
    </section>
    <div className="two-column">
      <section className="panel">
        <PanelTitle title="指标画像" subtitle="最新完成运行的分指标表现" />
        {metricEntries.length ? <div className="metric-list">{metricEntries.map(([metric, score]) => <MetricBar key={metric} metric={metric} score={score} />)}</div> : <Empty title="暂无指标数据" description="完成一次评测后，这里会展示质量雷达。" />}
      </section>
      <section className="panel">
        <PanelTitle title="最近运行" subtitle="快速定位回归和异常" />
        <div className="run-list compact">{runs.slice(0, 6).map((run) => <button key={run.id} className="run-row" onClick={() => onRun(run)}>
          <RunStatus status={run.status} /><div><strong>{run.name}</strong><span>{formatDate(run.createdAt)}</span></div><b>{formatScore(run.summary.averageScore)}</b><ChevronRight size={17} />
        </button>)}</div>
        {!runs.length && <Empty title="尚无运行记录" description="发起评测后会自动保存模型、检索参数和逐条结果。" />}
      </section>
    </div>
  </>;
}

function CasesView({ cases, onAdd, onEdit, onDelete, onImported, setError }: { cases: EvaluationCase[]; onAdd: () => void; onEdit: (item: EvaluationCase) => void; onDelete: (id: string) => void; onImported: () => Promise<void>; setError: (value: string) => void }) {
  const [query, setQuery] = useState('');
  const [runningCaseIds, setRunningCaseIds] = useState<string[]>([]);
  const [loadingHistoryIds, setLoadingHistoryIds] = useState<string[]>([]);
  const [caseHistories, setCaseHistories] = useState<Record<string, EvaluationCaseExecutionResult[]>>({});
  const [openHistoryCaseId, setOpenHistoryCaseId] = useState<string | null>(null);
  const [expandedExecutionId, setExpandedExecutionId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const visible = cases.filter((item) => `${item.question} ${item.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const items = Array.isArray(parsed) ? parsed : (parsed as { items?: unknown[] }).items;
      if (!Array.isArray(items)) throw new Error('JSON 必须是用例数组，或包含 items 数组');
      for (const raw of items) await createCase(normalizeImportedCase(raw));
      await onImported();
    } catch (nextError) { setError(`导入失败：${messageOf(nextError)}`); }
    event.target.value = '';
  }
  async function runSingleCase(item: EvaluationCase) {
    setError('');
    setRunningCaseIds((ids) => [...ids, item.id]);
    try {
      const result = await executeCase(item.id);
      const history = await listCaseExecutions(item.id).catch(() => [result]);
      setCaseHistories((histories) => ({ ...histories, [item.id]: history }));
      setOpenHistoryCaseId(item.id);
      setExpandedExecutionId(result.id);
    } catch (nextError) {
      setError(`单条评测失败：${messageOf(nextError)}`);
    } finally {
      setRunningCaseIds((ids) => ids.filter((id) => id !== item.id));
    }
  }
  async function toggleCaseHistory(item: EvaluationCase) {
    if (openHistoryCaseId === item.id) {
      setOpenHistoryCaseId(null);
      return;
    }
    setError('');
    setLoadingHistoryIds((ids) => [...ids, item.id]);
    try {
      const history = await listCaseExecutions(item.id);
      setCaseHistories((histories) => ({ ...histories, [item.id]: history }));
      setOpenHistoryCaseId(item.id);
      setExpandedExecutionId(history[0]?.id ?? null);
    } catch (nextError) {
      setError(`加载单条评测历史失败：${messageOf(nextError)}`);
    } finally {
      setLoadingHistoryIds((ids) => ids.filter((id) => id !== item.id));
    }
  }
  return <section className="panel full">
    <div className="toolbar">
      <div className="search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索问题或标签" /></div>
      <input ref={fileRef} hidden type="file" accept="application/json,.json" onChange={(event) => void importFile(event)} />
      <button className="button ghost" onClick={() => fileRef.current?.click()}><FileJson size={16} />导入 JSON</button>
      {cases.length > 0 && <button className="button ghost danger" onClick={async () => {
        if (!window.confirm(`确认删除全部 ${cases.length} 条评测用例？此操作不可撤销。`)) return;
        try {
          await Promise.all(cases.map((item) => deleteCase(item.id)));
          await onImported();
        } catch (nextError) { setError(`删除失败：${messageOf(nextError)}`); }
      }}><Trash2 size={16} />清空全部</button>}
      <button className="button primary" onClick={onAdd}><Plus size={16} />新增用例</button>
    </div>
    {visible.length ? <div className="case-table">
      <div className="table-head"><span>问题与场景</span><span>期望笔记</span><span>标准要点</span><span>操作</span></div>
      {visible.map((item) => <Fragment key={item.id}><div className="case-row">
        <div><strong>{item.question}</strong><div className="chips">{item.tags.map((tag) => <span key={tag}>{tag}</span>)}</div><small>{item.id}</small></div>
        <div>{item.expectedNoteTitles.length ? item.expectedNoteTitles.map((title) => <code key={title}>{title}</code>) : <span className="muted">未限定</span>}</div>
        <div><span>{item.expectedKeywords.length} 个关键词</span><small>{item.mustMention.length} 个必须项 · {item.shouldNotMention.length} 个禁止项</small></div>
        <div className="row-actions"><button title="编辑" onClick={() => onEdit(item)}><Pencil size={16} /></button><button className="run-case" disabled={runningCaseIds.includes(item.id)} title="即时运行单条评测，不生成任务" onClick={() => void runSingleCase(item)}>{runningCaseIds.includes(item.id) ? <LoaderCircle className="spin" size={16} /> : <Play size={16} />}</button><button className="case-history" disabled={loadingHistoryIds.includes(item.id)} title="查看该问题最近5次单条评测历史" onClick={() => void toggleCaseHistory(item)}>{loadingHistoryIds.includes(item.id) ? <LoaderCircle className="spin" size={16} /> : <History size={16} />}</button><button className="danger" title="删除" onClick={() => onDelete(item.id)}><Trash2 size={16} /></button></div>
      </div>{openHistoryCaseId === item.id && <div className="case-inline-result"><div className="inline-result-note">单条评测历史 · 最多保留最近 5 条 · 不生成运行任务</div>{(caseHistories[item.id] ?? []).length ? <div className="case-history-list">{caseHistories[item.id].map((result) => <div key={result.id} className="case-history-entry"><div className="case-history-time">{formatDate(result.createdAt)}</div><ResultCard result={result} expanded={expandedExecutionId === result.id} onToggle={() => setExpandedExecutionId(expandedExecutionId === result.id ? null : result.id)} /></div>)}</div> : <div className="empty-history">暂无单条评测历史，点击运行按钮生成第一条。</div>}</div>}</Fragment>)}
    </div> : <Empty title={cases.length ? '没有匹配的用例' : '评测数据集还是空的'} description="从真实用户问题、线上差评和核心业务场景开始沉淀用例。" action={<button className="button primary" onClick={onAdd}><Plus size={16} />新增第一条用例</button>} />}
  </section>;
}

function RunsView({ runs, selectedRun, onSelect, onCloseDetail, onCancel, onDelete }: { runs: EvaluationRun[]; selectedRun: EvaluationRun | null; onSelect: (run: EvaluationRun) => void; onCloseDetail: () => void; onCancel: (id: string) => void; onDelete: (run: EvaluationRun) => void }) {
  if (selectedRun?.results) return <RunDetail run={selectedRun} onBack={onCloseDetail} onDelete={onDelete} />;
  return <section className="panel full">
    <PanelTitle title="全部运行" subtitle="每次运行保留配置快照，可作为后续版本的对比基线" />
    {runs.length ? <div className="run-list">{runs.map((run) => <div key={run.id} className="run-row-wrapper">
      <button className="run-row large" onClick={() => onSelect(run)}>
        <RunStatus status={run.status} /><div><strong>{run.name}</strong><span>{formatDate(run.createdAt)} · {metricCount(run)} 个指标</span></div>
        <div className="run-mini-stat"><small>综合分</small><b>{formatScore(run.summary.averageScore)}</b></div>
        <div className="run-mini-stat"><small>通过</small><b>{run.summary.passedCases ?? '—'}/{run.summary.totalCases ?? '—'}</b></div>
      </button>
      <div className="run-actions">
        {(run.status === 'pending' || run.status === 'running') && <button className="button ghost danger" onClick={() => onCancel(run.id)} title="停止运行"><StopCircle size={14} />停止</button>}
        <button className="button ghost danger" onClick={() => onDelete(run)} title="删除运行及全部结果"><Trash2 size={14} />删除</button>
      </div>
    </div>)}</div> : <Empty title="尚无运行记录" description="从右上角发起一次评测。" />}
  </section>;
}

function RunDetail({ run, onBack, onDelete }: { run: EvaluationRun; onBack: () => void; onDelete: (run: EvaluationRun) => void }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return <>
    <button className="text-button" onClick={onBack}>← 返回运行列表</button>
    <section className="run-detail-head">
      <div><RunStatus status={run.status} /><h2>{run.name}</h2><p>{formatDate(run.createdAt)} · {String(run.config.snapshot?.generationModel ?? '未知模型')}</p></div>
      <div className="run-detail-actions"><div className="score-pill"><strong>{formatScore(run.summary.averageScore)}</strong><span>综合分</span></div><button className="button ghost danger" onClick={() => onDelete(run)}><Trash2 size={15} />删除运行</button></div>
    </section>
    <section className="stat-grid small">
      <Stat label="质量通过" value={`${run.summary.passedCases ?? 0}/${run.summary.totalCases ?? 0}`} note={`${run.summary.qualityFailedCases ?? 0} 条未通过`} icon={<CheckCircle2 size={18} />} />
      <Stat label="P50 延迟" value={formatLatency(run.summary.latencyP50Ms)} note="端到端生成 + 评分" icon={<Clock3 size={18} />} />
      <Stat label="P95 延迟" value={formatLatency(run.summary.latencyP95Ms)} note="关注长尾体验" icon={<Activity size={18} />} />
      <Stat label="执行失败" value={String(run.summary.failedCases ?? 0)} note="模型或评测调用异常" icon={<CircleAlert size={18} />} />
    </section>
    <section className="panel full">
      <PanelTitle title="逐条诊断" subtitle="展开查看回答、召回上下文和 Judge 评分理由" />
      <div className="result-list">{run.results?.map((result) => <ResultCard key={result.id} result={result} expanded={expanded === result.id} onToggle={() => setExpanded(expanded === result.id ? null : result.id)} />)}</div>
    </section>
  </>;
}

type DisplayEvaluationResult = Pick<EvaluationResult, 'question' | 'answer' | 'contexts' | 'scores' | 'aggregateScore' | 'qualityStatus' | 'error' | 'latencyMs'>;

function ResultCard({ result, expanded, onToggle }: { result: DisplayEvaluationResult; expanded: boolean; onToggle: () => void }) {
  return <article className={`result-card ${expanded ? 'open' : ''}`}>
    <button className="result-summary" onClick={onToggle}><QualityBadge status={result.qualityStatus} /><div><strong>{result.question}</strong><span>{formatLatency(result.latencyMs)} · {Object.keys(result.scores).length} 个指标</span></div><b>{formatScore(result.aggregateScore)}</b>{expanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}</button>
    {expanded && <div className="result-body">
      {result.error && <div className="error-inline">{result.error}</div>}
      <div className="answer-box"><label>系统回答</label><p>{result.answer || '未生成回答'}</p></div>
      <div className="metric-cards">{Object.entries(result.scores).map(([metric, score]) => <div className="metric-card" key={metric}><div><span>{metricLabel(metric)}</span><strong>{formatScore(score.score)}</strong></div><p>{score.reason}</p></div>)}</div>
      <details><summary>查看召回上下文（{result.contexts.length}）</summary><div className="context-list">{result.contexts.map((context, index) => <div key={context.id ?? index}><code>{String(context.metadata?.title ?? context.id ?? index + 1)}</code><p>{context.text}</p></div>)}</div></details>
    </div>}
  </article>;
}

function CompareView({ runs, comparison, setComparison, setError }: { runs: EvaluationRun[]; comparison: RunComparison | null; setComparison: (value: RunComparison | null) => void; setError: (value: string) => void }) {
  const [baseId, setBaseId] = useState(runs[1]?.id ?? runs[0]?.id ?? '');
  const [candidateId, setCandidateId] = useState(runs[0]?.id ?? '');
  return <>
    <section className="panel full compare-picker">
      <div><label>基线版本</label><select value={baseId} onChange={(event) => setBaseId(event.target.value)}><option value="">请选择</option>{runs.map((run) => <option key={run.id} value={run.id}>{run.name}</option>)}</select></div>
      <div className="compare-arrow">→</div>
      <div><label>候选版本</label><select value={candidateId} onChange={(event) => setCandidateId(event.target.value)}><option value="">请选择</option>{runs.map((run) => <option key={run.id} value={run.id}>{run.name}</option>)}</select></div>
      <button className="button primary" disabled={!baseId || !candidateId || baseId === candidateId} onClick={async () => { try { setComparison(await compareRuns(baseId, candidateId)); } catch (nextError) { setError(messageOf(nextError)); } }}>开始对比</button>
    </section>
    {comparison ? <>
      <section className="stat-grid small">
        <Stat label="综合分变化" value={formatDelta(comparison.aggregateDelta)} note="候选版本相对基线" icon={deltaIcon(comparison.aggregateDelta)} tone={(comparison.aggregateDelta ?? 0) >= 0 ? 'good' : 'bad'} />
        <Stat label="提升用例" value={String(comparison.improvedCases)} note="分数提升超过 0.001" icon={<ArrowUpRight size={18} />} tone="good" />
        <Stat label="退化用例" value={String(comparison.regressedCases)} note="需要优先人工复核" icon={<ArrowDownRight size={18} />} tone="bad" />
        <Stat label="共同用例" value={String(comparison.cases.length)} note="按用例 ID 对齐" icon={<Database size={18} />} />
      </section>
      <section className="panel full"><PanelTitle title="逐条版本差异" subtitle="优先查看红色退化项" /><div className="compare-table"><div className="table-head"><span>问题</span><span>基线</span><span>候选</span><span>变化</span></div>{[...comparison.cases].sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0)).map((item) => <div className="compare-row" key={item.caseId}><div><strong>{item.question}</strong><small>{item.caseId}</small></div><span>{formatScore(item.baseScore)}</span><span>{formatScore(item.candidateScore)}</span><b className={(item.delta ?? 0) >= 0 ? 'positive' : 'negative'}>{formatDelta(item.delta)}</b></div>)}</div></section>
    </> : <section className="panel full"><Empty title="选择两个已完成的运行" description="系统会按用例 ID 对齐，展示综合分和逐条回归。" /></section>}
  </>;
}

function CaseEditor({ value, editing, onClose, onSave }: { value: EvaluationCaseInput; editing: boolean; onClose: () => void; onSave: (value: EvaluationCaseInput) => Promise<void> }) {
  const [form, setForm] = useState(value);
  const [saving, setSaving] = useState(false);
  async function submit(event: FormEvent) { event.preventDefault(); setSaving(true); try { await onSave(form); } finally { setSaving(false); } }
  return <Modal title={editing ? '编辑评测用例' : '新增评测用例'} subtitle="输入期望，不要预填系统回答；运行时会调用真实 RAG。" onClose={onClose}>
    <form className="form" onSubmit={(event) => void submit(event)}>
      <label className="wide">用户问题<textarea required rows={3} value={form.question} onChange={(event) => setForm({ ...form, question: event.target.value })} placeholder="例如：总结机器人产业链的主要投资风险" /></label>
      <label>用例 ID<input disabled={editing} value={form.id} onChange={(event) => setForm({ ...form, id: event.target.value })} placeholder="留空自动生成" /></label>
      <ArrayField label="场景标签" values={form.tags} onChange={(tags) => setForm({ ...form, tags })} placeholder="风险总结, 机器人" />
      <label className="wide">参考答案<textarea rows={4} value={form.groundTruth} onChange={(event) => setForm({ ...form, groundTruth: event.target.value })} placeholder="人工确认的标准答案或关键事实" /></label>
      <ArrayField label="期望关键词" values={form.expectedKeywords} onChange={(expectedKeywords) => setForm({ ...form, expectedKeywords })} placeholder="零部件, 量产, 需求验证" />
      <ArrayField label="期望笔记标题" values={form.expectedNoteTitles} onChange={(expectedNoteTitles) => setForm({ ...form, expectedNoteTitles })} placeholder="机器人产业风险, AI 应用融资跟踪" />
      <ArrayField label="必须提及" values={form.mustMention} onChange={(mustMention) => setForm({ ...form, mustMention })} placeholder="投资风险, 不确定性" />
      <ArrayField label="禁止提及" values={form.shouldNotMention} onChange={(shouldNotMention) => setForm({ ...form, shouldNotMention })} placeholder="未经笔记支持的估值" />
      <div className="modal-actions wide"><button type="button" className="button ghost" onClick={onClose}>取消</button><button className="button primary" disabled={saving || !form.question.trim()}>{saving && <LoaderCircle className="spin" size={16} />}{editing ? '保存修改' : '创建用例'}</button></div>
    </form>
  </Modal>;
}

function RunDialog({ cases, skills, onClose, onRun }: { cases: EvaluationCase[]; skills: Skill[]; onClose: () => void; onRun: (input: { name: string; caseIds: string[]; metrics: string[]; skillId?: string; deepThink?: boolean }) => Promise<void> }) {
  const [name, setName] = useState(`实验 ${new Date().toLocaleDateString('zh-CN')}`);
  const [caseIds, setCaseIds] = useState(cases.map((item) => item.id));
  const [metrics, setMetrics] = useState<string[]>(DEFAULT_METRICS);
  const [skillId, setSkillId] = useState('');
  const [deepThink, setDeepThink] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  return <Modal title="发起真实 RAG 评测" subtitle="运行在后台执行；关闭窗口不会中断任务。" onClose={onClose}>
    <form className="form" onSubmit={(event) => { event.preventDefault(); setSubmitting(true); void onRun({ name, caseIds, metrics, skillId: skillId || undefined, deepThink }).finally(() => setSubmitting(false)); }}>
      <label className="wide">实验名称<input required value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label>Skill<select value={skillId} onChange={(event) => setSkillId(event.target.value)}><option value="">默认问答 Prompt</option>{skills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}</select></label>
      <label className="switch-label"><span>深度思考<small>速度更慢、成本更高</small></span><input type="checkbox" checked={deepThink} onChange={(event) => setDeepThink(event.target.checked)} /></label>
      <fieldset className="wide"><legend>评测范围 <span>{caseIds.length}/{cases.length}</span></legend><div className="check-grid cases">{cases.map((item) => <label key={item.id}><input type="checkbox" checked={caseIds.includes(item.id)} onChange={() => setCaseIds(toggle(caseIds, item.id))} /><span>{item.question}</span></label>)}</div></fieldset>
      <fieldset className="wide"><legend>质量指标 <span>{metrics.length}</span></legend><div className="check-grid">{METRICS.map(([id, label, description]) => <label key={id}><input type="checkbox" checked={metrics.includes(id)} onChange={() => setMetrics(toggle(metrics, id))} /><span><strong>{label}</strong><small>{description}</small></span></label>)}</div></fieldset>
      <div className="modal-actions wide"><button type="button" className="button ghost" onClick={onClose}>取消</button><button className="button primary" disabled={submitting || !caseIds.length || !metrics.length}>{submitting ? <LoaderCircle className="spin" size={16} /> : <Play size={16} fill="currentColor" />}开始运行</button></div>
    </form>
  </Modal>;
}

function Modal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: React.ReactNode }) { return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="modal"><header><div><h2>{title}</h2><p>{subtitle}</p></div><button onClick={onClose}><X size={20} /></button></header>{children}</div></div>; }
function ArrayField({ label, values, onChange, placeholder }: { label: string; values: string[]; onChange: (value: string[]) => void; placeholder: string }) { return <label>{label}<input value={values.join(', ')} onChange={(event) => onChange(splitValues(event.target.value))} placeholder={placeholder} /></label>; }
function NavButton({ active, icon, label, count, onClick }: { active: boolean; icon: React.ReactNode; label: string; count?: number; onClick: () => void }) { return <button className={active ? 'active' : ''} onClick={onClick}>{icon}<span>{label}</span>{typeof count === 'number' && <b>{count}</b>}</button>; }
function Stat({ label, value, note, icon, tone }: { label: string; value: string; note: string; icon: React.ReactNode; tone?: 'good' | 'bad' }) { return <div className={`stat-card ${tone ?? ''}`}><div className="stat-icon">{icon}</div><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></div>; }
function PanelTitle({ title, subtitle }: { title: string; subtitle: string }) { return <div className="panel-title"><div><h3>{title}</h3><p>{subtitle}</p></div></div>; }
function MetricBar({ metric, score }: { metric: string; score: number }) { return <div className="metric-row"><div><span>{metricLabel(metric)}</span><b>{formatScore(score)}</b></div><div className="bar"><i style={{ width: `${score * 100}%` }} /></div></div>; }
function Empty({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) { return <div className="empty"><FlaskConical size={28} /><strong>{title}</strong><p>{description}</p>{action}</div>; }
function Loading() { return <div className="loading"><LoaderCircle className="spin" size={28} /><span>正在载入评测数据</span></div>; }
function RunStatus({ status }: { status: EvaluationRun['status'] }) { const map = { pending: ['等待中', Clock3], running: ['运行中', LoaderCircle], cancelled: ['已中止', XCircle], completed: ['已完成', CheckCircle2], failed: ['失败', XCircle] } as const; const [label, Icon] = map[status] ?? ['未知', Clock3]; return <span className={`run-status ${status}`}><Icon className={status === 'running' ? 'spin' : ''} size={14} />{label}</span>; }
function QualityBadge({ status }: { status: EvaluationResult['qualityStatus'] }) { return <span className={`quality ${status}`}>{status === 'passed' ? <CheckCircle2 size={15} /> : status === 'warning' ? <CircleAlert size={15} /> : <XCircle size={15} />}{status === 'passed' ? '通过' : status === 'warning' ? '关注' : '未通过'}</span>; }

function viewTitle(view: View) { return ({ overview: '效果总览', cases: '评测数据集', runs: '运行历史', compare: '版本对比' })[view]; }
function metricLabel(metric: string) { return METRICS.find(([id]) => id === metric)?.[1] ?? metric; }
function metricCount(run: EvaluationRun) { return Array.isArray(run.config.metrics) ? run.config.metrics.length : 0; }
function formatScore(value: unknown) { return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '—'; }
function formatLatency(value: unknown) { return typeof value === 'number' ? `${(value / 1000).toFixed(1)}s` : '—'; }
function formatDate(value: string | null | undefined) { if (!value) return '—'; return new Date(value).toLocaleString('zh-CN', { hour12: false }); }
function formatDelta(value: number | null) { if (typeof value !== 'number') return '—'; const formatted = value.toFixed(2); return formatted === '-0.00' ? '+0.00' : `${value >= 0 ? '+' : ''}${formatted}`; }
function deltaIcon(value: number | null) { return (value ?? 0) >= 0 ? <ArrowUpRight size={18} /> : <ArrowDownRight size={18} />; }
function toggle(values: string[], value: string) { return values.includes(value) ? values.filter((item) => item !== value) : [...values, value]; }
function splitValues(value: string) { return value.split(/[,，\n]/).map((item) => item.trim()).filter(Boolean); }
function messageOf(error: unknown) { return error instanceof Error ? error.message : String(error); }
function normalizeImportedCase(raw: unknown): EvaluationCaseInput { const item = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}; return { id: String(item.id ?? ''), question: String(item.question ?? ''), groundTruth: String(item.groundTruth ?? ''), expectedKeywords: stringArray(item.expectedKeywords), expectedNoteTitles: stringArray(item.expectedNoteTitles), mustMention: stringArray(item.mustMention), shouldNotMention: stringArray(item.shouldNotMention), tags: stringArray(item.tags) }; }
function stringArray(value: unknown) { return Array.isArray(value) ? value.map(String).filter(Boolean) : []; }
