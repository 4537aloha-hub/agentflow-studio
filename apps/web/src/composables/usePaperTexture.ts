/**
 * 程序化皱纸折痕纹理生成器（零外部图片依赖）
 * 在应用初始化时通过离屏 <canvas> 绘制多面折痕、清晰折脊光影与纸纤维噪点，
 * 导出 dataURL 并注入全局 CSS 变量 `--paper-texture-url`。
 * 专用于前景纸片表面（mix-blend-mode: multiply, opacity: 0.38~0.44），确保折痕肉眼可见且文字 100% 清晰。
 */

let cachedTextureDataUrl: string | null = null;

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

export function generateCrumpledPaperDataUrl(size = 360): string {
  if (cachedTextureDataUrl) return cachedTextureDataUrl;
  if (typeof document === 'undefined') return '';

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    return '';
  }
  if (!ctx) return '';

  const rand = createSeededRandom(20261226);

  // 1. 纯白基底（配合 mix-blend-mode: multiply 保证暖白纸底不发灰）
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);

  // 2. 构建不规则折纸三角网格，绘制清晰可辨的纸面折痕光影
  const cols = 7;
  const rows = 7;
  const cellW = size / cols;
  const cellH = size / rows;
  const points: Array<Array<{ x: number; y: number }>> = [];

  for (let r = 0; r <= rows; r += 1) {
    const rowPts: Array<{ x: number; y: number }> = [];
    for (let c = 0; c <= cols; c += 1) {
      const jitterX = c === 0 || c === cols ? 0 : (rand() - 0.5) * cellW * 0.68;
      const jitterY = r === 0 || r === rows ? 0 : (rand() - 0.5) * cellH * 0.68;
      rowPts.push({
        x: c * cellW + jitterX,
        y: r * cellH + jitterY,
      });
    }
    points.push(rowPts);
  }

  // 三角折面（增强柔和明暗对比 208..255，在 multiply 0.40 下呈现真实的揉皱立体起伏）
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const p00 = points[r]![c]!;
      const p10 = points[r]![c + 1]!;
      const p01 = points[r + 1]![c]!;
      const p11 = points[r + 1]![c + 1]!;
      const flip = rand() > 0.5;

      const triangles = flip
        ? [
            [p00, p10, p11],
            [p00, p11, p01],
          ]
        : [
            [p00, p10, p01],
            [p10, p11, p01],
          ];

      for (const [a, b, d] of triangles) {
        if (!a || !b || !d) continue;
        const shade = Math.round(208 + rand() * 47);
        const warmR = Math.min(255, shade + 4);
        const warmG = Math.min(255, shade + 2);
        const warmB = Math.max(198, shade - 5);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(d.x, d.y);
        ctx.closePath();
        ctx.fillStyle = `rgba(${warmR}, ${warmG}, ${warmB}, 0.62)`;
        ctx.fill();
      }
    }
  }

  // 3. 主折痕线与次折痕线（暗脊 + 亮边配对，还原真实揉皱纸张折痕）
  for (let i = 0; i < 26; i += 1) {
    const x1 = rand() * size;
    const y1 = rand() * size;
    const angle = rand() * Math.PI * 2;
    const len = 48 + rand() * 140;
    const x2 = x1 + Math.cos(angle) * len;
    const y2 = y1 + Math.sin(angle) * len;

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = `rgba(92, 84, 72, ${(0.09 + rand() * 0.08).toFixed(3)})`;
    ctx.lineWidth = 0.9 + rand() * 0.8;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x1 + 1.2, y1 + 1.2);
    ctx.lineTo(x2 + 1.2, y2 + 1.2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 0.85;
    ctx.stroke();
  }

  // 4. 细腻纸纤维颗粒与微短纤维丝
  for (let i = 0; i < 680; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.5 + rand() * 1.1;
    const alpha = 0.028 + rand() * 0.036;
    ctx.fillStyle =
      rand() > 0.5
        ? `rgba(82, 75, 65, ${alpha.toFixed(3)})`
        : `rgba(148, 138, 122, ${alpha.toFixed(3)})`;
    ctx.fillRect(x, y, r, r);
  }

  for (let i = 0; i < 96; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const a = rand() * Math.PI * 2;
    const l = 3 + rand() * 9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    ctx.strokeStyle = `rgba(110, 102, 88, ${(0.045 + rand() * 0.04).toFixed(3)})`;
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }

  try {
    cachedTextureDataUrl = canvas.toDataURL('image/png');
  } catch {
    cachedTextureDataUrl = '';
  }
  return cachedTextureDataUrl;
}

export function initPaperTexture(): string {
  const url = generateCrumpledPaperDataUrl();
  if (url && typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--paper-texture-url', `url("${url}")`);
  }
  return url;
}

export function usePaperTexture() {
  const textureUrl = initPaperTexture();
  return {
    textureUrl,
    refresh: initPaperTexture,
  };
}
