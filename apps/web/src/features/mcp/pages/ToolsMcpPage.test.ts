import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpWorkspaceOverview } from '@agentflow/shared-types';
import ToolsMcpPage from './ToolsMcpPage.vue';
import { approveMcpCall, getMcpOverview, retryMcpCall } from '@/api/mcp';
import { useWorkspaceStore } from '@/stores/workspaces';

vi.mock('@/api/mcp', () => ({
  getMcpOverview: vi.fn(),
  createMcpServer: vi.fn(),
  deleteMcpServer: vi.fn(),
  syncMcpServerTools: vi.fn(),
  updateMcpToolPolicy: vi.fn(),
  invokeMcpTool: vi.fn(),
  approveMcpCall: vi.fn(),
  rejectMcpCall: vi.fn(),
  retryMcpCall: vi.fn(),
}));

const sampleOverview: McpWorkspaceOverview = {
  builtinTools: [
    {
      name: 'calculator',
      title: '受控计算器',
      description: '纯数学计算工具',
      riskLevel: 'low',
      requireApproval: false,
      inputSchema: { type: 'object', properties: {} },
    },
  ],
  allowedOriginsConfigured: ['http://127.0.0.1:3410'],
  servers: [
    {
      id: 'srv-1',
      workspaceId: 'ws-a',
      name: '演示 MCP 服务',
      description: null,
      endpointUrl: 'http://127.0.0.1:3410/mcp',
      authHeaderName: 'Authorization',
      hasAuthSecret: true,
      authSecretMasked: 'mcp••••oken',
      timeoutMs: 10000,
      maxOutputBytes: 32768,
      enabled: true,
      lastSyncedAt: '2026-12-14T15:00:00.000Z',
      lastSyncStatus: 'ok',
      lastSyncError: null,
      toolCount: 1,
      createdAt: '2026-12-14T14:50:00.000Z',
      updatedAt: '2026-12-14T15:00:00.000Z',
    },
  ],
  tools: [
    {
      id: 'tool-1',
      serverId: 'srv-1',
      serverName: '演示 MCP 服务',
      toolName: 'ticket_refund',
      description: '退款操作',
      inputSchema: {
        type: 'object',
        required: ['orderId'],
        properties: { orderId: { type: 'string' } },
      },
      riskLevel: 'high',
      requireApproval: true,
      enabled: true,
      lastSyncedAt: '2026-12-14T15:00:00.000Z',
    },
  ],
  recentCalls: [
    {
      id: 'call-pending',
      workspaceId: 'ws-a',
      serverId: 'srv-1',
      serverName: '演示 MCP 服务',
      toolId: 'tool-1',
      toolName: 'ticket_refund',
      status: 'pending_approval',
      riskLevel: 'high',
      arguments: { orderId: 'ORD-1001' },
      output: null,
      errorCode: null,
      safeErrorMessage: null,
      durationMs: null,
      retryCount: 0,
      requestedBy: { id: 'u-1', displayName: 'Owner' },
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
      createdAt: '2026-12-14T15:05:00.000Z',
      updatedAt: '2026-12-14T15:05:00.000Z',
    },
    {
      id: 'call-failed',
      workspaceId: 'ws-a',
      serverId: 'srv-1',
      serverName: '演示 MCP 服务',
      toolId: 'tool-1',
      toolName: 'flaky_inventory_sync',
      status: 'failed',
      riskLevel: 'medium',
      arguments: { syncKey: 'k1' },
      output: null,
      errorCode: 'MCP_REMOTE_ERROR',
      safeErrorMessage: 'HTTP 503',
      durationMs: 42,
      retryCount: 0,
      requestedBy: { id: 'u-1', displayName: 'Owner' },
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
      createdAt: '2026-12-14T15:04:00.000Z',
      updatedAt: '2026-12-14T15:04:00.000Z',
    },
  ],
};

function mountPage(role: 'owner' | 'viewer') {
  const pinia = createPinia();
  setActivePinia(pinia);
  const ws = useWorkspaceStore(pinia);
  ws.workspaces = [
    {
      id: 'ws-a',
      name: '测试空间',
      slug: 'ws-a',
      createdAt: '2026-12-14T00:00:00.000Z',
      role,
    },
  ];
  ws.currentWorkspaceId = 'ws-a';
  return mount(ToolsMcpPage, { global: { plugins: [pinia] } });
}

describe('ToolsMcpPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getMcpOverview).mockResolvedValue(sampleOverview);
  });

  it('allows owner to approve pending high-risk calls and retry failed calls', async () => {
    vi.mocked(approveMcpCall).mockResolvedValue({
      ...sampleOverview.recentCalls[0]!,
      status: 'succeeded',
      durationMs: 30,
    });
    vi.mocked(retryMcpCall).mockResolvedValue({
      ...sampleOverview.recentCalls[1]!,
      status: 'succeeded',
      retryCount: 1,
      durationMs: 22,
    });

    const wrapper = mountPage('owner');
    await flushPromises();

    expect(wrapper.text()).toContain('演示 MCP 服务');
    expect(wrapper.text()).toContain('ticket_refund');
    expect(wrapper.text()).toContain('待人工审批');

    const approveBtn = wrapper.findAll('button').find((b) => b.text().includes('批准并执行'));
    expect(approveBtn).toBeDefined();
    await approveBtn!.trigger('click');
    await flushPromises();
    expect(approveMcpCall).toHaveBeenCalledWith('ws-a', 'call-pending');

    const retryBtn = wrapper.findAll('button').find((b) => b.text().trim() === '重试');
    expect(retryBtn).toBeDefined();
    await retryBtn!.trigger('click');
    await flushPromises();
    expect(retryMcpCall).toHaveBeenCalledWith('ws-a', 'call-failed');
    wrapper.unmount();
  });

  it('renders read-only view for viewer without write or approval actions', async () => {
    const wrapper = mountPage('viewer');
    await flushPromises();

    expect(wrapper.text()).toContain('演示 MCP 服务');
    expect(wrapper.text()).not.toContain('添加 MCP Server');
    expect(wrapper.text()).not.toContain('同步工具');
    expect(wrapper.text()).not.toContain('批准并执行');
    expect(wrapper.text()).not.toContain('测试调用');
    wrapper.unmount();
  });
});
