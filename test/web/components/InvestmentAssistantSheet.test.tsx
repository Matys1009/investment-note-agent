import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, Suspense, useState } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  InvestmentAssistantPanel,
  InvestmentAssistantSnapshot,
  InvestmentAssistantSheet,
  INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY,
} from '@/components/InvestmentAssistantSheet';
import { setAssistantSnapshot } from '@/utils/chunk-jump';

const mocks = vi.hoisted(() => ({
  createChatSession: vi.fn(),
  endChatSession: vi.fn(),
  getChatMessages: vi.fn(),
  streamChatMessage: vi.fn(),
  fetchSkills: vi.fn(),
  listResearchTopics: vi.fn(),
  fetchNote: vi.fn(),
  createNoteFromAssistantAnswer: vi.fn(),
  createAsrSession: vi.fn(),
}));

vi.mock('@/api/chat', () => ({
  createChatSession: mocks.createChatSession,
  endChatSession: mocks.endChatSession,
  getChatMessages: mocks.getChatMessages,
  streamChatMessage: mocks.streamChatMessage,
}));

vi.mock('@/api/skills', () => ({
  fetchSkills: mocks.fetchSkills,
}));

vi.mock('@/api/research-topics', () => ({
  listResearchTopics: mocks.listResearchTopics,
}));

vi.mock('@/api/notes', () => ({
  fetchNote: mocks.fetchNote,
  createNoteFromAssistantAnswer: mocks.createNoteFromAssistantAnswer,
  createAsrSession: mocks.createAsrSession,
}));

const initialSnapshot: InvestmentAssistantSnapshot = {
  sessionId: 'session-1',
  messages: [],
  input: '',
  deepThink: false,
  selectedSkill: null,
  scopeSelection: {
    mode: 'notes',
    noteIds: [],
    noteTitles: [],
    tags: [],
    datePreset: 'any',
    sourceTypes: ['user', 'imported'],
  },
  lastQuestion: null,
  sending: false,
};

describe('InvestmentAssistantSheet', () => {
  const originalVisualViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  const originalScrollTo = HTMLElement.prototype.scrollTo;
  const originalWindowScrollTo = window.scrollTo;
  const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const originalAudioContext = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  const originalWebSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');

  beforeEach(() => {
    HTMLElement.prototype.scrollTo = vi.fn();
    window.scrollTo = vi.fn();
    mocks.endChatSession.mockResolvedValue({ success: true });
    mocks.listResearchTopics.mockResolvedValue({ items: [] });
  });

  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    document.documentElement.style.removeProperty('--app-viewport-height');
    document.documentElement.style.removeProperty('--app-viewport-offset-top');
    if (originalVisualViewport) {
      Object.defineProperty(window, 'visualViewport', originalVisualViewport);
    } else {
      Reflect.deleteProperty(window, 'visualViewport');
    }
    HTMLElement.prototype.scrollTo = originalScrollTo;
    window.scrollTo = originalWindowScrollTo;
    if (originalMediaDevices) {
      Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
    } else {
      Reflect.deleteProperty(navigator, 'mediaDevices');
    }
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
    if (originalAudioContext) {
      Object.defineProperty(globalThis, 'AudioContext', originalAudioContext);
    } else {
      Reflect.deleteProperty(globalThis, 'AudioContext');
    }
    if (originalWebSocket) {
      Object.defineProperty(globalThis, 'WebSocket', originalWebSocket);
    } else {
      Reflect.deleteProperty(globalThis, 'WebSocket');
    }
    vi.clearAllMocks();
  });

  it('shows the standard assistant tools below the topic research input', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });

    render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['AI', '半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        initialSnapshot={initialSnapshot}
        header={<div>专题研究</div>}
      />,
    );

    const deepThink = screen.getByRole('button', { name: '深度思考' });
    expect(deepThink).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '投资技能' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '专题研究' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择问答范围' })).toBeInTheDocument();

    fireEvent.click(deepThink);
    expect(deepThink).toHaveClass('active');
  });

  it('opens research topics beside deep think and enters the selected topic', async () => {
    const user = userEvent.setup();
    const onOpenTopic = vi.fn();
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '投资助手对话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.listResearchTopics.mockResolvedValue({
      items: [
        { id: 'topic-1', name: '半导体研究', tags: ['半导体', '设备'], createdAt: '', updatedAt: '' },
        { id: 'topic-2', name: '黄金研究', tags: ['黄金'], createdAt: '', updatedAt: '' },
      ],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        onOpenTopic={onOpenTopic}
        header={<div>投资助手</div>}
      />,
    );

    const deepThink = screen.getByRole('button', { name: '深度思考' });
    const topicButton = screen.getByRole('button', { name: '专题研究' });
    expect(deepThink.compareDocumentPosition(topicButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(topicButton);
    expect(mocks.listResearchTopics).toHaveBeenCalledOnce();
    await user.click(await screen.findByRole('option', { name: /黄金研究/ }));

    expect(onOpenTopic).toHaveBeenCalledWith(
      'topic-2',
      expect.objectContaining({ sessionId: 'session-1' }),
      expect.objectContaining({ id: 'topic-2', name: '黄金研究' }),
    );
  });

  it('keeps the topic research label after a topic is selected and only highlights the control', () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });

    render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicName="半导体研究"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        initialSnapshot={initialSnapshot}
        onClearTopic={vi.fn()}
        header={<div>专题研究</div>}
      />,
    );

    const topicButton = screen.getByRole('button', { name: '切换研究专题，当前半导体研究' });
    expect(topicButton).toHaveTextContent('专题研究');
    expect(topicButton).not.toHaveTextContent('半导体研究');
    expect(topicButton.closest('.investment-assistant-skill-control')).toBeInTheDocument();
  });

  it('does not overwrite the general assistant resume session when restoring a topic session', async () => {
    sessionStorage.setItem('investmentAssistantResumeSessionId', 'general-session');
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'topic-session', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });

    render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        resumeSessionId="topic-session"
        header={<div>专题研究</div>}
      />,
    );

    await waitFor(() => expect(mocks.getChatMessages).toHaveBeenCalledWith('topic-session'));
    expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('general-session');
  });

  it('restores the resume session instead of creating another one when the snapshot has no session id', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-resume', title: '当前会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        resumeSessionId="session-resume"
        initialSnapshot={{
          ...initialSnapshot,
          sessionId: undefined,
        }}
        header={<div>投资助手</div>}
      />,
    );

    await waitFor(() => expect(mocks.getChatMessages).toHaveBeenCalledWith('session-resume'));
    expect(mocks.createChatSession).not.toHaveBeenCalled();
  });

  it('rejects a topic session accidentally restored by the general assistant', async () => {
    sessionStorage.setItem('investmentAssistantResumeSessionId', 'topic-session');
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'topic-session', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [{
        id: 'topic-answer',
        sessionId: 'topic-session',
        role: 'assistant',
        content: '不应出现在通用投资助手里的专题内容',
        metadata: { topicAnalysis: { mode: 'multi_role', roles: [] } },
        createdAt: '',
      }],
    });
    mocks.createChatSession.mockResolvedValue({
      id: 'general-session', title: '投资助手对话', topicId: null, pinned: false, createdAt: '', updatedAt: '',
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        resumeSessionId="topic-session"
        header={<div>投资助手</div>}
      />,
    );

    await waitFor(() => expect(mocks.createChatSession).toHaveBeenCalledWith('投资助手对话'));
    expect(screen.queryByText('不应出现在通用投资助手里的专题内容')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('general-session');
    });
  });

  it('places the voice toggle to the left of the input and fills the transcript back into the text input', async () => {
    const socketInstances: Array<{
      onmessage: ((event: { data: string }) => void) | null;
      send: ReturnType<typeof vi.fn>;
    }> = [];
    class FakeWebSocket {
      static OPEN = 1;
      readyState = FakeWebSocket.OPEN;
      binaryType = '';
      onmessage: ((event: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      send = vi.fn();
      close = vi.fn(() => {
        this.readyState = 3;
      });

      constructor(_url: string) {
        socketInstances.push(this);
      }
    }
    class FakeAudioContext {
      sampleRate = 48_000;
      destination = {};
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() };
      }
      createScriptProcessor() {
        return { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() };
      }
      close = vi.fn();
    }

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: vi.fn() }],
        }),
      },
    });
    Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: FakeAudioContext });
    Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: FakeWebSocket });
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createAsrSession.mockResolvedValue({ sessionId: 'asr-session-1' });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    const voiceButton = screen.getByRole('button', { name: '切换到语音输入' });
    const textInput = screen.getByPlaceholderText('投资问题尽管问我');
    expect(voiceButton.parentElement).toHaveClass('investment-assistant-input-row');
    expect(voiceButton.compareDocumentPosition(textInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(voiceButton);
    const pressToTalkInput = screen.getByRole('button', { name: '按住说话' });
    const keyboardButton = screen.getByRole('button', { name: '切换到文字输入' });
    expect(keyboardButton.parentElement).toHaveClass('investment-assistant-input-row', 'voice-mode');
    expect(keyboardButton.compareDocumentPosition(pressToTalkInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(keyboardButton);
    await waitFor(() => expect(screen.getByPlaceholderText('投资问题尽管问我')).toHaveFocus());

    fireEvent.click(screen.getByRole('button', { name: '切换到语音输入' }));
    let pressToTalk = screen.getByRole('button', { name: '按住说话' });
    expect(screen.queryByPlaceholderText('投资问题尽管问我')).not.toBeInTheDocument();

    fireEvent.pointerDown(pressToTalk, { clientY: 220, pointerId: 1 });
    await waitFor(() => expect(socketInstances).toHaveLength(1));
    fireEvent.pointerMove(pressToTalk, { clientY: 140, pointerId: 1 });
    expect(screen.getByText('松手取消')).toBeInTheDocument();
    fireEvent.pointerUp(pressToTalk, { clientY: 140, pointerId: 1 });
    pressToTalk = await screen.findByRole('button', { name: '按住说话' });
    expect(screen.queryByPlaceholderText('投资问题尽管问我')).not.toBeInTheDocument();

    fireEvent.pointerDown(pressToTalk, { clientY: 220, pointerId: 2 });
    await waitFor(() => expect(socketInstances).toHaveLength(2));
    fireEvent.pointerUp(pressToTalk, { clientY: 220, pointerId: 2 });
    await screen.findByRole('button', { name: '正在识别语音' });

    act(() => {
      socketInstances[1].onmessage?.({
        data: JSON.stringify({ type: 'completed', text: '帮我分析半导体行业' }),
      });
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText('投资问题尽管问我')).toHaveValue('帮我分析半导体行业');
    });
    expect(socketInstances[1].send).toHaveBeenCalledWith(JSON.stringify({ type: 'stop' }));
  });

  it('hides the voice toggle while the text input has content and restores it after clearing', async () => {
    const user = userEvent.setup();
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    const input = screen.getByPlaceholderText('投资问题尽管问我');
    expect(screen.getByRole('button', { name: '切换到语音输入' })).toBeInTheDocument();

    await user.type(input, '分析半导体行业');
    expect(screen.queryByRole('button', { name: '切换到语音输入' })).not.toBeInTheDocument();

    await user.clear(input);
    expect(screen.getByRole('button', { name: '切换到语音输入' })).toBeInTheDocument();
  });

  it('shows the selected investment skill in the toolbar and supports switching and clearing it', async () => {
    const user = userEvent.setup();
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '投资助手对话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.fetchSkills.mockResolvedValue({
      total: 2,
      items: [
        {
          id: 'skill-buffett',
          name: '沃伦·巴菲特',
          description: '价值投资分析',
          prompt: '使用价值投资框架分析',
          createdAt: '',
        },
        {
          id: 'skill-munger',
          name: '查理·芒格',
          description: '多元思维模型分析',
          prompt: '使用多元思维模型分析',
          createdAt: '',
        },
      ],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          selectedSkill: {
            id: 'skill-buffett',
            name: '沃伦·巴菲特',
            description: '价值投资分析',
            prompt: '使用价值投资框架分析',
            createdAt: '',
          },
        }}
        header={<div>投资助手</div>}
      />,
    );

    expect(screen.queryByText('#沃伦·巴菲特')).not.toBeInTheDocument();

    const selectedSkillTrigger = screen.getByRole('button', { name: '切换投资技能，当前沃伦·巴菲特' });
    expect(selectedSkillTrigger.closest('.investment-assistant-skill-control')).toHaveClass('investment-assistant-investment-skill-control');
    expect(selectedSkillTrigger).toHaveClass('investment-assistant-investment-skill-trigger');
    expect(selectedSkillTrigger).toHaveTextContent('沃伦·巴菲特');
    expect(selectedSkillTrigger).toHaveAttribute('title', '沃伦·巴菲特');
    expect(selectedSkillTrigger).not.toHaveTextContent('#');
    expect(selectedSkillTrigger.querySelector('img')).toBeNull();
    await user.click(selectedSkillTrigger);
    expect(screen.queryByText('价值投资分析')).not.toBeInTheDocument();
    expect(screen.queryByText('多元思维模型分析')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '沃伦·巴菲特' }).querySelector('img'))
      .toHaveAttribute('src', expect.stringContaining('warrenbuffett'));
    expect(screen.getByRole('button', { name: '查理·芒格' }).querySelector('img'))
      .toHaveAttribute('src', expect.stringContaining('charliemunger'));
    await user.click(await screen.findByRole('button', { name: /查理·芒格/ }));
    const switchedSkillTrigger = screen.getByRole('button', { name: '切换投资技能，当前查理·芒格' });
    expect(switchedSkillTrigger).toHaveTextContent('查理·芒格');
    expect(switchedSkillTrigger.querySelector('img')).toBeNull();

    await user.click(screen.getByRole('button', { name: '删除已选投资技能查理·芒格' }));
    expect(screen.getByRole('button', { name: '投资技能' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /删除已选投资技能/ })).not.toBeInTheDocument();
  });

  it('defaults topic research to automatic recommendation and sends manual skills and roles directly', async () => {
    const user = userEvent.setup();
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.fetchSkills.mockResolvedValue({
      total: 3,
      items: [
        {
          id: 'skill-buffett',
          name: '沃伦·巴菲特',
          description: '价值投资分析',
          prompt: '使用价值投资框架分析',
          createdAt: '',
        },
        {
          id: 'skill-munger',
          name: '查理·芒格',
          description: '多元思维模型分析',
          prompt: '使用多元思维模型分析',
          createdAt: '',
        },
        {
          id: 'skill-lynch',
          name: '彼得·林奇',
          description: '成长股分析',
          prompt: '使用成长股框架分析',
          createdAt: '',
        },
      ],
    });
    mocks.streamChatMessage.mockResolvedValue(undefined);

    render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        initialSnapshot={{ ...initialSnapshot, topicRoleAutoRecommend: false }}
        header={<div>专题研究</div>}
      />,
    );

    const investmentSkillButton = screen.getByRole('button', { name: '投资技能' });
    expect(investmentSkillButton).toHaveClass('active');
    await user.click(investmentSkillButton);
    const autoRecommend = screen.getByRole('switch', { name: '自动推荐投资技能和研究角色' });
    expect(autoRecommend).toBeChecked();
    const buffettButton = (await screen.findByText('沃伦·巴菲特')).closest('button')!;
    const industryStrategistButton = screen.getByText('产业策略师').closest('button')!;
    expect(buffettButton.querySelector('img'))
      .toHaveAttribute('src', expect.stringContaining('warrenbuffett'));
    expect(industryStrategistButton.querySelector('img'))
      .toHaveAttribute('src', expect.stringContaining('industrystrategist'));
    expect(buffettButton).toBeDisabled();
    expect(industryStrategistButton).toBeDisabled();

    await user.click(autoRecommend);
    expect(autoRecommend).not.toBeChecked();
    expect(buffettButton).toBeEnabled();
    expect(industryStrategistButton).toBeEnabled();
    const selectAll = screen.getByRole('button', { name: '全选投资技能和研究角色' });
    expect(selectAll).toHaveAttribute('aria-pressed', 'true');
    expect(buffettButton).toHaveAttribute('aria-pressed', 'true');
    expect(industryStrategistButton).toHaveAttribute('aria-pressed', 'true');
    expect(buffettButton.querySelector('.topic-participant-selection')).toHaveClass('active');
    expect(investmentSkillButton).toHaveClass('active');

    await user.click(selectAll);
    expect(selectAll).toHaveAttribute('aria-pressed', 'false');
    expect(buffettButton).toHaveAttribute('aria-pressed', 'false');
    expect(industryStrategistButton).toHaveAttribute('aria-pressed', 'false');
    expect(investmentSkillButton).not.toHaveClass('active');
    await user.click(buffettButton);
    await user.click(industryStrategistButton);
    expect(investmentSkillButton).toHaveClass('active');

    expect(buffettButton).toHaveAttribute('aria-pressed', 'true');
    expect(industryStrategistButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText('技能中心')).toHaveLength(3);
    expect(screen.getAllByText('系统内置')).toHaveLength(6);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '选择投资技能' })).not.toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '分析专题投资逻辑');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(mocks.streamChatMessage).toHaveBeenCalled());
    expect(mocks.streamChatMessage.mock.calls[0][0]).toMatchObject({
      topicId: 'topic-1',
      topicRoleSelectionMode: 'manual',
      skillIds: ['skill-buffett'],
      roleIds: ['industry_strategist'],
    });
    expect(mocks.streamChatMessage.mock.calls[0][0].skillId).toBeUndefined();
  });

  it('matches investor and research role avatars and falls back to text for unknown roles', () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });

    render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'assistant-avatars',
            role: 'assistant',
            content: '综合结论',
            topicAnalysisMode: 'multi_role',
            topicRolesExpanded: true,
            topicRoleCards: [
              { roleId: 'financial_skill:buffett', displayName: '投资技能 · 沃伦·巴菲特', description: '价值投资', status: 'done', content: '巴菲特视角' },
              { roleId: 'financial_skill:munger', displayName: '投资技能 · 查理·芒格', description: '多元思维', status: 'done', content: '芒格视角' },
              { roleId: 'financial_skill:lynch', displayName: '投资技能 · 彼得·林奇', description: '成长投资', status: 'done', content: '林奇视角' },
              { roleId: 'industry_strategist', displayName: '产业策略师', description: '产业研究', status: 'done', content: '产业视角' },
              { roleId: 'financial_report_analyst', displayName: '财报研究员', description: '财报研究', status: 'done', content: '财报视角' },
              { roleId: 'valuation_analyst', displayName: '估值分析师', description: '估值研究', status: 'done', content: '估值视角' },
              { roleId: 'signal_chief', displayName: '信号派首席', description: '信号研究', status: 'done', content: '信号视角' },
              { roleId: 'short_term_trader', displayName: '短线冲浪手', description: '交易研究', status: 'done', content: '交易视角' },
              { roleId: 'contrarian_investor', displayName: '逆向投资人', description: '逆向研究', status: 'done', content: '逆向视角' },
              { roleId: 'unknown_role', displayName: '未知角色', description: '未知研究', status: 'done', content: '未知视角' },
            ],
          }],
        }}
        header={<div>专题研究</div>}
      />,
    );

    const expectedAvatars = [
      ['沃伦·巴菲特', 'warrenbuffett'],
      ['查理·芒格', 'charliemunger'],
      ['彼得·林奇', 'peterlynch'],
      ['产业策略师', 'industrystrategist'],
      ['财报研究员', 'financialreportanalyst'],
      ['估值分析师', 'valuationanalyst'],
      ['信号派首席', 'signalchief'],
      ['短线冲浪手', 'shorttermtrader'],
      ['逆向投资人', 'contrarianinvestor'],
    ];
    for (const [name, assetName] of expectedAvatars) {
      const image = screen.getByText(name).closest('details')?.querySelector('img');
      expect(image).toHaveAttribute('src', expect.stringContaining(assetName));
    }
    expect(screen.getByText('未知角色').closest('details')?.querySelector('img')).toBeNull();
  });

  it('closes the investment skill panel when clicking outside it', async () => {
    const user = userEvent.setup();
    mocks.fetchSkills.mockResolvedValue({
      total: 1,
      items: [
        {
          id: 'skill-munger',
          name: '查理·芒格',
          description: '多元思维模型分析',
          prompt: '使用多元思维模型分析',
          createdAt: '',
        },
      ],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    await user.click(screen.getByRole('button', { name: '投资技能' }));
    expect(await screen.findByRole('button', { name: /查理·芒格/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '深度思考' }));
    expect(screen.queryByRole('button', { name: /查理·芒格/ })).not.toBeInTheDocument();
  });

  it('uses a non-passive touch listener to focus without Safari scrolling the visual viewport', () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    const input = screen.getByPlaceholderText('投资问题尽管问我');
    const focus = vi.spyOn(input, 'focus');
    const touchStart = new Event('touchstart', { bubbles: true, cancelable: true });
    input.dispatchEvent(touchStart);

    expect(touchStart.defaultPrevented).toBe(true);
    expect(focus).not.toHaveBeenCalled();

    const touchEnd = new Event('touchend', { bubbles: true, cancelable: true });
    input.dispatchEvent(touchEnd);

    expect(touchEnd.defaultPrevented).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('keeps the composer focused while pressing send so Safari cannot retarget the tap to the overlay', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.streamChatMessage.mockResolvedValue(undefined);

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    const input = screen.getByPlaceholderText('投资问题尽管问我');
    input.focus();
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: '分析新能源行业' } });
    const send = screen.getByRole('button', { name: '发送问题' });

    expect(fireEvent.pointerDown(send, { pointerType: 'touch', pointerId: 1 })).toBe(false);
    expect(input).toHaveFocus();
    fireEvent.click(send);

    await waitFor(() => {
      expect(input).not.toHaveFocus();
      expect(mocks.streamChatMessage).toHaveBeenCalledWith(
        expect.objectContaining({ question: '分析新能源行业' }),
        expect.any(Function),
        expect.any(AbortSignal),
      );
    });
    expect(mocks.streamChatMessage.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ scope: undefined }),
    );
  });

  it('returns to press-to-talk without an error when the first permission prompt outlives the press', async () => {
    let resolvePermission: ((stream: { getTracks: () => Array<{ stop: ReturnType<typeof vi.fn> }> }) => void) | undefined;
    const getUserMedia = vi.fn().mockReturnValue(new Promise((resolve) => {
      resolvePermission = resolve;
    }));
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '切换到语音输入' }));
    const pressToTalk = screen.getByRole('button', { name: '按住说话' });
    fireEvent.pointerDown(pressToTalk, { clientY: 220, pointerId: 1 });
    fireEvent.pointerUp(pressToTalk, { clientY: 220, pointerId: 1 });

    const stop = vi.fn();
    await act(async () => {
      resolvePermission?.({ getTracks: () => [{ stop }] });
    });

    expect(await screen.findByRole('button', { name: '按住说话' })).toBeInTheDocument();
    expect(stop).toHaveBeenCalled();
    expect(mocks.createAsrSession).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('locks the background page while the half sheet is open and restores its scroll position', () => {
    const originalScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 360 });
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockResolvedValue({
      id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '',
    });

    const { rerender } = render(
      <MemoryRouter>
        <InvestmentAssistantSheet open onClose={vi.fn()} />
      </MemoryRouter>,
    );

    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.position).toBe('fixed');
    expect(document.body.style.top).toBe('-360px');

    rerender(
      <MemoryRouter>
        <InvestmentAssistantSheet open={false} onClose={vi.fn()} />
      </MemoryRouter>,
    );

    expect(document.documentElement.style.overflow).toBe('');
    expect(document.body.style.overflow).toBe('');
    expect(document.body.style.position).toBe('');
    expect(window.scrollTo).toHaveBeenCalledWith(0, 360);

    if (originalScrollY) {
      Object.defineProperty(window, 'scrollY', originalScrollY);
    } else {
      Reflect.deleteProperty(window, 'scrollY');
    }
  });

  it('closes the half sheet without clearing its current session and messages', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-kept', title: '保留会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [{
        id: 'assistant-kept',
        sessionId: 'session-kept',
        role: 'assistant',
        content: '关闭后仍然保留的回答',
        metadata: {},
        createdAt: '',
      }],
    });
    const onClose = vi.fn();

    render(
      <MemoryRouter>
        <InvestmentAssistantSheet open onClose={onClose} resumeSessionId="session-kept" />
      </MemoryRouter>,
    );

    expect(await screen.findByText('关闭后仍然保留的回答')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('session-kept');
    expect(JSON.parse(sessionStorage.getItem('investmentAssistantSnapshot') ?? '{}')).toMatchObject({
      sessionId: 'session-kept',
      messages: [expect.objectContaining({ content: '关闭后仍然保留的回答' })],
    });
  });

  it('keeps a session that finishes being created after the half sheet closes', async () => {
    let resolveSession: ((session: {
      id: string;
      title: string;
      pinned: boolean;
      createdAt: string;
      updatedAt: string;
    }) => void) | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockReturnValue(new Promise((resolve) => {
      resolveSession = resolve;
    }));
    mocks.streamChatMessage.mockResolvedValue(undefined);

    function DelayedSessionHarness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>重新唤起投资助手</button>
          <InvestmentAssistantSheet open={open} onClose={() => setOpen(false)} />
        </>
      );
    }

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DelayedSessionHarness />
      </MemoryRouter>,
    );

    await waitFor(() => expect(mocks.createChatSession).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: '关闭' }));

    act(() => {
      resolveSession?.({
        id: 'session-created-while-hidden',
        title: '延迟创建的会话',
        pinned: false,
        createdAt: '',
        updatedAt: '',
      });
    });

    await waitFor(() => {
      expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('session-created-while-hidden');
      expect(JSON.parse(sessionStorage.getItem('investmentAssistantSnapshot') ?? '{}'))
        .toMatchObject({ sessionId: 'session-created-while-hidden' });
    });

    await user.click(screen.getByRole('button', { name: '重新唤起投资助手' }));
    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '继续原来的会话');
    await user.click(screen.getByRole('button', { name: '发送问题' }));

    await waitFor(() => {
      expect(mocks.streamChatMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: 'session-created-while-hidden',
          question: '继续原来的会话',
        }),
        expect.any(Function),
        expect.any(AbortSignal),
      );
    });
    expect(mocks.createChatSession).toHaveBeenCalledTimes(1);
  });

  it('preserves the current session when loading history fails temporarily', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockRejectedValue(new Error('500: temporary server error'));
    mocks.createChatSession.mockResolvedValue({
      id: 'unexpected-new-session', title: '不应创建', pinned: false, createdAt: '', updatedAt: '',
    });
    mocks.streamChatMessage.mockResolvedValue(undefined);

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <InvestmentAssistantSheet open onClose={vi.fn()} resumeSessionId="session-network-retry" />
      </MemoryRouter>,
    );

    expect(await screen.findByText('历史消息加载失败，当前会话已保留')).toBeInTheDocument();
    expect(mocks.createChatSession).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('session-network-retry');

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '沿用当前会话');
    await user.click(screen.getByRole('button', { name: '发送问题' }));

    await waitFor(() => {
      expect(mocks.streamChatMessage).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 'session-network-retry' }),
        expect.any(Function),
        expect.any(AbortSignal),
      );
    });
  });

  it('creates a replacement only when the saved session is confirmed missing', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockRejectedValue(new Error('404: session not found'));
    mocks.createChatSession.mockResolvedValue({
      id: 'session-replacement', title: '替代会话', pinned: false, createdAt: '', updatedAt: '',
    });

    render(
      <MemoryRouter>
        <InvestmentAssistantSheet open onClose={vi.fn()} resumeSessionId="session-deleted" />
      </MemoryRouter>,
    );

    await waitFor(() => expect(mocks.createChatSession).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('session-replacement');
    });
  });

  it('reopens a completed half-sheet conversation at the bottom', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-completed', title: '已完成会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [{
        id: 'assistant-completed',
        sessionId: 'session-completed',
        role: 'assistant',
        content: '已经输出完成的最后一条回答',
        metadata: {},
        createdAt: '',
      }],
    });

    function CompletedSheetHarness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>再次唤起投资助手</button>
          <InvestmentAssistantSheet
            open={open}
            onClose={() => setOpen(false)}
            resumeSessionId="session-completed"
          />
        </>
      );
    }

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CompletedSheetHarness />
      </MemoryRouter>,
    );

    expect(await screen.findByText('已经输出完成的最后一条回答')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭' }));
    const scrollTo = HTMLElement.prototype.scrollTo as ReturnType<typeof vi.fn>;
    scrollTo.mockClear();

    await user.click(screen.getByRole('button', { name: '再次唤起投资助手' }));
    expect(await screen.findByText('已经输出完成的最后一条回答')).toBeInTheDocument();
    await waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
    });
  });

  it('keeps streaming while hidden and shows the latest output after reopening', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    let resolveStream: (() => void) | undefined;
    let streamSignal: AbortSignal | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-streaming', title: '流式会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      streamSignal = signal;
      return new Promise<void>((resolve) => {
        resolveStream = resolve;
      });
    });

    function StreamingSheetHarness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>重新打开投资助手</button>
          <InvestmentAssistantSheet
            open={open}
            onClose={() => setOpen(false)}
            resumeSessionId="session-streaming"
          />
        </>
      );
    }

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <StreamingSheetHarness />
      </MemoryRouter>,
    );

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '关闭后继续生成');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(mocks.streamChatMessage).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: '关闭' }));
    expect(screen.queryByRole('button', { name: '关闭' })).not.toBeInTheDocument();
    expect(streamSignal?.aborted).toBe(false);

    act(() => {
      emitStreamEvent?.({ event: 'delta', data: { delta: '关闭期间仍在生成', contentType: 'text' } });
    });
    await new Promise((resolve) => window.setTimeout(resolve, 100));

    await user.click(screen.getByRole('button', { name: '重新打开投资助手' }));
    expect(await screen.findByText('关闭期间仍在生成')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '投资助手回复中，暂不可发送' })).toBeDisabled();

    act(() => {
      emitStreamEvent?.({ event: 'delta', data: { delta: '，重新打开后继续输出', contentType: 'text' } });
    });
    await waitFor(() => {
      expect(screen.getByText('关闭期间仍在生成，重新打开后继续输出')).toBeInTheDocument();
    });

    act(() => {
      resolveStream?.();
    });
  });

  it('finishes a hidden reply and re-enables sending without waiting for the SSE connection to close', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    let streamSignal: AbortSignal | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-hidden-done', title: '后台完成会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      streamSignal = signal;
      return new Promise<void>(() => {});
    });

    function HiddenCompletionHarness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>再次打开投资助手</button>
          <InvestmentAssistantSheet
            open={open}
            onClose={() => setOpen(false)}
            resumeSessionId="session-hidden-done"
          />
        </>
      );
    }

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <HiddenCompletionHarness />
      </MemoryRouter>,
    );

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '关闭后完成回答');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(emitStreamEvent).toBeDefined());
    await user.click(screen.getByRole('button', { name: '关闭' }));

    act(() => {
      emitStreamEvent?.({ event: 'delta', data: { delta: '后台回答完成', contentType: 'text' } });
      emitStreamEvent?.({
        event: 'done',
        data: {
          message: {
            id: 'assistant-hidden-done',
            sessionId: 'session-hidden-done',
            role: 'assistant',
            content: '后台回答完成',
            metadata: {},
            createdAt: '',
          },
        },
      });
    });

    await waitFor(() => {
      const snapshot = JSON.parse(sessionStorage.getItem('investmentAssistantSnapshot') ?? '{}');
      expect(snapshot).toMatchObject({
        sessionId: 'session-hidden-done',
        sending: false,
        messages: [
          expect.objectContaining({ role: 'user', content: '关闭后完成回答' }),
          expect.objectContaining({
            id: 'assistant-hidden-done',
            content: '后台回答完成',
            streaming: false,
          }),
        ],
      });
    });
    expect(streamSignal?.aborted).toBe(true);

    await user.click(screen.getByRole('button', { name: '再次打开投资助手' }));
    expect(await screen.findByText('后台回答完成')).toBeInTheDocument();
    const input = screen.getByPlaceholderText('投资问题尽管问我');
    await user.type(input, '可以继续追问');
    expect(screen.getByRole('button', { name: '发送问题' })).toBeEnabled();
  });

  it('opens in half-screen mode and mirrors a full-page stream that is still running', async () => {
    const streamingSnapshot: InvestmentAssistantSnapshot = {
      ...initialSnapshot,
      sessionId: 'session-full-mirror',
      sending: true,
      messages: [{
        id: 'assistant-full-mirror',
        role: 'assistant',
        content: '全屏后台已输出',
        streaming: true,
        progressStatus: '生成回答中',
      }],
    };
    sessionStorage.setItem('investmentAssistantFullPageStreaming', '1');
    sessionStorage.setItem('investmentAssistantSnapshot', JSON.stringify(streamingSnapshot));
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-full-mirror', title: '后台流式会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });

    const { container } = render(
      <MemoryRouter>
        <InvestmentAssistantSheet open onClose={vi.fn()} resumeSessionId="session-full-mirror" />
      </MemoryRouter>,
    );

    act(() => {
      setAssistantSnapshot({
        ...streamingSnapshot,
        messages: [{
          ...streamingSnapshot.messages[0],
          content: '全屏后台已输出，半屏继续同步',
        }],
      });
    });

    await waitFor(() => {
      expect(container.querySelector('.assistant-answer-markdown')).toHaveTextContent('全屏后台已输出，半屏继续同步');
    });
    expect(screen.getByRole('button', { name: '投资助手回复中，暂不可发送' })).toBeDisabled();
  });

  it('automatically sends the initial question after opening when requested', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    sessionStorage.setItem('investmentAssistantSnapshot', JSON.stringify({
      ...initialSnapshot,
      sessionId: 'session-old',
      input: '之前没有发送的问题',
      messages: [{ id: 'old-message', role: 'user', content: '之前的会话内容' }],
    }));
    sessionStorage.setItem('investmentAssistantResumeSessionId', 'session-old');
    mocks.createChatSession.mockResolvedValue({
      id: 'session-auto', title: '会话', pinned: false, createdAt: '', updatedAt: '',
    });
    mocks.streamChatMessage.mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <InvestmentAssistantSheet
          open
          onClose={vi.fn()}
          initialInput="半导体行业怎么看"
          autoSendInitialInput
          startNewSession
          scopeStorageKey="investmentAssistantSearchScopeSelection"
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mocks.streamChatMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: 'session-auto',
          question: '半导体行业怎么看',
        }),
        expect.any(Function),
        expect.any(AbortSignal),
      );
    });
    expect(screen.getByText('半导体行业怎么看')).toBeInTheDocument();
    expect(screen.queryByText('之前的会话内容')).not.toBeInTheDocument();
    expect(mocks.getChatMessages).not.toHaveBeenCalled();
    expect(mocks.createChatSession).toHaveBeenCalledWith('投资助手对话');
    expect(mocks.endChatSession).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('session-old');
    expect(JSON.parse(sessionStorage.getItem('investmentAssistantSnapshot') ?? '{}')).toMatchObject({
      sessionId: 'session-old',
    });
  });

  it('blocks iOS touch scrolling from reaching the page behind the half sheet', () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockResolvedValue({
      id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '',
    });

    const { container } = render(
      <MemoryRouter>
        <InvestmentAssistantSheet open onClose={vi.fn()} />
      </MemoryRouter>,
    );

    const overlay = container.querySelector<HTMLElement>('.investment-assistant-overlay');
    expect(overlay).not.toBeNull();

    fireEvent.touchStart(overlay!, { touches: [{ clientY: 240 }] });
    const backgroundMove = new Event('touchmove', { bubbles: true, cancelable: true });
    Object.defineProperty(backgroundMove, 'touches', { value: [{ clientY: 180 }] });
    overlay!.dispatchEvent(backgroundMove);

    expect(backgroundMove.defaultPrevented).toBe(true);
  });

  it('keeps assistant content scrollable but stops scroll chaining at its edges', () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockResolvedValue({
      id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '',
    });

    const { container } = render(
      <MemoryRouter>
        <InvestmentAssistantSheet open onClose={vi.fn()} />
      </MemoryRouter>,
    );

    const body = container.querySelector<HTMLElement>('.investment-assistant-body');
    expect(body).not.toBeNull();
    body!.style.overflowY = 'auto';
    Object.defineProperties(body!, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 900 },
    });

    body!.scrollTop = 100;
    fireEvent.touchStart(body!, { touches: [{ clientY: 240 }] });
    const contentMove = new Event('touchmove', { bubbles: true, cancelable: true });
    Object.defineProperty(contentMove, 'touches', { value: [{ clientY: 180 }] });
    body!.dispatchEvent(contentMove);
    expect(contentMove.defaultPrevented).toBe(false);

    body!.scrollTop = 0;
    fireEvent.touchStart(body!, { touches: [{ clientY: 180 }] });
    const edgeMove = new Event('touchmove', { bubbles: true, cancelable: true });
    Object.defineProperty(edgeMove, 'touches', { value: [{ clientY: 240 }] });
    body!.dispatchEvent(edgeMove);
    expect(edgeMove.defaultPrevented).toBe(true);
  });

  it('keeps the input editable while a reply is streaming but prevents another send', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, _onEvent: unknown, signal: AbortSignal) => (
      new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      })
    ));

    const user = userEvent.setup();
    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    const input = screen.getByPlaceholderText('投资问题尽管问我');
    await user.type(input, '第一个问题');
    await user.click(screen.getByRole('button', { name: '发送问题' }));

    const streamingInput = await screen.findByPlaceholderText('可继续输入，回答完成后发送');
    expect(streamingInput).toBeEnabled();
    await user.type(streamingInput, '第二个问题');
    expect(streamingInput).toHaveValue('第二个问题');
    expect(screen.getByRole('button', { name: '投资助手回复中，暂不可发送' })).toBeDisabled();

    await user.type(streamingInput, '{enter}');
    expect(mocks.streamChatMessage).toHaveBeenCalledTimes(1);
  });

  it('shows added, updated, and deleted memory items beside the assistant avatar', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation(async (_input: unknown, onEvent: (event: unknown) => void) => {
      onEvent({
        event: 'memory',
        data: {
          profileVersion: 3,
          changes: [
            { operation: 'add', category: 'long_term_interest', content: '长期关注机器人' },
            {
              operation: 'update',
              category: 'response_preference',
              previousContent: '回答简洁',
              content: '回答简洁，先给结论',
            },
            { operation: 'delete', category: 'current_goal', content: '本月整理持仓' },
          ],
        },
      });
      onEvent({ event: 'delta', data: { delta: '回答', contentType: 'text' } });
      onEvent({
        event: 'done',
        data: {
          message: {
            id: 'assistant-memory',
            sessionId: 'session-1',
            role: 'assistant',
            content: '回答',
            metadata: {},
            createdAt: '',
          },
        },
      });
    });

    const user = userEvent.setup();
    const { container } = render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '记住这些变化');
    await user.click(screen.getByRole('button', { name: '发送问题' }));

    expect(await screen.findByText('新增记忆：长期关注机器人')).toBeInTheDocument();
    expect(screen.getByText('更新记忆：回答简洁，先给结论')).toBeInTheDocument();
    expect(screen.queryByText(/回答简洁 →/)).not.toBeInTheDocument();
    expect(screen.getByText('删除记忆：本月整理持仓')).toBeInTheDocument();

    const memoryStatus = screen.getByRole('status', { name: '本轮记忆变更' });
    expect(memoryStatus.parentElement).toHaveClass('investment-assistant-message-meta');
    expect(memoryStatus.parentElement?.querySelector('.investment-assistant-message-avatar')).not.toBeNull();
    expect(memoryStatus).toHaveClass('is-revealing');
    await waitFor(() => expect(
      screen.getByRole('status', { name: '本轮记忆变更' }),
    ).not.toHaveClass('is-revealing'));
    expect(container.querySelector('.investment-assistant-memory-change.add')).not.toBeNull();
    expect(container.querySelector('.investment-assistant-memory-change.update')).not.toBeNull();
    expect(container.querySelector('.investment-assistant-memory-change.delete')).not.toBeNull();
  });

  it('waits for streaming to finish before rendering topic suggestion cards', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    let finishStream: (() => void) | undefined;
    const streamFinished = new Promise<void>((resolve) => {
      finishStream = resolve;
    });
    mocks.streamChatMessage.mockImplementation(async (_input: unknown, onEvent: (event: unknown) => void) => {
      const topics = [{ topicId: 'topic-robot', name: '机器人专题', tags: ['机器人', '人形机器人'] }];
      onEvent({ event: 'delta', data: { delta: '回答正文', contentType: 'text' } });
      onEvent({ event: 'topic_suggestions', data: { topics } });
      await streamFinished;
      onEvent({
        event: 'done',
        data: {
          message: {
            id: 'assistant-topic-suggestion',
            sessionId: 'session-1',
            role: 'assistant',
            content: '回答正文',
            metadata: { topicSuggestions: topics },
            createdAt: '',
          },
        },
      });
    });
    const onOpenTopic = vi.fn();
    const onOpenTopicNotes = vi.fn();
    const user = userEvent.setup();

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        onOpenTopic={onOpenTopic}
        onOpenTopicNotes={onOpenTopicNotes}
        header={<div>投资助手</div>}
      />,
    );

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '机器人行业怎么看');
    await user.click(screen.getByRole('button', { name: '发送问题' }));

    await waitFor(() => expect(mocks.streamChatMessage).toHaveBeenCalledOnce());
    expect(screen.queryByRole('button', { name: '进入专题：机器人专题' })).not.toBeInTheDocument();
    await act(async () => finishStream?.());

    const card = await screen.findByRole('button', { name: '进入专题：机器人专题' });
    expect(card).toHaveTextContent('机器人专题');
    expect(card).toHaveTextContent('人形机器人');
    await user.click(card);
    expect(onOpenTopicNotes).toHaveBeenCalledWith('topic-robot', expect.objectContaining({ sessionId: 'session-1' }));
    expect(onOpenTopic).not.toHaveBeenCalled();
  });

  it('restores topic suggestion cards from historical message metadata', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-history', title: '历史会话', topicId: null, pinned: false, createdAt: '', updatedAt: '' },
      items: [{
        id: 'assistant-history-topic',
        sessionId: 'session-history',
        role: 'assistant',
        content: '历史回答',
        metadata: {
          citations: [],
          topicSuggestions: [{ topicId: 'topic-chip', name: '半导体专题', tags: ['半导体'] }],
        },
        createdAt: '',
      }],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        resumeSessionId="session-history"
        header={<div>投资助手</div>}
      />,
    );

    expect(await screen.findByRole('button', { name: '进入专题：半导体专题' })).toBeInTheDocument();
  });

  it('does not render topic suggestion cards in topic research conversations', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'topic-session', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [{
        id: 'assistant-topic-history',
        sessionId: 'topic-session',
        role: 'assistant',
        content: '专题历史回答',
        metadata: {
          citations: [],
          topicSuggestions: [{ topicId: 'topic-chip', name: '半导体专题', tags: ['半导体'] }],
        },
        createdAt: '',
      }],
    });

    render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        resumeSessionId="topic-session"
        header={<div>专题研究</div>}
      />,
    );

    expect(await screen.findByText('专题历史回答')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '进入专题：半导体专题' })).not.toBeInTheDocument();
  });

  it('restores persisted thinking content from a historical session', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createNoteFromAssistantAnswer.mockResolvedValue({ id: 'saved-history-note' });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-history', title: '历史会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [{
        id: 'assistant-history',
        sessionId: 'session-history',
        role: 'assistant',
        content: '历史回答',
        metadata: {
          citations: [{
            noteId: 'thinking-note',
            title: '思考引用笔记',
            label: '[1]',
            chunks: [{
              chunkIndex: 0,
              anchorId: 'thinking-chunk',
              label: '[1-1]',
              content: '思考阶段引用的笔记片段。',
            }],
          }],
          deepThink: true,
          thinkingContent: '**历史思考内容**。整篇依据 [1]\n\n片段依据 [1-1]\n\n历史讨论 [C1]',
          thinkingDurationMs: 8_000,
          chatArchiveReferences: [{
            label: '[C1]',
            topicId: 'thinking-topic',
            topicTitle: '思考阶段历史讨论',
            sessionId: 'thinking-session',
            sessionTitle: '历史思考会话',
            roundIds: ['thinking-round'],
            startedAt: '2026-07-01T10:00:00',
            endedAt: '2026-07-01T10:05:00',
          }],
          savedNoteId: 'saved-history-note',
          memoryExtraction: {
            status: 'updated',
            changes: [{
              operation: 'add',
              category: 'analysis_preference',
              content: '优先说明核心依据',
            }],
          },
        },
        createdAt: '',
      }],
    });

    const user = userEvent.setup();
    render(
      <InvestmentAssistantPanel
        active
        resumeSessionId="session-history"
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        header={<div>投资助手</div>}
      />,
    );

    const thinkingButton = await screen.findByRole('button', { name: /已思考.*用时 8 秒.*查看思考/ });
    await user.click(thinkingButton);

    expect(screen.getByText('历史思考内容')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '查看引用：思考引用笔记' })).toHaveLength(2);
    expect(screen.getByRole('button', { name: '查看历史会话引用：思考阶段历史讨论' })).toBeInTheDocument();
    expect(screen.queryByText('[1]')).not.toBeInTheDocument();
    expect(screen.queryByText('[1-1]')).not.toBeInTheDocument();
    expect(screen.queryByText('[C1]')).not.toBeInTheDocument();
    const savedButton = screen.getByRole('button', { name: '笔记已保存' });
    expect(savedButton).toBeDisabled();
    expect(screen.getByText('已保存')).toBeInTheDocument();
    expect(screen.getByText('新增记忆：优先说明核心依据')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '本轮记忆变更' })).not.toHaveClass('is-revealing');
    expect(mocks.createNoteFromAssistantAnswer).not.toHaveBeenCalled();
  });

  it('streams multi-view synthesis thinking before revealing the final answer', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const user = userEvent.setup();
    const { container } = render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        initialSnapshot={initialSnapshot}
        header={<div>专题研究</div>}
      />,
    );

    await user.click(screen.getByRole('button', { name: '深度思考' }));
    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '测试最终综合思考');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(emitStreamEvent).toBeDefined());

    const thinkingContent = '先汇总各视角证据，再检查分歧和风险边界。';
    act(() => {
      emitStreamEvent?.({
        event: 'role_plan',
        data: {
          mode: 'multi_role',
          selectedRoles: [{
            roleId: 'research_analyst',
            displayName: '投研分析师',
            description: '整理投资逻辑',
            iconKey: 'research',
          }, {
            roleId: 'risk_reviewer',
            displayName: '风险审查官',
            description: '检查主要风险',
            iconKey: 'risk',
          }],
        },
      });
      emitStreamEvent?.({ event: 'role_start', data: { roleId: 'research_analyst' } });
      emitStreamEvent?.({ event: 'role_start', data: { roleId: 'risk_reviewer' } });
      emitStreamEvent?.({ event: 'role_done', data: { roleId: 'research_analyst' } });
      emitStreamEvent?.({ event: 'role_done', data: { roleId: 'risk_reviewer' } });
      emitStreamEvent?.({ event: 'synthesis_start', data: {} });
      emitStreamEvent?.({
        event: 'delta',
        data: { delta: thinkingContent, contentType: 'thinking', index: 0 },
      });
      emitStreamEvent?.({ event: 'synthesis_delta', data: { content: '最终回答开始输出。' } });
    });

    const thinkingBody = container.querySelector('.investment-assistant-thinking-panel-body');
    await waitFor(() => expect(thinkingBody?.textContent?.length).toBeGreaterThan(0));
    expect(thinkingBody).not.toHaveTextContent(thinkingContent);
    expect(screen.queryByText('最终回答开始输出。')).not.toBeInTheDocument();
    expect(screen.getByText('综合各视角并深度思考中')).toBeInTheDocument();

    await waitFor(() => expect(thinkingBody).toHaveTextContent(thinkingContent), { timeout: 3_000 });
    expect(await screen.findByText('最终回答开始输出。', {}, { timeout: 3_000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /已思考.*收起/ })).toBeInTheDocument();

    const roleSection = container.querySelector('.topic-role-section');
    const thinkingPanel = container.querySelector('.investment-assistant-thinking-panel');
    const finalAnswer = container.querySelector('.assistant-answer-markdown');
    expect(roleSection).not.toBeNull();
    expect(thinkingPanel).not.toBeNull();
    expect(finalAnswer).not.toBeNull();
    expect(roleSection?.compareDocumentPosition(thinkingPanel as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(thinkingPanel?.compareDocumentPosition(finalAnswer as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('does not show an empty thinking panel when synthesis starts answering without thinking output', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const user = userEvent.setup();
    const { container } = render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        initialSnapshot={initialSnapshot}
        header={<div>专题研究</div>}
      />,
    );

    await user.click(screen.getByRole('button', { name: '深度思考' }));
    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '测试无思考输出');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(emitStreamEvent).toBeDefined());

    act(() => {
      emitStreamEvent?.({
        event: 'role_plan',
        data: {
          mode: 'multi_role',
          selectedRoles: [{
            roleId: 'research_analyst',
            displayName: '投研分析师',
            description: '整理投资逻辑',
            iconKey: 'research',
          }],
        },
      });
      emitStreamEvent?.({ event: 'role_start', data: { roleId: 'research_analyst' } });
      emitStreamEvent?.({ event: 'role_done', data: { roleId: 'research_analyst' } });
      emitStreamEvent?.({ event: 'synthesis_start', data: {} });
      emitStreamEvent?.({ event: 'synthesis_delta', data: { content: '供应方直接返回最终答案。' } });
    });

    expect(await screen.findByText('供应方直接返回最终答案。', {}, { timeout: 3_000 })).toBeInTheDocument();
    expect(container.querySelector('.investment-assistant-thinking-panel')).toBeNull();
    expect(screen.queryByText('投资助手正在展开推理...')).not.toBeInTheDocument();
  });

  it('saves a completed assistant answer as a text note without changing its body', async () => {
    const answer = '## 市场观察\n\n正文保持 **不变**。';
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '投资助手会话', topicId: null, pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.createNoteFromAssistantAnswer.mockResolvedValue({ id: 'note-saved' });

    const user = userEvent.setup();
    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'assistant-answer',
            role: 'assistant',
            content: answer,
            progressStatus: '回答已完成',
          }],
        }}
        header={<div>投资助手</div>}
      />,
    );

    await user.click(screen.getByRole('button', { name: '保存笔记' }));

    expect(mocks.createNoteFromAssistantAnswer).toHaveBeenCalledWith('assistant-answer');
    expect(await screen.findByRole('button', { name: '笔记已保存' })).toBeDisabled();
    expect(screen.getByRole('dialog', { name: '保存成功' })).toBeInTheDocument();
    expect(screen.getByText('已成功保存笔记，点击可查阅')).toBeInTheDocument();
    const reviewLink = screen.getByRole('link', { name: '查阅笔记' });
    expect(reviewLink).toHaveAttribute('href', '/notes/note-saved?from=assistant');
    await user.click(reviewLink);
    expect(JSON.parse(sessionStorage.getItem('investmentAssistantSnapshot') ?? '{}')).toMatchObject({
      sessionId: 'session-1',
      messages: [expect.objectContaining({ id: 'assistant-answer', savedNoteId: 'note-saved' })],
    });
    expect(sessionStorage.getItem('investmentAssistantReturnToChat')).toBe('1');
  });

  it('does not publish a topic answer into the general assistant state after saving it', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.createNoteFromAssistantAnswer.mockResolvedValue({ id: 'topic-note-saved' });

    const user = userEvent.setup();
    render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'topic-answer',
            role: 'assistant',
            content: '专题研究回答',
            progressStatus: '回答已完成',
            topicAnalysisMode: 'multi_role',
          }],
        }}
        header={<div>专题研究</div>}
      />,
    );

    await user.click(screen.getByRole('button', { name: '保存笔记' }));
    await user.click(await screen.findByRole('link', { name: '查阅笔记' }));

    expect(sessionStorage.getItem('investmentAssistantSnapshot')).toBeNull();
    expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBeNull();
    expect(sessionStorage.getItem('investmentAssistantReturnToChat')).toBeNull();
  });

  it('wraps long questions and caps the composer at three scrollable lines', () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    const input = screen.getByPlaceholderText('投资问题尽管问我');
    expect(input.tagName).toBe('TEXTAREA');
    Object.defineProperty(input, 'scrollHeight', { configurable: true, value: 96 });

    fireEvent.change(input, { target: { value: '这是一段会自动换行并超过三行的投资问题'.repeat(8) } });

    expect(input).toHaveStyle({ height: '72px', overflowY: 'auto' });
  });

  it('removes filter dimensions individually from the condition chips', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          scopeSelection: {
            ...initialSnapshot.scopeSelection,
            mode: 'filter',
            title: 'A股市场',
            tags: ['市场', '宏观'],
            datePreset: '7d',
          },
        }}
        header={<div>投资助手</div>}
      />,
    );

    expect(screen.getByRole('button', { name: '条件筛选（3）' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '删除标签筛选条件' }));
    expect(screen.getByRole('button', { name: '条件筛选（2）' })).toBeInTheDocument();
    expect(screen.queryByText('标签：市场、宏观')).not.toBeInTheDocument();
    expect(screen.getByText('标题：A股市场')).toBeInTheDocument();
    expect(screen.getByText('时间：近7天')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '删除时间筛选条件' }));
    expect(screen.getByRole('button', { name: '条件筛选（1）' })).toBeInTheDocument();
    expect(screen.queryByText('时间：近7天')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '删除标题筛选条件' }));
    expect(screen.queryByRole('button', { name: /条件筛选/ })).not.toBeInTheDocument();

    const storedSelection = JSON.parse(sessionStorage.getItem(INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY) ?? '{}');
    expect(storedSelection).toMatchObject({
      mode: 'filter',
      tags: [],
      datePreset: 'any',
    });
    expect(storedSelection.title).toBeUndefined();
  });

  it('renders answer actions, records feedback, copies, and opens note sources', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [
            { id: 'question-1', role: 'user', content: '半导体景气度怎么看？' },
            {
              id: 'answer-1',
              role: 'assistant',
              content: '结合笔记，景气度仍需观察。',
              progressStatus: '回答已完成',
              progressExpanded: true,
              progressNodes: [{ key: 'retrieval', label: '已找到 1 篇笔记', action: 'openRecall' }],
              citations: [{
                noteId: 'note-1',
                title: '半导体跟踪',
                label: '[1]',
                preview: '景气度跟踪内容',
                chunks: [],
              }],
              chatArchiveReferences: [{
                label: '[C1]',
                topicId: 'topic-history',
                topicTitle: '半导体历史讨论',
                topicSummary: '此前关于景气度的讨论。',
                sessionId: 'session-history',
                sessionTitle: '历史会话',
                roundIds: ['question-history'],
                startedAt: '2026-07-01T10:00:00+08:00',
                endedAt: '2026-07-01T10:05:00+08:00',
              }],
            },
          ],
        }}
        header={<div>投资助手</div>}
      />,
    );

    expect(screen.getByText('已找到 1 篇笔记').closest('button')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '复制回答' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('结合笔记，景气度仍需观察。'));
    expect(screen.getByRole('button', { name: '已复制回答' })).toBeInTheDocument();

    const likeButton = screen.getByRole('button', { name: '点赞回答' });
    const dislikeButton = screen.getByRole('button', { name: '点踩回答' });
    fireEvent.click(likeButton);
    expect(likeButton).toHaveAttribute('aria-pressed', 'true');
    expect(likeButton).toHaveClass('selected');
    expect(likeButton.querySelector('svg')).toHaveAttribute('fill', 'currentColor');
    fireEvent.click(dislikeButton);
    expect(likeButton).toHaveAttribute('aria-pressed', 'false');
    expect(likeButton).not.toHaveClass('selected');
    expect(dislikeButton).toHaveAttribute('aria-pressed', 'true');
    expect(dislikeButton).toHaveClass('selected');
    expect(dislikeButton.querySelector('svg')).toHaveAttribute('fill', 'currentColor');

    fireEvent.click(screen.getByRole('button', { name: '来源，共 2 项' }));
    expect(screen.getByRole('dialog', { name: '来源' })).toBeInTheDocument();
    const noteSources = screen.getByRole('button', { name: /^笔记/ });
    const archiveSources = screen.getByRole('button', { name: /^历史会话/ });
    expect(noteSources).toHaveAttribute('aria-expanded', 'false');
    expect(archiveSources).toHaveAttribute('aria-expanded', 'false');
    expect(noteSources).toBeEnabled();
    expect(archiveSources).toBeEnabled();
    expect(screen.queryByRole('button', { name: /半导体跟踪/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /半导体历史讨论/ })).not.toBeInTheDocument();

    fireEvent.click(noteSources);
    expect(screen.getByRole('button', { name: /半导体跟踪/ })).toBeInTheDocument();
    fireEvent.click(archiveSources);
    expect(screen.getByRole('button', { name: /半导体历史讨论/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(screen.queryByRole('button', { name: '重新回答这个问题' })).not.toBeInTheDocument();
  });

  it('shows whole-note or chunk recall kind and each note updated time', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.fetchNote.mockResolvedValue({
      id: 'note-2',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '片段测试笔记',
      tags: [],
      contentMarkdown: '第一段内容。\n\n中间内容。\n\n第二段内容。',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2020-07-10T10:11:12+08:00',
      updatedAt: '2020-07-10T10:11:12+08:00',
      summary: '',
      audioLength: null,
      chunks: [
        { id: 'chunk-1', chunkIndex: 0, anchorId: 'anchor-1', startOffset: 0, endOffset: 6, content: '第一段内容。' },
        { id: 'chunk-2', chunkIndex: 2, anchorId: 'anchor-2', startOffset: 15, endOffset: 21, content: '第二段内容。' },
      ],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'assistant-1',
            role: 'assistant',
            content: '回答',
            progressStatus: '回答已完成',
            progressNodes: [{ key: 'retrieval', label: '已找到 2 篇笔记', action: 'openRecall' }],
            progressExpanded: true,
            citations: [
              {
                noteId: 'note-1',
                title: '整篇测试笔记',
                updatedAt: '2020-07-09T10:11:12+08:00',
                label: '[1]',
                preview: '### 这是**整篇测试笔记**的开头内容。',
                chunks: [],
              },
              {
                noteId: 'note-2',
                title: '片段测试笔记',
                updatedAt: '2020-07-10T10:11:12+08:00',
                label: '[2]',
                chunks: [
                  { chunkIndex: 0, anchorId: 'anchor-1', label: '[2-1]', content: '第一段内容。' },
                  { chunkIndex: 2, anchorId: 'anchor-2', label: '[2-2]', content: '第二段内容。' },
                ],
              },
            ],
          }],
        }}
        header={<div>投资助手</div>}
      />,
    );

    expect(screen.getByText('已找到 2 篇笔记').closest('button')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '来源，共 2 项' }));
    expect(screen.queryByRole('button', { name: /^历史会话/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^笔记/ }));

    expect(screen.getByRole('button', { name: /整篇测试笔记/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /片段测试笔记/ })).toBeInTheDocument();
    expect(screen.getByText('这是整篇测试笔记的开头内容。')).toBeInTheDocument();
    expect(screen.queryByText('暂无片段预览')).not.toBeInTheDocument();
    expect(screen.getByText('整篇笔记相关')).toBeInTheDocument();
    expect(screen.getByText('有2个片段相关')).toBeInTheDocument();
    expect(screen.getByText('7月9日更新')).toBeInTheDocument();
    expect(screen.getByText('7月10日更新')).toBeInTheDocument();

    const elementScrollTo = vi.mocked(HTMLElement.prototype.scrollTo);
    elementScrollTo.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /片段测试笔记/ }));

    await waitFor(() => {
      expect(document.querySelectorAll('.investment-assistant-recall-detail .chunk-highlight')).toHaveLength(2);
    });
    await waitFor(() => {
      const smoothScrollIndex = elementScrollTo.mock.calls.findIndex(([options]) => (
        typeof options === 'object' && options?.behavior === 'smooth'
      ));
      expect(smoothScrollIndex).toBeGreaterThanOrEqual(0);
      expect(elementScrollTo.mock.instances[smoothScrollIndex]).toHaveClass('investment-assistant-recall-body');
    });

    fireEvent.click(screen.getByRole('button', { name: '返回来源' }));

    expect(screen.getByRole('button', { name: /整篇测试笔记/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /片段测试笔记/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '返回来源' })).not.toBeInTheDocument();
  });

  it.each([
    { surface: '投资助手', topicId: undefined, scopeStorageKey: INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY },
    { surface: '专题研究', topicId: 'topic-semiconductor', scopeStorageKey: 'researchTopicScope:topic-semiconductor' },
  ])('merges adjacent note icons and opens their note list in $surface', async ({ surface, topicId, scopeStorageKey }) => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.fetchNote.mockResolvedValue({
      id: 'note-demand',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '需求侧跟踪',
      tags: ['半导体'],
      contentMarkdown: '需求侧近期变化。',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-01T10:00:00+08:00',
      updatedAt: '2026-07-01T10:00:00+08:00',
      summary: '',
      audioLength: null,
      chunks: [],
    });

    render(
      <InvestmentAssistantPanel
        active
        topicId={topicId}
        topicTags={topicId ? ['半导体'] : undefined}
        scopeStorageKey={scopeStorageKey}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'topic-answer-with-grouped-citations',
            role: 'assistant',
            content: '需求与供给判断由两篇笔记共同支持。[1][2]',
            progressStatus: '回答已完成',
            citations: [
              {
                noteId: 'note-demand',
                title: '需求侧跟踪',
                label: '[1]',
                preview: '需求侧近期变化。',
                chunks: [],
              },
              {
                noteId: 'note-supply',
                title: '供给侧跟踪',
                label: '[2]',
                preview: '供给侧近期变化。',
                chunks: [],
              },
            ],
          }],
        }}
        header={<div>{surface}</div>}
      />,
    );

    expect(screen.queryByRole('button', { name: '查看引用：需求侧跟踪' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '查看引用：供给侧跟踪' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看 2 篇笔记引用' }));

    expect(screen.getByRole('dialog', { name: '笔记' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '来源' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /需求侧跟踪/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /供给侧跟踪/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /需求侧跟踪/ }));
    expect(await screen.findByRole('dialog', { name: '笔记详情' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '来源' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '返回笔记' })).toBeInTheDocument();
    expect(mocks.fetchNote).toHaveBeenCalledWith('note-demand');

    fireEvent.click(screen.getByRole('button', { name: '返回笔记' }));
    expect(screen.getByRole('dialog', { name: '笔记' })).toBeInTheDocument();
  });

  it('opens a single note directly and jumps to its first cited chunk', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.fetchNote.mockResolvedValue({
      id: 'note-cycle',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '信用周期跟踪',
      tags: [],
      contentMarkdown: '信用扩张正在形成。\n\n融资需求仍需观察。',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-01T10:00:00+08:00',
      updatedAt: '2026-07-01T10:00:00+08:00',
      summary: '',
      audioLength: null,
      chunks: [
        { id: 'chunk-cycle-1', chunkIndex: 0, anchorId: 'cycle-1', startOffset: 0, endOffset: 9, content: '信用扩张正在形成。' },
        { id: 'chunk-cycle-2', chunkIndex: 1, anchorId: 'cycle-2', startOffset: 11, endOffset: 21, content: '融资需求仍需观察。' },
      ],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'answer-with-grouped-chunks',
            role: 'assistant',
            content: '信用周期判断由这篇笔记支持。[1]',
            progressStatus: '回答已完成',
            citations: [{
              noteId: 'note-cycle',
              title: '信用周期跟踪',
              label: '[1]',
              chunks: [
                { chunkIndex: 0, anchorId: 'cycle-1', label: '[1-1]', content: '信用扩张正在形成。' },
                { chunkIndex: 1, anchorId: 'cycle-2', label: '[1-2]', content: '融资需求仍需观察。' },
              ],
            }],
          }],
        }}
        header={<div>投资助手</div>}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '查看引用：信用周期跟踪' }));
    expect(await screen.findByRole('dialog', { name: '笔记详情' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '笔记' })).not.toBeInTheDocument();
    await waitFor(() => {
      const highlighted = document.querySelectorAll('.investment-assistant-recall-detail .chunk-highlight');
      expect(highlighted).toHaveLength(1);
      expect(highlighted[0]).toHaveTextContent('信用扩张正在形成。');
    });
  });

  it.each([
    { surface: '投资助手', topicId: undefined, scopeStorageKey: INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY },
    { surface: '专题研究', topicId: 'topic-credit', scopeStorageKey: 'researchTopicScope:topic-credit' },
  ])('merges adjacent historical-session icons and opens their composition in $surface', async ({ surface, topicId, scopeStorageKey }) => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: {
        id: 'session-credit',
        title: '信用周期跟踪会话',
        pinned: false,
        createdAt: '2026-07-01T09:00:00+08:00',
        updatedAt: '2026-07-01T10:10:00+08:00',
      },
      items: [
        { id: 'query-credit', sessionId: 'session-credit', role: 'user', content: '信用扩张到哪一步？', metadata: {}, createdAt: '' },
        { id: 'answer-credit', sessionId: 'session-credit', role: 'assistant', content: '信用扩张正在形成。', metadata: {}, createdAt: '' },
        { id: 'query-risk', sessionId: 'session-credit', role: 'user', content: '风险点是什么？', metadata: {}, createdAt: '' },
        { id: 'answer-risk', sessionId: 'session-credit', role: 'assistant', content: '继续关注融资需求。', metadata: {}, createdAt: '' },
      ],
    });

    render(
      <InvestmentAssistantPanel
        active
        topicId={topicId}
        topicTags={topicId ? ['信用周期'] : undefined}
        scopeStorageKey={scopeStorageKey}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: `assistant-archive-group-${surface}`,
            role: 'assistant',
            content: '信用周期正在形成。[C1][C2][C3]',
            progressStatus: '回答已完成',
            chatArchiveReferences: [
              {
                label: '[C1]',
                topicId: 'topic-credit-expansion',
                topicTitle: '信用扩张',
                sessionId: 'session-credit',
                sessionTitle: '信用周期跟踪会话',
                roundIds: ['query-credit'],
                startedAt: '2026-07-01T10:00:00+08:00',
                endedAt: '2026-07-01T10:05:00+08:00',
              },
              {
                label: '[C2]',
                topicId: 'topic-credit-risk',
                topicTitle: '信用风险',
                sessionId: 'session-credit',
                sessionTitle: '信用周期跟踪会话',
                roundIds: ['query-risk'],
                startedAt: '2026-07-01T10:06:00+08:00',
                endedAt: '2026-07-01T10:10:00+08:00',
              },
              {
                label: '[C3]',
                topicId: 'topic-allocation',
                topicTitle: '资产配置影响',
                sessionId: 'session-allocation',
                sessionTitle: '资产配置会话',
                roundIds: ['query-allocation'],
                startedAt: '2026-07-02T10:00:00+08:00',
                endedAt: '2026-07-02T10:05:00+08:00',
              },
            ],
          }],
        }}
        header={<div>{surface}</div>}
      />,
    );

    expect(screen.queryByRole('button', { name: /查看历史会话引用：/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看 2 个历史会话引用' }));

    expect(screen.getByRole('dialog', { name: '历史会话' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '来源' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /信用周期跟踪会话/ })).toHaveLength(1);
    expect(screen.getByText('引用主题：信用扩张、信用风险')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /资产配置会话/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /信用周期跟踪会话/ }));

    expect(await screen.findByRole('dialog', { name: '历史会话引用' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '来源' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '返回历史会话' })).toBeInTheDocument();
    expect(mocks.getChatMessages).toHaveBeenCalledWith('session-credit', 10_000);
    await waitFor(() => {
      expect(document.querySelectorAll('.investment-assistant-archive-reference-message.is-highlighted')).toHaveLength(4);
    });

    fireEvent.click(screen.getByRole('button', { name: '返回历史会话' }));
    expect(screen.getByRole('dialog', { name: '历史会话' })).toBeInTheDocument();
  });

  it('opens sources when the answer only recalls a historical conversation', () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'assistant-history-only',
            role: 'assistant',
            content: '结合此前讨论回答。',
            progressStatus: '回答已完成',
            chatArchiveReferences: [{
              label: '[C1]',
              topicId: 'topic-history-only',
              topicTitle: '仅历史会话来源',
              sessionId: 'session-history-only',
              sessionTitle: '历史会话',
              roundIds: ['question-history-only'],
              startedAt: '2026-07-01T10:00:00+08:00',
              endedAt: '2026-07-01T10:05:00+08:00',
            }],
          }],
        }}
        header={<div>投资助手</div>}
      />,
    );

    const sourceButton = screen.getByRole('button', { name: '来源，共 1 项' });
    expect(sourceButton).toBeEnabled();
    fireEvent.click(sourceButton);
    expect(screen.queryByRole('button', { name: /^笔记/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^历史会话/ }));
    expect(screen.getByRole('button', { name: /仅历史会话来源/ })).toBeInTheDocument();
  });

  it('keeps related chat topics in sources and jumps to the referenced rounds from there', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: {
        id: 'session-history',
        title: '历史机器人讨论',
        pinned: false,
        createdAt: '2026-07-01T09:00:00+08:00',
        updatedAt: '2026-07-01T10:05:00+08:00',
      },
      items: [
        { id: 'query-1', sessionId: 'session-history', role: 'user', content: '先聊宏观环境', metadata: {}, createdAt: '' },
        { id: 'answer-1', sessionId: 'session-history', role: 'assistant', content: '宏观环境回答', metadata: {}, createdAt: '' },
        { id: 'query-2', sessionId: 'session-history', role: 'user', content: '机器人行业核心变量是什么？', metadata: {}, createdAt: '' },
        {
          id: 'answer-2',
          sessionId: 'session-history',
          role: 'assistant',
          content: '关注需求、成本和国产化率。[1][1-2][C9]',
          metadata: {
            citations: [{
              noteId: 'note-robot',
              title: '机器人产业链笔记',
              label: '[1]',
              chunks: [{
                chunkIndex: 1,
                anchorId: 'robot-demand',
                label: '[1-2]',
                content: '机器人需求、成本和国产化率。',
              }],
            }],
          },
          createdAt: '',
        },
      ],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'assistant-with-chat-archive-progress',
            role: 'assistant',
            content: '结合历史讨论回答。',
            progressStatus: '回答已完成',
            chatArchiveTriggered: true,
            chatArchiveTopicCount: 2,
            chatArchiveReferences: [
              {
                label: '[C1]',
                topicId: 'topic-robot',
                topicTitle: '机器人行业的核心变量',
                topicSummary: '聚焦需求、成本与国产化率，并持续跟踪量产节奏和产业链验证。',
                sessionId: 'session-history',
                sessionTitle: '历史机器人讨论',
                roundIds: ['query-2'],
                startedAt: '2026-07-01T10:00:00+08:00',
                endedAt: '2026-07-01T10:05:00+08:00',
              },
              {
                label: '[C2]',
                topicId: 'topic-macro',
                topicTitle: '宏观流动性变化',
                topicSummary: '讨论利率和风险偏好的变化。',
                sessionId: 'session-macro',
                sessionTitle: '宏观讨论',
                roundIds: ['query-macro'],
                startedAt: '2026-06-28T09:30:00+08:00',
                endedAt: '2026-06-28T09:45:00+08:00',
              },
            ],
            progressNodes: [{ key: 'chatArchive', label: '已找到 2 轮相关对话主题' }],
            progressExpanded: true,
          }],
        }}
        header={<div>投资助手</div>}
      />,
    );

    expect(screen.getByText('已找到 2 轮相关对话主题').closest('button')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '来源，共 2 项' }));
    fireEvent.click(screen.getByRole('button', { name: /^历史会话/ }));

    const sourceDialog = screen.getByRole('dialog', { name: '来源' });
    expect(sourceDialog).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /机器人行业的核心变量/ })).toBeInTheDocument();
    expect(screen.getByText('聚焦需求、成本与国产化率，并持续跟踪量产节奏和产业链验证。'))
      .toHaveClass('investment-assistant-recall-item-preview');
    expect(screen.getByText(/7\/1.*10:00.*7\/1.*10:05/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^1\. 机器人行业的核心变量/ }));

    expect(screen.queryByRole('dialog', { name: '来源' })).not.toBeInTheDocument();
    const archiveDialog = await screen.findByRole('dialog', { name: '历史会话引用' });
    expect(archiveDialog).toBe(sourceDialog);
    expect(document.querySelector('.investment-assistant-archive-reference-topic-label > span')).toBeNull();
    expect(screen.getByRole('button', { name: '返回来源' })).toBeInTheDocument();
    expect(mocks.getChatMessages).toHaveBeenCalledWith('session-history', 10_000);
    await waitFor(() => {
      const highlighted = document.querySelectorAll('.investment-assistant-archive-reference-message.is-highlighted');
      expect(highlighted).toHaveLength(2);
      expect(highlighted[0]).toHaveTextContent('机器人行业核心变量是什么？');
      expect(highlighted[1]).toHaveTextContent('关注需求、成本和国产化率。');
    });
    expect(screen.queryByRole('link', { name: '查看引用：机器人产业链笔记' })).not.toBeInTheDocument();
    expect(screen.queryByText('[1]')).not.toBeInTheDocument();
    expect(screen.queryByText('[1-2]')).not.toBeInTheDocument();
    expect(screen.queryByText('[C9]')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '返回来源' }));

    expect(screen.queryByRole('dialog', { name: '历史会话引用' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '来源' })).toBe(sourceDialog);
    expect(screen.getByRole('button', { name: /^历史会话/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens a cited historical session, locates its topic, and highlights the referenced rounds', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: {
        id: 'session-history',
        title: '历史机器人讨论',
        pinned: false,
        createdAt: '2026-07-01T09:00:00',
        updatedAt: '2026-07-01T10:05:00',
      },
      items: [
        { id: 'query-1', sessionId: 'session-history', role: 'user', content: '先聊宏观环境', metadata: {}, createdAt: '' },
        { id: 'answer-1', sessionId: 'session-history', role: 'assistant', content: '宏观环境回答', metadata: {}, createdAt: '' },
        { id: 'query-2', sessionId: 'session-history', role: 'user', content: '机器人行业核心变量是什么？', metadata: {}, createdAt: '' },
        { id: 'answer-2', sessionId: 'session-history', role: 'assistant', content: '关注需求、成本和国产化率。', metadata: {}, createdAt: '' },
      ],
    });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'assistant-with-archive-reference',
            role: 'assistant',
            content: '我们之前讨论过这三个变量。[C1]',
            progressStatus: '回答已完成',
            chatArchiveReferences: [{
              label: '[C1]',
              topicId: 'topic-robot',
              topicTitle: '机器人行业的核心变量',
              topicSummary: '聚焦需求、成本与国产化率。',
              sessionId: 'session-history',
              sessionTitle: '历史机器人讨论',
              roundIds: ['query-2'],
              startedAt: '2026-07-01T10:00:00',
              endedAt: '2026-07-01T10:05:00',
            }],
          }],
        }}
        header={<div>投资助手</div>}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '查看历史会话引用：机器人行业的核心变量' }));

    expect(await screen.findByRole('dialog', { name: '历史会话引用' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '来源' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '返回来源' })).not.toBeInTheDocument();
    expect(screen.queryByText('历史机器人讨论')).not.toBeInTheDocument();
    await waitFor(() => {
      const highlighted = document.querySelectorAll('.investment-assistant-archive-reference-message.is-highlighted');
      expect(highlighted).toHaveLength(2);
      expect(highlighted[0]).toHaveTextContent('机器人行业核心变量是什么？');
      expect(highlighted[1]).toHaveTextContent('关注需求、成本和国产化率。');
    });
    expect(document.querySelector('.investment-assistant-archive-reference-message:not(.is-highlighted)')).toHaveTextContent('先聊宏观环境');
  });

  it('parses inline-code note and chat citations inside topic role cards', () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'assistant-topic-roles',
            role: 'assistant',
            content: '',
            progressStatus: '回答已完成',
            topicAnalysisMode: 'multi_role',
            topicRoleCards: [{
              roleId: 'risk_reviewer',
              displayName: '风险审查官',
              description: '识别风险与资料缺口',
              status: 'done',
              content: '估值存在重估风险 `[1-1]`，历史讨论见 `[C1]`。',
              outputTokens: 669,
            }],
            citations: [{
              noteId: 'note-risk',
              title: '风险分析笔记',
              label: '[1]',
              chunks: [{
                chunkIndex: 0,
                anchorId: 'risk-anchor',
                label: '[1-1]',
                content: '高估值可能触发系统性重估。',
              }],
            }],
            chatArchiveReferences: [{
              label: '[C1]',
              topicId: 'topic-risk',
              topicTitle: '历史风险讨论',
              sessionId: 'session-risk',
              sessionTitle: '风险会话',
              roundIds: ['query-risk'],
              startedAt: '2026-07-01T10:00:00',
              endedAt: '2026-07-01T10:05:00',
            }],
          }],
        }}
        header={<div>投资助手</div>}
      />,
    );

    expect(screen.getByRole('button', { name: '查看引用：风险分析笔记' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看历史会话引用：历史风险讨论' })).toBeInTheDocument();
    const roleGroup = screen.getByRole('button', { name: '收起多角色分析' });
    expect(roleGroup).toHaveTextContent('多角色分析1/1角色已完成');
    expect(roleGroup).not.toHaveTextContent('全部完成');
    expect(roleGroup.querySelector('.topic-role-group-icon')).not.toBeInTheDocument();
    const characterCount = screen.getByText('已生成 · 555 字');
    expect(characterCount).toBeInTheDocument();
    expect(characterCount).toHaveClass('is-done');
    expect(characterCount.querySelector('.topic-role-complete-icon svg')).toBeInTheDocument();
    expect(screen.queryByText(/token/i)).not.toBeInTheDocument();
    const contentAction = screen.getByText('查看内容', { selector: '.topic-role-card-status' });
    expect(contentAction.querySelector('svg')).not.toBeInTheDocument();
    fireEvent.click(contentAction.closest('summary')!);
    expect(screen.getByText('收起', { selector: '.topic-role-card-status' })).toBeInTheDocument();
    expect(screen.queryByText('已完成', { selector: '.topic-role-card-status' })).not.toBeInTheDocument();
    expect(document.querySelector('.topic-role-card-body .markdown-body')).toHaveClass(
      'assistant-answer-markdown',
      'topic-role-card-markdown',
    );
    expect(screen.queryByText('[1-1]')).not.toBeInTheDocument();
    expect(screen.queryByText('[C1]')).not.toBeInTheDocument();
  });

  it('rounds completed answer and topic role durations to whole seconds', () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'assistant-rounded-durations',
            role: 'assistant',
            content: '回答正文',
            progressStatus: '回答已完成',
            durationMs: 176_400,
            topicAnalysisMode: 'multi_role',
            topicRoleDurationMs: 159_500,
            topicRoleCards: [{
              roleId: 'risk_reviewer',
              displayName: '风险审查官',
              description: '识别风险与资料缺口',
              status: 'done',
              content: '风险分析',
            }],
          }],
        }}
        header={<div>投资助手</div>}
      />,
    );

    expect(document.querySelector('.investment-assistant-rag-progress-summary')).toHaveTextContent('用时 176 秒');
    expect(screen.getByRole('button', { name: '收起多角色分析' })).toHaveTextContent('用时 160 秒');
  });

  it('shows the thought character count while topic roles are running', () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });

    render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'assistant-running-topic-role',
            role: 'assistant',
            content: '',
            topicAnalysisMode: 'multi_role',
            topicRoleCards: [{
              roleId: 'risk_reviewer',
              displayName: '风险审查官',
              description: '识别风险与资料缺口',
              status: 'running',
              phase: 'thinking',
              content: '',
              thinkingTokens: 669,
            }, {
              roleId: 'industry_strategist',
              displayName: '产业策略师',
              description: '分析产业阶段与供需',
              status: 'running',
              phase: 'answering',
              content: '正在生成产业分析。',
              outputTokens: 1200,
            }],
          }],
        }}
        header={<div>投资助手</div>}
      />,
    );

    const thoughtCount = screen.getByText('分析中 · 555 字');
    const answerCount = screen.getByText('生成中 · 996 字');
    expect(thoughtCount).toHaveClass('is-thinking');
    expect(thoughtCount.querySelector('.twemoji--brain')).toBeInTheDocument();
    expect(answerCount).toHaveClass('is-answering');
    expect(answerCount.querySelector('svg.topic-role-generation-sparkle')).toBeInTheDocument();
    expect(answerCount.querySelector('.topic-role-generation-loader')).not.toBeInTheDocument();
    expect(screen.getAllByText('查看内容', { selector: '.topic-role-card-status' })).toHaveLength(2);
    expect(screen.queryByText('思考中', { selector: '.topic-role-card-status' })).not.toBeInTheDocument();
    expect(screen.queryByText('生成中', { selector: '.topic-role-card-status' })).not.toBeInTheDocument();
  });

  it('keeps full-page expansion available while the streamed answer is revealing', async () => {
    const answer = '这是一个需要持续逐字渲染的回答。'.repeat(80);
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockResolvedValue({
      id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '',
    });
    mocks.streamChatMessage.mockImplementation(async (_input: unknown, onEvent: (event: unknown) => void) => {
      onEvent({ event: 'delta', data: { delta: answer, contentType: 'text' } });
      onEvent({
        event: 'done',
        data: {
          message: { id: 'message-1', sessionId: 'session-1', role: 'assistant', content: answer, createdAt: '' },
        },
      });
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <InvestmentAssistantSheet open onClose={vi.fn()} resumeSessionId="session-1" />
      </MemoryRouter>,
    );

    const expandButton = screen.getByRole('button', { name: '打开完整助手页面' });
    expect(expandButton).toBeEnabled();

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '测试流式全屏');
    await user.click(screen.getByRole('button', { name: '发送问题' }));

    const streamingInput = await screen.findByPlaceholderText('可继续输入，回答完成后发送');
    await user.type(streamingInput, '等待回答后发送的第二个问题');
    expect(screen.getByRole('button', { name: '投资助手回复中，暂不可发送' })).toBeDisabled();
    expect(expandButton).toBeEnabled();
    expect(expandButton).not.toHaveAttribute('title');
  });

  it('opens the full assistant page after the streamed answer finishes', async () => {
    const answer = '回答完成';
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockResolvedValue({
      id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '',
    });
    mocks.streamChatMessage.mockImplementation(async (_input: unknown, onEvent: (event: unknown) => void) => {
      onEvent({ event: 'delta', data: { delta: answer, contentType: 'text' } });
      onEvent({
        event: 'done',
        data: {
          message: { id: 'message-1', sessionId: 'session-1', role: 'assistant', content: answer, createdAt: '' },
        },
      });
    });

    const onClose = vi.fn();
    function FullAssistantSurface() {
      const location = useLocation();
      const [open, setOpen] = useState(true);

      return (
        <>
          <InvestmentAssistantSheet
            open={open}
            onClose={() => {
              onClose();
              setOpen(false);
            }}
            resumeSessionId="session-1"
          />
          {location.pathname === '/assistant' && <div>完整助手页面</div>}
        </>
      );
    }

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/notes']}>
        <FullAssistantSurface />
      </MemoryRouter>,
    );

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '测试完成后扩展');
    await user.click(screen.getByRole('button', { name: '发送问题' }));

    const expandButton = screen.getByRole('button', { name: '打开完整助手页面' });
    await waitFor(() => expect(expandButton).toBeEnabled());
    await user.click(expandButton);

    expect(await screen.findByText('完整助手页面')).toBeInTheDocument();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows note and chat archive searches as parallel spinning stages', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const user = userEvent.setup();
    const { container } = render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '结合笔记和历史对话回答');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(emitStreamEvent).toBeDefined());

    act(() => {
      emitStreamEvent?.({ event: 'progress', data: { stage: 'planning' } });
      emitStreamEvent?.({ event: 'progress', data: { stage: 'searching' } });
      emitStreamEvent?.({ event: 'progress', data: { stage: 'chat_archive_searching' } });
    });

    expect((await screen.findAllByText('查找笔记中')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('查找历史对话中')).toBeInTheDocument();
    expect(container.querySelectorAll('.investment-assistant-rag-progress-flow-item.current')).toHaveLength(2);
    expect(container.querySelectorAll('.investment-assistant-rag-progress-flow-spinner')).toHaveLength(2);

    act(() => {
      emitStreamEvent?.({
        event: 'progress',
        data: { stage: 'chat_archive_done', chatArchiveTopicCount: 3 },
      });
    });

    expect(await screen.findByText('已找到 3 轮相关对话主题')).toBeInTheDocument();
    expect(screen.getAllByText('查找笔记中').length).toBeGreaterThanOrEqual(1);
    expect(container.querySelectorAll('.investment-assistant-rag-progress-flow-spinner')).toHaveLength(1);
  });

  it('hides the chat archive progress item when no related topic is found', () => {
    const { container } = render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={{
          ...initialSnapshot,
          messages: [{
            id: 'assistant-archive-empty',
            role: 'assistant',
            content: '没有找到历史对话',
            progressStatus: '回答已完成',
            chatArchiveTriggered: true,
            chatArchiveTopicCount: 0,
            progressNodes: [{ key: 'chatArchive', label: '未找到相关对话主题' }],
            progressExpanded: true,
          }],
        }}
        header={<div>投资助手</div>}
      />,
    );

    expect(screen.queryByText('未找到相关对话主题')).not.toBeInTheDocument();
    expect(container.querySelector('.investment-assistant-rag-progress-flow-item')).toBeNull();
  });

  it('keeps the half sheet visible until the full assistant route commits', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    setAssistantSnapshot(initialSnapshot);

    let destinationReady = false;
    let releaseDestination!: () => void;
    const destinationPending = new Promise<void>((resolve) => {
      releaseDestination = resolve;
    });
    const onClose = vi.fn();

    function DelayedAssistantPage() {
      if (!destinationReady) throw destinationPending;
      return <div>延迟完成的完整助手页面</div>;
    }

    function TransitionSurface() {
      const location = useLocation();
      const [open, setOpen] = useState(true);

      return (
        <>
          <div style={{ display: location.pathname === '/notes' ? undefined : 'none' }}>笔记列表背景</div>
          <InvestmentAssistantSheet
            open={open}
            onClose={() => {
              onClose();
              setOpen(false);
            }}
            resumeSessionId="session-1"
          />
          {location.pathname === '/assistant' && <DelayedAssistantPage />}
        </>
      );
    }

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/notes']}>
        <Suspense fallback={<div>正在切换助手页面</div>}>
          <TransitionSurface />
        </Suspense>
      </MemoryRouter>,
    );

    const expandButton = screen.getByRole('button', { name: '打开完整助手页面' });
    await user.click(expandButton);

    expect(onClose).not.toHaveBeenCalled();
    expect(expandButton).toBeVisible();
    expect(screen.queryByText('正在切换助手页面')).not.toBeInTheDocument();

    await act(async () => {
      destinationReady = true;
      releaseDestination();
      await destinationPending;
    });

    expect(await screen.findByText('延迟完成的完整助手页面')).toBeInTheDocument();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('keeps the InvestmentAssistant half sheet visible until the topic notes route commits', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    setAssistantSnapshot({
      ...initialSnapshot,
      messages: [{
        id: 'assistant-topic-handoff',
        role: 'assistant',
        content: '可以进入半导体专题继续研究。',
        progressStatus: '回答已完成',
        topicSuggestions: [{ topicId: 'topic-chip', name: '半导体研究', tags: ['半导体'] }],
      }],
    });

    let destinationReady = false;
    let releaseDestination!: () => void;
    const destinationPending = new Promise<void>((resolve) => {
      releaseDestination = resolve;
    });
    const onClose = vi.fn();

    function DelayedTopicNotesPage() {
      const location = useLocation();
      if (!destinationReady) throw destinationPending;
      return <div>延迟完成的专题笔记列表：{location.pathname}{location.search}</div>;
    }

    function TransitionSurface() {
      const location = useLocation();
      const [open, setOpen] = useState(true);

      return (
        <>
          <InvestmentAssistantSheet
            open={open}
            onClose={() => {
              onClose();
              setOpen(false);
            }}
            resumeSessionId="session-1"
          />
          {new URLSearchParams(location.search).get('topicId') === 'topic-chip' && <DelayedTopicNotesPage />}
        </>
      );
    }

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/notes']}>
        <Suspense fallback={<div>正在切换专题研究</div>}>
          <TransitionSurface />
        </Suspense>
      </MemoryRouter>,
    );

    const topicButton = await screen.findByRole('button', { name: '进入专题：半导体研究' });
    await user.click(topicButton);

    expect(onClose).not.toHaveBeenCalled();
    expect(topicButton).toBeVisible();
    expect(screen.queryByText('正在切换专题研究')).not.toBeInTheDocument();

    await act(async () => {
      destinationReady = true;
      releaseDestination();
      await destinationPending;
    });

    expect(await screen.findByText('延迟完成的专题笔记列表：/notes?topicId=topic-chip')).toBeInTheDocument();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('pauses following after a light upward drag and resumes only at the bottom', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const user = userEvent.setup();
    const { container } = render(
      <StrictMode>
        <InvestmentAssistantPanel
          active
          scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
          initialSnapshot={initialSnapshot}
          header={<div>投资助手</div>}
        />
      </StrictMode>,
    );

    const body = container.querySelector<HTMLElement>('.investment-assistant-body');
    expect(body).not.toBeNull();
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 300 });
    body!.scrollTop = 700;

    const input = screen.getByPlaceholderText('投资问题尽管问我');
    await user.type(input, '测试流式滚动');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(emitStreamEvent).toBeDefined());

    body!.scrollTop = 700;
    fireEvent.scroll(body!);
    fireEvent.touchStart(body!, { touches: [{ clientY: 200 }] });
    fireEvent.touchMove(body!, { touches: [{ clientY: 220 }] });
    // Streaming or scroll anchoring can keep the element at the bottom even
    // after the user's upward pull. That must not re-enable following.
    body!.scrollTop = 700;
    fireEvent.scroll(body!);
    fireEvent.touchEnd(body!);
    vi.mocked(HTMLElement.prototype.scrollTo).mockClear();

    act(() => {
      emitStreamEvent?.({ event: 'progress', data: { stage: 'searching' } });
    });

    await new Promise((resolve) => window.setTimeout(resolve, 50));
    expect(HTMLElement.prototype.scrollTo).not.toHaveBeenCalled();

    body!.scrollTop = 600;
    fireEvent.scroll(body!);
    fireEvent.touchStart(body!, { touches: [{ clientY: 220 }] });
    fireEvent.touchMove(body!, { touches: [{ clientY: 190 }] });
    body!.scrollTop = 650;
    fireEvent.scroll(body!);
    await new Promise((resolve) => window.setTimeout(resolve, 50));
    expect(HTMLElement.prototype.scrollTo).not.toHaveBeenCalled();

    body!.scrollTop = 700;
    fireEvent.scroll(body!);
    await waitFor(() => {
      expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' });
    });

    vi.mocked(HTMLElement.prototype.scrollTo).mockClear();
    act(() => {
      emitStreamEvent?.({ event: 'progress', data: { stage: 'reading' } });
    });
    await waitFor(() => {
      expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' });
    });
  });

  it('keeps following streamed content while the user stays at the bottom', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const user = userEvent.setup();
    const { container } = render(
      <InvestmentAssistantPanel
        active
        scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
        initialSnapshot={initialSnapshot}
        header={<div>投资助手</div>}
      />,
    );

    const body = container.querySelector<HTMLElement>('.investment-assistant-body');
    expect(body).not.toBeNull();
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 300 });
    body!.scrollTop = 700;

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '测试自动跟随');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(emitStreamEvent).toBeDefined());
    vi.mocked(HTMLElement.prototype.scrollTo).mockClear();

    // A tap pauses follow while the finger is down, but must not disable the
    // normal streaming follow behavior when no drag occurs.
    fireEvent.touchStart(body!, { touches: [{ clientY: 200 }] });
    fireEvent.touchEnd(body!);
    await waitFor(() => {
      expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' });
    });
    vi.mocked(HTMLElement.prototype.scrollTo).mockClear();

    // A layout reflow can reduce scrollTop without any user scroll gesture.
    // It must not disable following at the beginning of a streamed answer.
    body!.scrollTop = 300;
    fireEvent.scroll(body!);
    body!.scrollTop = 250;
    fireEvent.scroll(body!);

    act(() => {
      emitStreamEvent?.({ event: 'progress', data: { stage: 'searching' } });
    });

    await waitFor(() => {
      expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' });
    });
  });

  it('shows the selected topic answer mode in the progress flow', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const user = userEvent.setup();
    render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        initialSnapshot={initialSnapshot}
        header={<div>专题研究</div>}
      />,
    );

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '这个专题有多少篇笔记？');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(emitStreamEvent).toBeDefined());

    act(() => {
      emitStreamEvent?.({ event: 'retrieval', data: { citations: [], contextNoteCount: 0 } });
    });
    expect(screen.getByText('正在选择回答方式')).toBeInTheDocument();

    act(() => {
      emitStreamEvent?.({ event: 'role_plan', data: { mode: 'direct', selectedRoles: [] } });
    });
    expect(screen.getByText('回答方式：直接回答')).toBeInTheDocument();
    expect(screen.getAllByText('生成回答中')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: '查看多视角分析进度' })).not.toBeInTheDocument();
  });

  it('expands a compact per-role progress flow for multi-view analysis', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const user = userEvent.setup();
    const { container } = render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        initialSnapshot={initialSnapshot}
        header={<div>专题研究</div>}
      />,
    );

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '分析投资逻辑和主要风险');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(emitStreamEvent).toBeDefined());

    act(() => {
      emitStreamEvent?.({ event: 'retrieval', data: { citations: [], contextNoteCount: 2 } });
      emitStreamEvent?.({
        event: 'role_plan',
        data: {
          mode: 'multi_role',
          selectedRoles: [{
            roleId: 'research_analyst',
            displayName: '投研分析师',
            description: '整理投资逻辑',
            iconKey: 'research',
          }, {
            roleId: 'risk_reviewer',
            displayName: '风险审查官',
            description: '检查主要风险',
            iconKey: 'risk',
          }],
        },
      });
    });

    expect(screen.getByText('已启用多视角分析 · 2 个视角')).toBeInTheDocument();
    expect(screen.getByText('多视角分析中 · 0/2')).toBeInTheDocument();
    expect(screen.getByText('0/2角色已完成')).toBeInTheDocument();
    const expandedRoleGroup = screen.getByRole('button', { name: '收起多角色分析' });
    expect(expandedRoleGroup).toHaveAttribute('aria-expanded', 'true');
    expect(expandedRoleGroup).toHaveTextContent('收起');
    await user.click(expandedRoleGroup);
    expect(screen.getByRole('button', { name: '展开多角色分析' })).toHaveTextContent('查看分析');
    expect(screen.queryByText('整理投资逻辑')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '展开多角色分析' }));
    expect(screen.getByRole('button', { name: '收起多角色分析' })).toHaveTextContent('收起');
    expect(screen.getByText('整理投资逻辑')).toBeInTheDocument();
    const researchRoleCard = screen.getByText('投研分析师').closest('details');
    expect(researchRoleCard).not.toHaveAttribute('open');
    await user.click(screen.getByText('投研分析师'));
    expect(researchRoleCard).toHaveAttribute('open');
    await user.click(screen.getByRole('button', { name: '收起多角色分析' }));
    await user.click(screen.getByRole('button', { name: '展开多角色分析' }));
    expect(screen.getByText('投研分析师').closest('details')).not.toHaveAttribute('open');
    expect(container.querySelector('.investment-assistant-role-progress-children')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '查看多视角分析进度' }));
    const children = container.querySelector('.investment-assistant-role-progress-children');
    expect(children).toBeInTheDocument();
    expect(children).toHaveTextContent('投研分析师等待中');
    expect(children).toHaveTextContent('风险审查官等待中');

    act(() => {
      emitStreamEvent?.({ event: 'role_start', data: { roleId: 'research_analyst' } });
    });
    expect(children).toHaveTextContent('投研分析师分析中');
    expect(screen.getByText('生成中 · 0 字')).toBeInTheDocument();
    expect(container.querySelector('.topic-role-card.running .twemoji--brain')).not.toBeInTheDocument();
    expect(container.querySelector('.topic-role-card.running .topic-role-thinking')).not.toBeInTheDocument();

    act(() => {
      emitStreamEvent?.({ event: 'role_done', data: { roleId: 'research_analyst' } });
      emitStreamEvent?.({ event: 'role_error', data: { roleId: 'risk_reviewer', error: '生成失败' } });
    });
    expect(screen.getByText('多视角分析中 · 1/2')).toBeInTheDocument();
    expect(children).toHaveTextContent('投研分析师已完成');
    expect(children).toHaveTextContent('风险审查官未完成');

    act(() => {
      emitStreamEvent?.({ event: 'synthesis_start', data: {} });
    });
    expect(screen.getByText('多视角分析结束 · 1/2 完成')).toBeInTheDocument();
    expect(screen.getAllByText('综合各视角生成回答中')).toHaveLength(2);

    act(() => {
      emitStreamEvent?.({ event: 'synthesis_delta', data: { content: '综合结论正文。' } });
      emitStreamEvent?.({ event: 'synthesis_done', data: {} });
      emitStreamEvent?.({
        event: 'done',
        data: {
          message: {
            id: 'assistant-topic-final',
            sessionId: 'session-1',
            role: 'assistant',
            content: '综合结论正文。',
            metadata: {},
            createdAt: '',
          },
          durationMs: 800,
        },
      });
    });
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    expect(screen.getByText('已综合各视角并生成回答')).toBeInTheDocument();
    expect(screen.queryByText('生成回答中')).not.toBeInTheDocument();
  });

  it('batches topic role deltas without dragging a manually scrolled viewport', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-1', title: '专题会话', topicId: 'topic-1', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const user = userEvent.setup();
    const { container } = render(
      <InvestmentAssistantPanel
        active
        topicId="topic-1"
        topicTags={['半导体']}
        scopeStorageKey="researchTopicScope:topic-1"
        initialSnapshot={initialSnapshot}
        header={<div>专题研究</div>}
      />,
    );

    const body = container.querySelector<HTMLElement>('.investment-assistant-body');
    expect(body).not.toBeNull();
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 300 });
    body!.scrollTop = 700;

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '测试专题流式滚动');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(emitStreamEvent).toBeDefined());

    fireEvent.touchStart(body!, { touches: [{ clientY: 200 }] });
    fireEvent.touchMove(body!, { touches: [{ clientY: 220 }] });
    body!.scrollTop = 560;
    fireEvent.scroll(body!);
    fireEvent.touchEnd(body!);
    vi.mocked(HTMLElement.prototype.scrollTo).mockClear();

    act(() => {
      emitStreamEvent?.({
        event: 'role_plan',
        data: {
          mode: 'multi_role',
          selectedRoles: [{
            roleId: 'research_analyst',
            displayName: '投研分析师',
            description: '整理投资逻辑',
            iconKey: 'research',
          }, {
            roleId: 'risk_reviewer',
            displayName: '风险审查官',
            description: '检查主要风险',
            iconKey: 'risk',
          }],
        },
      });
      emitStreamEvent?.({ event: 'role_start', data: { roleId: 'research_analyst' } });
      emitStreamEvent?.({ event: 'role_delta', data: { roleId: 'research_analyst', content: '第一段' } });
      emitStreamEvent?.({ event: 'role_delta', data: { roleId: 'research_analyst', content: '第二段' } });
    });

    expect(screen.queryByText('第一段第二段')).not.toBeInTheDocument();
    expect(await screen.findByText('第一段第二段')).toBeInTheDocument();
    expect(HTMLElement.prototype.scrollTo).not.toHaveBeenCalled();

    act(() => {
      emitStreamEvent?.({ event: 'role_reset', data: { roleId: 'research_analyst' } });
      emitStreamEvent?.({ event: 'role_delta', data: { roleId: 'research_analyst', content: '重试后的第一段' } });
      emitStreamEvent?.({ event: 'role_delta', data: { roleId: 'research_analyst', content: '重试后的第二段' } });
    });
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    expect(screen.getByText('第一段第二段')).toBeInTheDocument();
    expect(screen.queryByText('重试后的第一段重试后的第二段')).not.toBeInTheDocument();
    expect(HTMLElement.prototype.scrollTo).not.toHaveBeenCalled();

    act(() => {
      emitStreamEvent?.({ event: 'role_done', data: { roleId: 'research_analyst' } });
    });
    expect(await screen.findByText('重试后的第一段重试后的第二段')).toBeInTheDocument();
    expect(screen.queryByText('第一段第二段')).not.toBeInTheDocument();
    expect(HTMLElement.prototype.scrollTo).not.toHaveBeenCalled();

    fireEvent.touchStart(body!, { touches: [{ clientY: 220 }] });
    fireEvent.touchMove(body!, { touches: [{ clientY: 190 }] });
    body!.scrollTop = 700;
    fireEvent.scroll(body!);
    fireEvent.touchEnd(body!);
    await waitFor(() => {
      expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' });
    });
    vi.mocked(HTMLElement.prototype.scrollTo).mockClear();

    act(() => {
      emitStreamEvent?.({ event: 'role_start', data: { roleId: 'risk_reviewer' } });
      emitStreamEvent?.({ event: 'role_delta', data: { roleId: 'risk_reviewer', content: '第三段' } });
    });
    expect(await screen.findByText('第三段')).toBeInTheDocument();
    await waitFor(() => {
      expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' });
    });
  });

  it('fills the visible Safari viewport instead of shrinking to a partial sheet above the keyboard', async () => {
    const listeners = new Map<string, EventListener>();
    const viewport = {
      height: 800,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, listener: EventListener) => listeners.set(type, listener)),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockResolvedValue({
      id: 'session-1', title: '会话', pinned: false, createdAt: '', updatedAt: '',
    });

    const user = userEvent.setup();
    const { container } = render(
      <MemoryRouter>
        <InvestmentAssistantSheet open onClose={vi.fn()} />
      </MemoryRouter>,
    );

    const sheet = container.querySelector<HTMLElement>('.investment-assistant-sheet');
    const overlay = container.querySelector<HTMLElement>('.investment-assistant-overlay');
    expect(sheet).toHaveStyle({ height: '704px' });

    await user.click(screen.getByPlaceholderText('投资问题尽管问我'));
    expect(overlay).not.toHaveClass('has-keyboard-backdrop');

    viewport.height = 420;
    act(() => listeners.get('resize')?.(new Event('resize')));

    await waitFor(() => {
      expect(sheet).toHaveClass('is-keyboard-open');
      expect(sheet).toHaveStyle({ height: 'var(--app-viewport-height)' });
      expect(sheet?.style.maxHeight).toBe('');
      expect(overlay).toHaveClass('has-keyboard-backdrop');
    });

    // Mobile back/keyboard-dismiss controls may restore the viewport while
    // leaving the textarea focused. The temporary backdrop must still clear.
    viewport.height = 800;
    act(() => listeners.get('resize')?.(new Event('resize')));

    await waitFor(() => {
      expect(sheet).not.toHaveClass('is-keyboard-open');
      expect(overlay).not.toHaveClass('has-keyboard-backdrop');
    }, { timeout: 1500 });
  });
});
