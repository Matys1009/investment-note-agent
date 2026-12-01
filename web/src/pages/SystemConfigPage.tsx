import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  Database,
  Loader2,
  RefreshCw,
  Save,
  SlidersHorizontal,
} from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import {
  fetchSystemConfig,
  updateSystemConfig,
  type EditableLlmConfig,
  type LlmPurpose,
  type SystemConfig,
} from '../api/system-config';
import { DatasetVersionsPanel } from '../components/DatasetVersionsPanel';
import { routes } from '../routes';

const LLM_LABELS: Record<LlmPurpose, { title: string; description: string }> = {
  generation: { title: '答案生成', description: '问答、笔记润色等生成任务' },
  evaluation: { title: '自动评估', description: 'RAG 指标评分与结果修复' },
  'query-planning': { title: '查询规划', description: '检索词改写与结构化过滤提取' },
};

interface FieldProps {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  type?: 'text' | 'password' | 'number';
  placeholder?: string;
  hint?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}

function ConfigField({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  hint,
  min,
  max,
  step,
  disabled = false,
}: FieldProps) {
  return (
    <label className="config-field">
      <span className="config-field-label">{label}</span>
      <input
        className="config-input"
        aria-label={label}
        type={type}
        value={value}
        placeholder={placeholder}
        min={min}
        max={max}
        step={step}
        autoComplete={type === 'password' ? 'new-password' : undefined}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      {hint && <span className="config-field-hint">{hint}</span>}
    </label>
  );
}

function ConfigSelect({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  hint?: string;
}) {
  return (
    <label className="config-field">
      <span className="config-field-label">{label}</span>
      <select
        className="config-input"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
      {hint && <span className="config-field-hint">{hint}</span>}
    </label>
  );
}

function ConfigCheckbox({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
}) {
  return (
    <label className="config-field config-checkbox-field">
      <span className="config-checkbox-control">
        <input
          type="checkbox"
          aria-label={label}
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="config-field-label">{label}</span>
      </span>
      {hint && <span className="config-field-hint">{hint}</span>}
    </label>
  );
}

function SecretField({
  value,
  configured,
  onChange,
  disabled = false,
}: {
  value: string;
  configured: boolean;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <ConfigField
      label="API Key"
      type="password"
      value={value}
      onChange={onChange}
      disabled={disabled}
      placeholder={configured ? '••••••••••••' : '请输入 API Key'}
      hint={disabled
        ? '由所选模型对应的环境变量提供。'
        : configured
          ? '已加密保存，输入新值可替换。'
          : '当前未配置密钥。'}
    />
  );
}

const asNumber = (value: string): number => Number(value);

export function SystemConfigPage() {
  const location = useLocation();
  const showVersions = location.pathname === routes.systemVersions;
  const [config, setConfig] = useState<SystemConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    setSuccess(null);
    fetchSystemConfig()
      .then(setConfig)
      .catch((reason) => setError(reason instanceof Error ? reason.message : '配置加载失败'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!showVersions) load();
  }, [showVersions]);

  const updateLlm = (purpose: LlmPurpose, patch: Partial<EditableLlmConfig>) => {
    setConfig((current) => current ? {
      ...current,
      ai: {
        ...current.ai,
        llms: current.ai.llms.map((item) => item.purpose === purpose ? { ...item, ...patch } : item),
      },
    } : current);
  };

  const selectLlmModel = (purpose: LlmPurpose, model: string) => {
    const option = config?.ai.llmModelOptions.find((item) => item.id === model);
    updateLlm(purpose, option ? {
      model,
      baseUrl: option.baseUrl,
      apiKey: '',
      apiKeyConfigured: option.apiKeyConfigured,
    } : { model });
  };

  const updateAiSection = <K extends 'embedding' | 'reranker' | 'asr'>(
    section: K,
    patch: Partial<SystemConfig['ai'][K]>,
  ) => {
    setConfig((current) => current ? {
      ...current,
      ai: {
        ...current.ai,
        [section]: { ...current.ai[section], ...patch },
      },
    } : current);
  };

  const save = async () => {
    if (!config || saving) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const saved = await updateSystemConfig(config);
      setConfig(saved);
      setSuccess('配置已保存，后续新请求将使用最新参数。');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '配置保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="system-config-page">
      <header className="system-config-header">
        <a href={routes.notes} className="back-button" aria-label="返回笔记列表">
          <ChevronLeft size={24} strokeWidth={2.5} />
        </a>
        <div>
          <h1>系统管理</h1>
          <p>运行配置与数据版本</p>
        </div>
        {!showVersions && (
          <button className="config-refresh-button" type="button" onClick={load} disabled={loading || saving}>
            <RefreshCw size={17} className={loading ? 'spin' : undefined} />
            重新加载
          </button>
        )}
      </header>

      <nav className="system-section-tabs" aria-label="系统管理栏目">
        <Link className={!showVersions ? 'active' : ''} to={routes.systemConfig}>
          <SlidersHorizontal size={17} />
          运行配置
        </Link>
        <Link className={showVersions ? 'active' : ''} to={routes.systemVersions}>
          <Database size={17} />
          数据版本
        </Link>
      </nav>

      {showVersions && <DatasetVersionsPanel />}

      {!showVersions && loading && (
        <div className="config-state-box">
          <Loader2 className="spin" size={26} />
          <span>正在读取系统配置…</span>
        </div>
      )}

      {!showVersions && !loading && error && !config && (
        <div className="config-state-box error">
          <span>{error}</span>
          <button type="button" onClick={load}>重试</button>
        </div>
      )}

      {!showVersions && config && (
        <div className="config-content">
          {error && <div className="config-message error">{error}</div>}
          {success && <div className="config-message success">{success}</div>}

          <section className="config-section">
            <div className="config-section-heading">
              <span className="config-section-index">01</span>
              <div><h2>大模型</h2><p>三类任务可以分别选择服务地址与模型。</p></div>
            </div>
            <div className="llm-config-grid">
              {config.ai.llms.map((llm) => {
                const label = LLM_LABELS[llm.purpose];
                const managedModel = config.ai.llmModelOptions.find((item) => item.id === llm.model);
                const modelOptions = managedModel
                  ? config.ai.llmModelOptions.map((item) => item.id)
                  : [llm.model, ...config.ai.llmModelOptions.map((item) => item.id)];
                return (
                  <article className="config-card" key={llm.purpose}>
                    <div className="config-card-title"><h3>{label.title}</h3><p>{label.description}</p></div>
                    <div className="config-fields-grid">
                      {config.ai.llmModelOptions.length > 0
                        ? <ConfigSelect label="模型 ID" value={llm.model} options={modelOptions} onChange={(model) => selectLlmModel(llm.purpose, model)} hint="下拉选项由环境变量配置。" />
                        : <ConfigField label="模型 ID" value={llm.model} onChange={(model) => updateLlm(llm.purpose, { model })} />}
                      <ConfigField label="Base URL" value={llm.baseUrl} disabled={Boolean(managedModel)} onChange={(baseUrl) => updateLlm(llm.purpose, { baseUrl })} hint={managedModel ? '由所选模型对应的环境变量提供。' : undefined} />
                      <ConfigField label="超时（ms）" type="number" min={1} step={1000} value={llm.timeoutMs} onChange={(value) => updateLlm(llm.purpose, { timeoutMs: asNumber(value) })} />
                      <SecretField value={llm.apiKey} configured={llm.apiKeyConfigured} disabled={Boolean(managedModel)} onChange={(apiKey) => updateLlm(llm.purpose, { apiKey })} />
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="config-section">
            <div className="config-section-heading">
              <span className="config-section-index">02</span>
              <div><h2>Embedding</h2><p>文本与查询向量化服务。</p></div>
            </div>
            <article className="config-card">
              <div className="config-fields-grid">
                <ConfigField label="Model" value={config.ai.embedding.model} onChange={(model) => updateAiSection('embedding', { model })} />
                <ConfigField label="Base URL" value={config.ai.embedding.baseUrl} onChange={(baseUrl) => updateAiSection('embedding', { baseUrl })} />
                <ConfigField label="超时（ms）" type="number" min={1} step={1000} value={config.ai.embedding.timeoutMs} onChange={(value) => updateAiSection('embedding', { timeoutMs: asNumber(value) })} />
                <ConfigField label="批大小" type="number" min={1} value={config.ai.embedding.batchSize} onChange={(value) => updateAiSection('embedding', { batchSize: asNumber(value) })} />
                <ConfigField label="向量维度" type="number" min={1} value={config.ai.embedding.dimensions ?? ''} onChange={(value) => updateAiSection('embedding', { dimensions: value === '' ? null : asNumber(value) })} hint="修改后需要重启服务并重建向量索引。" />
                <SecretField value={config.ai.embedding.apiKey} configured={config.ai.embedding.apiKeyConfigured} onChange={(apiKey) => updateAiSection('embedding', { apiKey })} />
              </div>
            </article>
          </section>

          <section className="config-section">
            <div className="config-section-heading">
              <span className="config-section-index">03</span>
              <div><h2>Reranker</h2><p>融合召回后的精排服务。</p></div>
            </div>
            <article className="config-card">
              <div className="config-fields-grid">
                <ConfigField label="Model" value={config.ai.reranker.model} onChange={(model) => updateAiSection('reranker', { model })} />
                <ConfigField label="Base URL" value={config.ai.reranker.baseUrl} onChange={(baseUrl) => updateAiSection('reranker', { baseUrl })} />
                <ConfigField label="超时（ms）" type="number" min={1} step={1000} value={config.ai.reranker.timeoutMs} onChange={(value) => updateAiSection('reranker', { timeoutMs: asNumber(value) })} />
                <ConfigField label="Top N" type="number" min={1} value={config.ai.reranker.topN} onChange={(value) => updateAiSection('reranker', { topN: asNumber(value) })} />
                <ConfigField label="笔记相关度阈值" type="number" min={0} step={0.01} value={config.ai.reranker.minNoteRelevanceScore} onChange={(value) => updateAiSection('reranker', { minNoteRelevanceScore: asNumber(value) })} hint="每篇笔记取最高片段分，低于该值时整篇淘汰。" />
                <ConfigField label="片段相关度阈值" type="number" min={0} step={0.01} value={config.ai.reranker.minChunkRelevanceScore} onChange={(value) => updateAiSection('reranker', { minChunkRelevanceScore: asNumber(value) })} hint="笔记通过后，仅保留达到该分数的片段。" />
                <SecretField value={config.ai.reranker.apiKey} configured={config.ai.reranker.apiKeyConfigured} onChange={(apiKey) => updateAiSection('reranker', { apiKey })} />
              </div>
            </article>
          </section>

          <section className="config-section">
            <div className="config-section-heading">
              <span className="config-section-index">04</span>
              <div><h2>ASR</h2><p>语音笔记实时识别服务，新会话即时生效。</p></div>
            </div>
            <article className="config-card">
              <div className="config-fields-grid">
                <ConfigField label="Model" value={config.ai.asr.model} onChange={(model) => updateAiSection('asr', { model })} />
                <ConfigField label="WebSocket URL" value={config.ai.asr.baseUrl} onChange={(baseUrl) => updateAiSection('asr', { baseUrl })} />
                <ConfigField label="采样率" type="number" min={1} value={config.ai.asr.sampleRate} onChange={(value) => updateAiSection('asr', { sampleRate: asNumber(value) })} />
                <ConfigField label="音频格式" value={config.ai.asr.audioFormat} onChange={(audioFormat) => updateAiSection('asr', { audioFormat })} />
                <ConfigField label="最大会话时长（秒）" type="number" min={1} value={config.ai.asr.maxSessionSeconds} onChange={(value) => updateAiSection('asr', { maxSessionSeconds: asNumber(value) })} />
                <SecretField value={config.ai.asr.apiKey} configured={config.ai.asr.apiKeyConfigured} onChange={(apiKey) => updateAiSection('asr', { apiKey })} />
              </div>
            </article>
          </section>

          <section className="config-section">
            <div className="config-section-heading">
              <span className="config-section-index">05</span>
              <div><h2>RAG 检索策略</h2><p>控制候选范围、召回规模、融合与最终上下文。</p></div>
            </div>
            <article className="config-card">
              <div className="config-fields-grid rag-config-grid">
                <ConfigField label="最大向量距离" type="number" min={0} step={0.05} value={config.retrieval.maxVectorDistance ?? ''} onChange={(value) => setConfig({ ...config, retrieval: { ...config.retrieval, maxVectorDistance: value === '' ? null : asNumber(value) } })} hint="越小越严格；留空表示不限制。" />
                <ConfigField label="关键词召回 Top K" type="number" min={1} value={config.retrieval.keywordTopK} onChange={(value) => setConfig({ ...config, retrieval: { ...config.retrieval, keywordTopK: asNumber(value) } })} />
                <ConfigField label="向量召回 Top K" type="number" min={1} value={config.retrieval.vectorTopK} onChange={(value) => setConfig({ ...config, retrieval: { ...config.retrieval, vectorTopK: asNumber(value) } })} />
                <ConfigField label="融合候选 Top K" type="number" min={1} value={config.retrieval.fusionTopK} onChange={(value) => setConfig({ ...config, retrieval: { ...config.retrieval, fusionTopK: asNumber(value) } })} />
                <ConfigField label="最终上下文 Top K" type="number" min={1} value={config.retrieval.finalTopK} onChange={(value) => setConfig({ ...config, retrieval: { ...config.retrieval, finalTopK: asNumber(value) } })} />
                <ConfigField label="单篇笔记片段上限" type="number" min={1} value={config.retrieval.maxChunksPerNote} onChange={(value) => setConfig({ ...config, retrieval: { ...config.retrieval, maxChunksPerNote: asNumber(value) } })} hint="RRF 融合及相邻片段扩展后，每篇笔记最多进入精排的片段数。" />
                <ConfigField label="RRF K 常数" type="number" min={1} value={config.retrieval.rrfK} onChange={(value) => setConfig({ ...config, retrieval: { ...config.retrieval, rrfK: asNumber(value) } })} />
              </div>
            </article>
          </section>

          <section className="config-section">
            <div className="config-section-heading">
              <span className="config-section-index">06</span>
              <div><h2>历史会话检索策略</h2><p>控制主题向量、关键词和摘要向量三路召回、RRF 融合及精排过滤。</p></div>
            </div>
            <article className="config-card">
              <div className="config-fields-grid rag-config-grid">
                <ConfigField label="最大向量距离" type="number" min={0} step={0.05} value={config.chatArchiveRetrieval.maxVectorDistance ?? ''} onChange={(value) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, maxVectorDistance: value === '' ? null : asNumber(value) } })} hint="同时用于主题向量和摘要向量；留空表示不限制。" />
                <ConfigCheckbox label="启用历史主题精排" checked={config.chatArchiveRetrieval.rerankEnabled} onChange={(rerankEnabled) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, rerankEnabled } })} hint="RRF 生成候选后，使用 Reranker 重新判断查询与历史主题的相关性。" />
                <ConfigField label="历史主题相关度阈值" type="number" min={0} step={0.01} value={config.chatArchiveRetrieval.minTopicRelevanceScore} onChange={(value) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, minTopicRelevanceScore: asNumber(value) } })} hint="精排分数低于该值的历史主题不会进入回答上下文。" />
                <ConfigField label="关键词召回 Top K" type="number" min={1} value={config.chatArchiveRetrieval.keywordTopK} onChange={(value) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, keywordTopK: asNumber(value) } })} />
                <ConfigField label="主题向量 Top K" type="number" min={1} value={config.chatArchiveRetrieval.topicVectorTopK} onChange={(value) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, topicVectorTopK: asNumber(value) } })} />
                <ConfigField label="摘要向量 Top K" type="number" min={1} value={config.chatArchiveRetrieval.summaryVectorTopK} onChange={(value) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, summaryVectorTopK: asNumber(value) } })} />
                <ConfigField label="融合候选 Top K" type="number" min={1} value={config.chatArchiveRetrieval.fusionTopK} onChange={(value) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, fusionTopK: asNumber(value) } })} />
                <ConfigField label="最终主题 Top K" type="number" min={1} value={config.chatArchiveRetrieval.finalTopK} onChange={(value) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, finalTopK: asNumber(value) } })} />
                <ConfigField label="RRF K 常数" type="number" min={1} value={config.chatArchiveRetrieval.rrfK} onChange={(value) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, rrfK: asNumber(value) } })} />
                <ConfigField label="候选主题上限" type="number" min={1} value={config.chatArchiveRetrieval.candidateTopicLimit} onChange={(value) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, candidateTopicLimit: asNumber(value) } })} />
                <ConfigField label="默认回看天数" type="number" min={1} value={config.chatArchiveRetrieval.defaultLookbackDays} onChange={(value) => setConfig({ ...config, chatArchiveRetrieval: { ...config.chatArchiveRetrieval, defaultLookbackDays: asNumber(value) } })} />
              </div>
            </article>
          </section>

          <section className="config-section">
            <div className="config-section-heading">
              <span className="config-section-index">07</span>
              <div><h2>记忆归纳</h2><p>控制用户画像对已结束会话的周期性整理频率。</p></div>
            </div>
            <article className="config-card">
              <div className="config-fields-grid">
                <ConfigField
                  label="归纳间隔（已结束会话数）"
                  type="number"
                  min={1}
                  max={200}
                  value={config.memory.summarizationIntervalSessions}
                  onChange={(value) => setConfig({
                    ...config,
                    memory: { summarizationIntervalSessions: asNumber(value) },
                  })}
                  hint="只统计已结束且至少有一轮完整对话的 Session；每累计达到该数量的整数倍时，异步归纳最近这批会话。可设置 1–200，保存后立即生效。"
                />
              </div>
            </article>
          </section>

          <div className="config-save-bar">
            <span>保存后，除向量维度外均对后续请求即时生效。</span>
            <button className="config-save-button" type="button" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="spin" size={18} /> : <Save size={18} />}
              {saving ? '保存中…' : '保存配置'}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
