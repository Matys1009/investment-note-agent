import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatasetVersionsPanel } from '@/components/DatasetVersionsPanel';
import { renderWithRouter } from '../test-utils';

const current = {
  contentHash: 'abcdef1234567890',
  stateHash: 'fedcba0987654321',
  noteCount: 12,
  activeNoteCount: 10,
  matchedVersionIds: ['current-version'],
};

const versions = [
  {
    id: 'current-version',
    name: '当前基线',
    description: '当前正在使用的数据',
    versionType: 'manual',
    status: 'ready',
    noteCount: 12,
    activeNoteCount: 10,
    contentHash: 'abcdef1234567890',
    stateHash: 'fedcba0987654321',
    snapshotScope: 'full',
    fileSizeBytes: 1024,
    error: null,
    createdAt: '2026-07-14T09:00:00+08:00',
    completedAt: '2026-07-14T09:00:01+08:00',
    isCurrent: true,
  },
  {
    id: 'older-version',
    name: '上周数据',
    description: null,
    versionType: 'safety',
    status: 'ready',
    noteCount: 8,
    activeNoteCount: 8,
    contentHash: '1234567890abcdef',
    stateHash: '0123456789abcdef',
    snapshotScope: 'full',
    fileSizeBytes: 2048,
    error: null,
    createdAt: '2026-07-07T09:00:00+08:00',
    completedAt: '2026-07-07T09:00:01+08:00',
    isCurrent: false,
  },
];

function mockVersionApi() {
  let availableVersions = [...versions];
  globalThis.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/current')) {
      return { ok: true, status: 200, json: async () => current } as Response;
    }
    if (url.endsWith('/older-version/switch') && init?.method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'switch-1', versionId: 'older-version', status: 'completed' }),
      } as Response;
    }
    if (url.endsWith('/older-version') && init?.method === 'DELETE') {
      availableVersions = availableVersions.filter((version) => version.id !== 'older-version');
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'older-version', name: '上周数据' }),
      } as Response;
    }
    if (url.endsWith('/dataset-versions') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => ({ ...versions[0], id: 'new-version', name: body.name, isCurrent: true }),
      } as Response;
    }
    return { ok: true, status: 200, json: async () => ({ items: availableVersions }) } as Response;
  });
}

describe('DatasetVersionsPanel', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows current state and creates a named snapshot', async () => {
    mockVersionApi();
    renderWithRouter(<DatasetVersionsPanel />);

    expect(await screen.findByText('12')).toBeInTheDocument();
    expect(screen.getByText('当前基线')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '正在使用' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '删除版本“当前基线”' })).not.toBeInTheDocument();
    expect(screen.getByText('current-version')).toBeInTheDocument();
    expect(screen.getByText('older-version')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('版本名称'), { target: { value: '调整前快照' } });
    fireEvent.click(screen.getByRole('button', { name: '创建快照' }));

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/dataset-versions$/),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ name: '调整前快照' }),
        }),
      );
    });
    expect(await screen.findByText('版本「调整前快照」已创建。')).toBeInTheDocument();
  });

  it('requires confirmation before resetting and warns about unsaved current data', async () => {
    mockVersionApi();
    renderWithRouter(<DatasetVersionsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: '一键重置到此版本' }));
    expect(screen.getByRole('dialog', { name: '重置到此版本？' })).toBeInTheDocument();
    expect(screen.getByText(/未保存为版本的当前状态将无法恢复/)).toBeInTheDocument();
    expect(globalThis.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/older-version/switch'),
      expect.anything(),
    );

    fireEvent.click(screen.getByRole('button', { name: '确认一键重置' }));
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/older-version/switch'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(await screen.findByText('已一键重置到版本「上周数据」。')).toBeInTheDocument();
  });

  it('requires confirmation before deleting one version', async () => {
    mockVersionApi();
    renderWithRouter(<DatasetVersionsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: '删除版本“上周数据”' }));
    expect(screen.getByRole('dialog', { name: '删除数据版本？' })).toBeInTheDocument();
    expect(screen.getByText(/当前应用数据不会被删除/)).toBeInTheDocument();
    expect(globalThis.fetch).not.toHaveBeenCalledWith(
      expect.stringMatching(/\/older-version$/),
      expect.objectContaining({ method: 'DELETE' }),
    );

    const confirmButton = screen.getByRole('button', { name: '确认删除' });
    const versionIdInput = screen.getByLabelText('请输入完整版本 ID 以确认');
    expect(confirmButton).toBeDisabled();

    fireEvent.change(versionIdInput, { target: { value: 'wrong-version' } });
    expect(screen.getByText('版本 ID 不匹配')).toBeInTheDocument();
    expect(confirmButton).toBeDisabled();

    fireEvent.change(versionIdInput, { target: { value: 'older-version' } });
    expect(confirmButton).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/older-version$/),
        expect.objectContaining({ method: 'DELETE' }),
      );
    });
    expect(await screen.findByText('版本「上周数据」已删除，当前应用数据未受影响。')).toBeInTheDocument();
    expect(screen.queryByText('上周数据')).not.toBeInTheDocument();
  });
});
