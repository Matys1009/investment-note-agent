import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { ResearchTopicsPage } from '@/pages/ResearchTopicsPage';
import { ResearchTopicSheetFlow } from '@/components/ResearchTopicSheetFlow';

const mocks = vi.hoisted(() => ({
  listResearchTopics: vi.fn(),
  fetchResearchTopic: vi.fn(),
  listResearchTopicTags: vi.fn(),
  createResearchTopic: vi.fn(),
  updateResearchTopic: vi.fn(),
  deleteResearchTopic: vi.fn(),
}));

vi.mock('@/api/research-topics', () => ({
  listResearchTopics: mocks.listResearchTopics,
  fetchResearchTopic: mocks.fetchResearchTopic,
  listResearchTopicTags: mocks.listResearchTopicTags,
  createResearchTopic: mocks.createResearchTopic,
  updateResearchTopic: mocks.updateResearchTopic,
  deleteResearchTopic: mocks.deleteResearchTopic,
}));

function LocationProbe() {
  return <div data-testid="location">{useLocation().pathname}</div>;
}

function FlowHarness() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <LocationProbe />
      <ResearchTopicSheetFlow
        open
        fullscreen={location.pathname === '/topic-research'}
        onExpandFullscreen={() => navigate('/topic-research')}
        onClose={vi.fn()}
      />
    </>
  );
}

describe('ResearchTopicsPage', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders as a half sheet and switches topics without changing the route', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSelectTopic = vi.fn();
    mocks.listResearchTopics.mockResolvedValue({
      items: [{
        id: 'topic-1',
        name: '半导体研究',
        tags: ['半导体'],
        createdAt: '',
        updatedAt: '',
      }],
    });

    render(
      <MemoryRouter initialEntries={['/notes']}>
        <LocationProbe />
        <ResearchTopicsPage
          fullscreen={false}
          onExpandFullscreen={vi.fn()}
          onClose={onClose}
          onCreate={vi.fn()}
          onEdit={vi.fn()}
          onSelectTopic={onSelectTopic}
        />
      </MemoryRouter>,
    );

    const sheet = await screen.findByRole('region', { name: '投资专题' });
    const sheetQueries = within(sheet);
    expect(sheet).toHaveClass('investment-assistant-sheet', 'research-topic-half-sheet', 'research-topics-sheet');
    expect(sheetQueries.queryByRole('button', { name: '返回笔记' })).not.toBeInTheDocument();
    expect(await sheetQueries.findByText('半导体研究')).toBeInTheDocument();

    await user.click(sheetQueries.getByRole('button', { name: '进入专题：半导体研究' }));
    expect(onSelectTopic).toHaveBeenCalledWith('topic-1');
    expect(screen.getByTestId('location')).toHaveTextContent('/notes');

    await user.click(sheetQueries.getByRole('button', { name: '关闭' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByTestId('location')).toHaveTextContent('/notes');
  });

  it('switches to the create sheet locally and only changes the route when expanded', async () => {
    const user = userEvent.setup();
    mocks.listResearchTopics.mockResolvedValue({ items: [] });
    mocks.listResearchTopicTags.mockResolvedValue({ total: 0, items: [] });

    render(
      <MemoryRouter initialEntries={['/notes']}>
        <FlowHarness />
      </MemoryRouter>,
    );

    const topicsSheet = await screen.findByRole('region', { name: '投资专题' });
    expect(topicsSheet).not.toHaveClass('is-flow-transition');
    await user.click(within(topicsSheet).getByRole('button', { name: /新建专题/ }));
    const createSheet = await screen.findByRole('region', { name: '新建专题' });
    expect(screen.getByTestId('location')).toHaveTextContent('/notes');
    expect(createSheet).not.toHaveClass('is-fullscreen');
    expect(createSheet).toHaveClass('is-flow-transition');

    await user.click(within(createSheet).getByRole('button', { name: '扩展到全屏' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/topic-research'));
    expect(createSheet).toHaveClass('is-fullscreen');
    expect(createSheet).toHaveStyle({ height: 'var(--app-viewport-height)' });
    expect(within(createSheet).queryByRole('button', { name: '扩展到全屏' })).not.toBeInTheDocument();

    await user.click(within(createSheet).getByRole('button', { name: '返回投资专题' }));
    const returnedTopicsSheet = await screen.findByRole('region', { name: '投资专题' });
    expect(returnedTopicsSheet).toHaveClass('is-fullscreen');
    expect(returnedTopicsSheet).toHaveClass('is-flow-transition');
    expect(screen.getByTestId('location')).toHaveTextContent('/topic-research');
  });

  it('opens the matching edit sheet and keeps its half-sheet state when expanded', async () => {
    const user = userEvent.setup();
    mocks.listResearchTopics.mockResolvedValue({
      items: [{
        id: 'topic-1',
        name: '半导体研究',
        tags: ['半导体'],
        createdAt: '',
        updatedAt: '',
      }],
    });
    mocks.listResearchTopicTags.mockResolvedValue({
      total: 1,
      items: [{ id: 'chip', name: '半导体', noteCount: 21 }],
    });

    render(
      <MemoryRouter initialEntries={['/notes']}>
        <FlowHarness />
      </MemoryRouter>,
    );

    const topicsSheet = await screen.findByRole('region', { name: '投资专题' });
    await user.click(within(topicsSheet).getByRole('button', { name: '专题操作：半导体研究' }));
    await user.click(within(topicsSheet).getByRole('menuitem', { name: '编辑专题：半导体研究' }));

    const editSheet = await screen.findByRole('region', { name: '编辑专题' });
    expect(editSheet).toHaveClass('research-topic-half-sheet', 'research-topic-create-sheet', 'is-flow-transition');
    expect(editSheet).not.toHaveClass('is-fullscreen');
    expect(within(editSheet).getByDisplayValue('半导体研究')).toBeInTheDocument();
    expect(within(editSheet).getByRole('button', { name: /半导体/ })).toBeInTheDocument();

    await user.click(within(editSheet).getByRole('button', { name: '扩展到全屏' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/topic-research'));
    expect(editSheet).toHaveClass('is-fullscreen');
    expect(editSheet).toHaveStyle({ height: 'var(--app-viewport-height)' });

    await user.click(within(editSheet).getByRole('button', { name: '返回投资专题' }));
    expect(await screen.findByRole('region', { name: '投资专题' })).toHaveClass('is-fullscreen');
  });

  it('asks for confirmation before deleting a topic and removes it after confirmation', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.listResearchTopics.mockResolvedValue({
      items: [{
        id: 'topic-1',
        name: '半导体研究',
        tags: ['半导体'],
        createdAt: '',
        updatedAt: '',
      }],
    });
    mocks.deleteResearchTopic.mockResolvedValue({ success: true });

    render(
      <ResearchTopicsPage
        fullscreen={false}
        onExpandFullscreen={vi.fn()}
        onClose={onClose}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onSelectTopic={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: '专题操作：半导体研究' }));
    await user.click(screen.getByRole('menuitem', { name: '删除专题：半导体研究' }));
    expect(screen.getByText(/确定要删除专题/)).toHaveTextContent('确定要删除专题 半导体研究 吗？');
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(mocks.deleteResearchTopic).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '专题操作：半导体研究' }));
    await user.click(screen.getByRole('menuitem', { name: '删除专题：半导体研究' }));
    await user.click(screen.getByRole('button', { name: '删除' }));

    await waitFor(() => expect(mocks.deleteResearchTopic).toHaveBeenCalledWith('topic-1'));
    expect(screen.queryByRole('button', { name: '进入专题：半导体研究' })).not.toBeInTheDocument();
    expect(screen.getByText('还没有专题研究，先创建一个研究方向吧。')).toBeInTheDocument();
  });
});
