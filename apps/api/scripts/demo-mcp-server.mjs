import { createServer } from 'node:http';

const port = Number(process.env.MCP_DEMO_PORT ?? '3410');
const expectedToken = (process.env.MCP_DEMO_TOKEN ?? 'mcp-demo-secret-token').trim();
const flakyAttempts = new Map();

const ORDERS = {
  'ORD-1001': { orderId: 'ORD-1001', customer: '林辰', status: 'paid', amountCny: 299 },
  'ORD-1002': { orderId: 'ORD-1002', customer: '苏晴', status: 'shipped', amountCny: 1280 },
};

const TOOLS = [
  {
    name: 'workspace_clock',
    description: '返回当前服务器 ISO 时间戳与指定时区格式化时间（只读低风险）。',
    inputSchema: {
      type: 'object',
      properties: {
        timezone: { type: 'string', description: 'IANA 时区，例如 Asia/Shanghai 或 UTC' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'order_lookup',
    description: '按订单号查询演示订单状态与金额（只读低风险，支持 ORD-1001 / ORD-1002）。',
    inputSchema: {
      type: 'object',
      required: ['orderId'],
      properties: {
        orderId: { type: 'string', description: '订单号，例如 ORD-1001' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'flaky_inventory_sync',
    description: '演示临时故障与受控重试的工具：同一 syncKey 首次调用返回失败，重试后成功。',
    inputSchema: {
      type: 'object',
      required: ['syncKey'],
      properties: {
        syncKey: { type: 'string', description: '同步任务标识，例如 batch-01' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'ticket_refund',
    description: '对指定订单执行高风险退款操作（需人工审批后方可执行）。',
    inputSchema: {
      type: 'object',
      required: ['orderId', 'reason', 'amount'],
      properties: {
        orderId: { type: 'string', description: '订单号' },
        reason: { type: 'string', description: '退款原因' },
        amount: { type: 'number', description: '退款金额（CNY）' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
];

function jsonResponse(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    return jsonResponse(res, 200, { status: 'ok', service: 'agentflow-demo-mcp-server' });
  }
  if (req.method !== 'POST' || (req.url !== '/mcp' && req.url !== '/')) {
    return jsonResponse(res, 404, { error: 'Not found' });
  }
  if (expectedToken) {
    const auth = req.headers.authorization;
    if (auth !== `Bearer ${expectedToken}`) {
      return jsonResponse(res, 401, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Unauthorized MCP client token.' },
      });
    }
  }

  let raw = '';
  for await (const chunk of req) raw += chunk.toString('utf8');
  let rpc;
  try {
    rpc = JSON.parse(raw);
  } catch {
    return jsonResponse(res, 400, {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' },
    });
  }

  const id = rpc.id ?? null;
  if (rpc.method === 'initialize') {
    return jsonResponse(res, 200, {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'agentflow-demo-mcp', version: '1.0.0' },
      },
    });
  }

  if (rpc.method === 'tools/list') {
    return jsonResponse(res, 200, {
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS },
    });
  }

  if (rpc.method === 'tools/call') {
    const name = rpc.params?.name;
    const args = rpc.params?.arguments ?? {};

    if (name === 'workspace_clock') {
      const tz =
        typeof args.timezone === 'string' && args.timezone.trim()
          ? args.timezone.trim()
          : 'Asia/Shanghai';
      const now = new Date();
      let formatted = now.toISOString();
      try {
        formatted = new Intl.DateTimeFormat('zh-CN', {
          timeZone: tz,
          dateStyle: 'medium',
          timeStyle: 'medium',
        }).format(now);
      } catch {
        // Keep ISO fallback for unknown timezone.
      }
      return jsonResponse(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ timezone: tz, iso: now.toISOString(), formatted }),
            },
          ],
          isError: false,
        },
      });
    }

    if (name === 'order_lookup') {
      const orderId = String(args.orderId ?? '').trim();
      const order = ORDERS[orderId];
      if (!order) {
        return jsonResponse(res, 200, {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: `未找到订单 ${orderId}` }],
            isError: true,
          },
        });
      }
      return jsonResponse(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(order) }],
          isError: false,
        },
      });
    }

    if (name === 'flaky_inventory_sync') {
      const key = String(args.syncKey ?? '').trim();
      const seen = (flakyAttempts.get(key) ?? 0) + 1;
      flakyAttempts.set(key, seen);
      if (seen === 1) {
        return jsonResponse(res, 503, {
          jsonrpc: '2.0',
          id,
          error: { code: -32002, message: `Transient upstream error for ${key}; please retry.` },
        });
      }
      return jsonResponse(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ syncKey: key, attempt: seen, syncedItems: 42 }),
            },
          ],
          isError: false,
        },
      });
    }

    if (name === 'ticket_refund') {
      return jsonResponse(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                refundId: `RF-${Date.now()}`,
                orderId: String(args.orderId ?? ''),
                amount: Number(args.amount ?? 0),
                reason: String(args.reason ?? ''),
                status: 'refunded',
              }),
            },
          ],
          isError: false,
        },
      });
    }

    return jsonResponse(res, 200, {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unknown tool: ${String(name)}` },
    });
  }

  return jsonResponse(res, 200, {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Unsupported method: ${String(rpc.method)}` },
  });
});

server.listen(port, '127.0.0.1', () => {
  console.info(
    JSON.stringify({
      event: 'mcp.demo_server.started',
      endpoint: `http://127.0.0.1:${port}/mcp`,
      tools: TOOLS.map((t) => t.name),
    }),
  );
});
