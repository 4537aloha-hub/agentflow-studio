import type { EditorEdge, EditorNode } from './types';

export const DEFAULT_NODE_WIDTH = 220;
export const DEFAULT_NODE_HEIGHT = 84;

export interface AlignmentGuide {
  orientation: 'horizontal' | 'vertical';
  coord: number;
}

export interface DragAlignmentResult {
  x: number;
  y: number;
  guides: AlignmentGuide[];
}

export function getNodeSize(node: EditorNode): { width: number; height: number } {
  const dims = (node as { dimensions?: { width?: number; height?: number } }).dimensions;
  return {
    width: dims && (dims.width ?? 0) > 0 ? dims.width! : DEFAULT_NODE_WIDTH,
    height: dims && (dims.height ?? 0) > 0 ? dims.height! : DEFAULT_NODE_HEIGHT,
  };
}

function resolveHandleOffsetY(
  node: EditorNode,
  handleId: string | null | undefined,
  handleOffsets?: Record<string, Record<string, number>>,
): number {
  if (handleId && handleOffsets?.[node.id]?.[handleId] !== undefined) {
    return handleOffsets[node.id]![handleId]!;
  }
  const { height } = getNodeSize(node);
  if (handleId === 'true') return height * 0.34;
  if (handleId === 'false') return height * 0.66;
  return height / 2;
}

/**
 * 拖拽智能磁吸与参考线计算（支持 Shift 轴向锁定与相连端口 Y 轴直连优先级对齐）
 */
export function computeDragAlignment(params: {
  draggedNode: EditorNode;
  allNodes: EditorNode[];
  allEdges: EditorEdge[];
  threshold?: number;
  shiftLock?: { startPos: { x: number; y: number }; active: boolean } | null;
  handleOffsets?: Record<string, Record<string, number>>;
}): DragAlignmentResult {
  const {
    draggedNode,
    allNodes,
    allEdges,
    threshold = 10,
    shiftLock = null,
    handleOffsets,
  } = params;

  let x = draggedNode.position.x;
  let y = draggedNode.position.y;
  let lockX = false;
  let lockY = false;

  if (shiftLock?.active) {
    const dx = Math.abs(x - shiftLock.startPos.x);
    const dy = Math.abs(y - shiftLock.startPos.y);
    if (dx >= dy) {
      y = shiftLock.startPos.y;
      lockY = true;
    } else {
      x = shiftLock.startPos.x;
      lockX = true;
    }
  }

  const size = getNodeSize(draggedNode);
  const guides: AlignmentGuide[] = [];
  const nodeMap = new Map(allNodes.map((n) => [n.id, n]));

  let snappedY = false;

  // 1. 优先：相连端口（Handle）Y 轴直连对齐
  if (!lockY) {
    let bestDelta = threshold + 1;
    let bestTargetY = y;
    let bestGuideCoord = 0;

    for (const edge of allEdges) {
      let peerNode: EditorNode | undefined;
      let draggedHandleOffset = size.height / 2;
      let peerHandleId: string | null | undefined;

      if (edge.source === draggedNode.id) {
        peerNode = nodeMap.get(edge.target);
        draggedHandleOffset = resolveHandleOffsetY(draggedNode, edge.sourceHandle, handleOffsets);
        peerHandleId = edge.targetHandle;
      } else if (edge.target === draggedNode.id) {
        peerNode = nodeMap.get(edge.source);
        draggedHandleOffset = resolveHandleOffsetY(draggedNode, edge.targetHandle, handleOffsets);
        peerHandleId = edge.sourceHandle;
      }

      if (!peerNode || peerNode.id === draggedNode.id) continue;
      const peerHandleY =
        peerNode.position.y + resolveHandleOffsetY(peerNode, peerHandleId, handleOffsets);
      const draggedHandleY = y + draggedHandleOffset;
      const delta = Math.abs(draggedHandleY - peerHandleY);

      if (delta <= threshold && delta < bestDelta) {
        bestDelta = delta;
        bestTargetY = peerHandleY - draggedHandleOffset;
        bestGuideCoord = peerHandleY;
      }
    }

    if (bestDelta <= threshold) {
      y = bestTargetY;
      snappedY = true;
      guides.push({ orientation: 'horizontal', coord: bestGuideCoord });
    }
  }

  // 2. 节点几何对齐（centerY / top / centerX / left）
  const others = allNodes.filter((n) => n.id !== draggedNode.id);

  if (!lockY && !snappedY) {
    let bestDeltaY = threshold + 1;
    let bestTargetY = y;
    let bestGuideY = 0;
    const draggedCenterY = y + size.height / 2;

    for (const other of others) {
      const otherSize = getNodeSize(other);
      const otherCenterY = other.position.y + otherSize.height / 2;

      const dCenter = Math.abs(draggedCenterY - otherCenterY);
      if (dCenter <= threshold && dCenter < bestDeltaY) {
        bestDeltaY = dCenter;
        bestTargetY = otherCenterY - size.height / 2;
        bestGuideY = otherCenterY;
      }

      const dTop = Math.abs(y - other.position.y);
      if (dTop <= threshold && dTop < bestDeltaY) {
        bestDeltaY = dTop;
        bestTargetY = other.position.y;
        bestGuideY = other.position.y;
      }
    }

    if (bestDeltaY <= threshold) {
      y = bestTargetY;
      guides.push({ orientation: 'horizontal', coord: bestGuideY });
    }
  }

  if (!lockX) {
    let bestDeltaX = threshold + 1;
    let bestTargetX = x;
    let bestGuideX = 0;
    const draggedCenterX = x + size.width / 2;

    for (const other of others) {
      const otherSize = getNodeSize(other);
      const otherCenterX = other.position.x + otherSize.width / 2;

      const dCenter = Math.abs(draggedCenterX - otherCenterX);
      if (dCenter <= threshold && dCenter < bestDeltaX) {
        bestDeltaX = dCenter;
        bestTargetX = otherCenterX - size.width / 2;
        bestGuideX = otherCenterX;
      }

      const dLeft = Math.abs(x - other.position.x);
      if (dLeft <= threshold && dLeft < bestDeltaX) {
        bestDeltaX = dLeft;
        bestTargetX = other.position.x;
        bestGuideX = other.position.x;
      }
    }

    if (bestDeltaX <= threshold) {
      x = bestTargetX;
      guides.push({ orientation: 'vertical', coord: bestGuideX });
    }
  }

  return { x, y, guides };
}

/**
 * 一键自动整理布局（DAG 从左到右拓扑分层 + 主链水平拉直 + 孤立节点整齐归行）
 */
export function computeAutoLayout(
  allNodes: EditorNode[],
  allEdges: EditorEdge[],
): Record<string, { x: number; y: number }> {
  const result: Record<string, { x: number; y: number }> = {};
  if (!allNodes.length) return result;

  const nodeMap = new Map(allNodes.map((n) => [n.id, n]));
  const connectedIds = new Set<string>();
  const adj = new Map<string, string[]>();
  const inEdges = new Map<string, EditorEdge[]>();
  const inDegree = new Map<string, number>();

  for (const edge of allEdges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target) || edge.source === edge.target) {
      continue;
    }
    connectedIds.add(edge.source);
    connectedIds.add(edge.target);
    const out = adj.get(edge.source) ?? [];
    out.push(edge.target);
    adj.set(edge.source, out);

    const inc = inEdges.get(edge.target) ?? [];
    inc.push(edge);
    inEdges.set(edge.target, inc);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const connectedNodes = allNodes.filter((n) => connectedIds.has(n.id));
  const isolatedNodes = allNodes.filter((n) => !connectedIds.has(n.id));

  let mainMaxY = 120;

  if (connectedNodes.length > 0) {
    const colOf = new Map<string, number>();
    const queue: string[] = [];

    for (const node of connectedNodes) {
      if ((inDegree.get(node.id) ?? 0) === 0) {
        colOf.set(node.id, 0);
        queue.push(node.id);
      }
    }

    // 若存在无零入度环，选第一个节点作为起点
    if (queue.length === 0 && connectedNodes[0]) {
      colOf.set(connectedNodes[0].id, 0);
      queue.push(connectedNodes[0].id);
    }

    const tempIn = new Map(inDegree);
    const visited = new Set<string>();
    while (queue.length > 0) {
      const curr = queue.shift()!;
      visited.add(curr);
      const currCol = colOf.get(curr) ?? 0;
      for (const next of adj.get(curr) ?? []) {
        const nextCol = Math.max(colOf.get(next) ?? 0, currCol + 1);
        colOf.set(next, nextCol);
        const rem = (tempIn.get(next) ?? 1) - 1;
        tempIn.set(next, rem);
        if (rem <= 0 && !visited.has(next)) {
          queue.push(next);
        }
      }
    }

    for (const node of connectedNodes) {
      if (!colOf.has(node.id)) colOf.set(node.id, 0);
    }

    const columns = new Map<number, EditorNode[]>();
    for (const node of connectedNodes) {
      const c = colOf.get(node.id) ?? 0;
      const list = columns.get(c) ?? [];
      list.push(node);
      columns.set(c, list);
    }

    const sortedColKeys = [...columns.keys()].sort((a, b) => a - b);
    const COL_GAP = 96;
    const ROW_GAP = 56;
    const BASE_CENTER_Y = 260;

    let cursorX = 80;
    for (const colIdx of sortedColKeys) {
      const colNodes = columns.get(colIdx)!;
      // 同一列内按前驱平均 Y 顺序排序，减少连线交叉
      if (colIdx > 0) {
        colNodes.sort((a, b) => {
          const avgY = (n: EditorNode) => {
            const inc = inEdges.get(n.id) ?? [];
            if (!inc.length) return n.position.y;
            let sum = 0;
            for (const e of inc) {
              sum += result[e.source]?.y ?? nodeMap.get(e.source)?.position.y ?? 0;
            }
            return sum / inc.length;
          };
          return avgY(a) - avgY(b);
        });
      }

      const maxColW = Math.max(...colNodes.map((n) => getNodeSize(n).width));
      const totalH =
        colNodes.reduce((acc, n) => acc + getNodeSize(n).height, 0) +
        Math.max(0, colNodes.length - 1) * ROW_GAP;

      let cursorY = BASE_CENTER_Y - totalH / 2;

      // 主链水平拉直：当前列与前驱列均为单节点直连时，对齐端口 Y
      if (colNodes.length === 1) {
        const single = colNodes[0]!;
        const inc = inEdges.get(single.id) ?? [];
        if (inc.length === 1) {
          const edge = inc[0]!;
          const prevNode = nodeMap.get(edge.source);
          const prevColList = prevNode ? columns.get(colOf.get(prevNode.id) ?? -1) : undefined;
          if (prevNode && prevColList?.length === 1 && result[prevNode.id]) {
            const prevY =
              result[prevNode.id]!.y + resolveHandleOffsetY(prevNode, edge.sourceHandle);
            cursorY = prevY - resolveHandleOffsetY(single, edge.targetHandle);
          }
        }
      }

      for (const node of colNodes) {
        const size = getNodeSize(node);
        result[node.id] = {
          x: Math.round(cursorX / 10) * 10,
          y: Math.round(cursorY / 10) * 10,
        };
        mainMaxY = Math.max(mainMaxY, result[node.id]!.y + size.height);
        cursorY += size.height + ROW_GAP;
      }

      cursorX += maxColW + COL_GAP;
    }
  }

  // 孤立节点放在主图包围盒下方（间隔 88px），每行最多 4 个
  if (isolatedNodes.length > 0) {
    const startY = connectedNodes.length > 0 ? mainMaxY + 88 : 120;
    const ISO_COL_GAP = 64;
    const ISO_ROW_GAP = 56;
    const MAX_PER_ROW = 4;

    let rowY = startY;
    for (let i = 0; i < isolatedNodes.length; i += MAX_PER_ROW) {
      const rowNodes = isolatedNodes.slice(i, i + MAX_PER_ROW);
      let rowX = 80;
      let maxRowH = DEFAULT_NODE_HEIGHT;
      for (const node of rowNodes) {
        const size = getNodeSize(node);
        result[node.id] = {
          x: Math.round(rowX / 10) * 10,
          y: Math.round(rowY / 10) * 10,
        };
        rowX += size.width + ISO_COL_GAP;
        maxRowH = Math.max(maxRowH, size.height);
      }
      rowY += maxRowH + ISO_ROW_GAP;
    }
  }

  return result;
}

/**
 * 新建节点默认顺延对齐位置（放置在锚点节点右侧 +96px、同 Y 中心线，自动避让占用）
 */
export function computeNextNodePosition(
  anchorNode: EditorNode,
  allNodes: EditorNode[],
  gapX = 96,
): { x: number; y: number } {
  const anchorSize = getNodeSize(anchorNode);
  const targetX = Math.round((anchorNode.position.x + anchorSize.width + gapX) / 10) * 10;
  let targetY =
    Math.round((anchorNode.position.y + anchorSize.height / 2 - DEFAULT_NODE_HEIGHT / 2) / 10) * 10;

  const isOccupied = (x: number, y: number) =>
    allNodes.some((n) => {
      const s = getNodeSize(n);
      const overlapX =
        x < n.position.x + s.width + 24 && x + DEFAULT_NODE_WIDTH + 24 > n.position.x;
      const overlapY =
        y < n.position.y + s.height + 24 && y + DEFAULT_NODE_HEIGHT + 24 > n.position.y;
      return overlapX && overlapY;
    });

  let guard = 0;
  while (isOccupied(targetX, targetY) && guard < 12) {
    targetY += DEFAULT_NODE_HEIGHT + 40;
    guard += 1;
  }

  return { x: targetX, y: targetY };
}
