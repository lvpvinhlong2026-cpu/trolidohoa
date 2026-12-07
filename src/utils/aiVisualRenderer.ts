import { analyzeFunction, BBTData, BBTPoint, parseFunctionCoeffs, renderBBTToCanvas } from './bbtEngine';
import { GraphConfig, renderGraphToCanvas } from './functionGraphEngine';
import { cropCanvasWithMargin } from './wordAutoCropExport';
import { MATH_FONT_FAMILIES, MathFontChoice, MathStrokeChoice } from '../components/MathFontSelector';

export interface VisualRenderOptions {
  fontChoice?: MathFontChoice;
  strokeChoice?: MathStrokeChoice;
  showGrid?: boolean;
  showExtrema?: boolean;
  showIntersections?: boolean;
  showAsymptotes?: boolean;
  isBoldLabels?: boolean;
  isItalicLabels?: boolean;
  fontSize?: number;
}

/**
 * Tự động tách các thẻ vẽ hình/đồ thị/BBT bị AI viết inline (cùng dòng với chữ) ra thành dòng riêng biệt
 * để bộ xem trước, bộ xuất Word Add-in và bộ xuất .docx nhận diện chính xác 100%.
 */
export function normalizeInlineVisualTags(text: string): string {
  if (!text) return text;
  // 1. Gộp các thẻ [VẼ_BBT: ...], [VẼ_ĐỒ_THỊ: ...], [VẼ_CỔNG_PARABOL: ...] nếu AI lỡ xuống dòng bên trong thẻ
  const collapsed = text
    .replace(/\r\n/g, '\n')
    .replace(
      /(\[(?:VẼ_ĐỒ_THỊ|VE_DO_THI|GRAPH|VẼ_BBT|VE_BBT|BBT|VẼ_CỔNG_PARABOL|VE_CONG_PARABOL|VẼ_PARABOL_THỰC_TẾ|VE_PARABOL_THUC_TE|PARABOLIC_ARCH)\s*:[\s\S]*?\])/gi,
      (match) => match.replace(/\s*\n+\s*/g, ' ; ')
    );

  // 2. Tách các thẻ bị viết inline (cùng dòng với chữ) ra thành 1 dòng riêng biệt
  return collapsed
    .replace(
      /([^\n])\s*(\[(?:VẼ_ĐỒ_THỊ|VE_DO_THI|GRAPH|VẼ_BBT|VE_BBT|BBT|VẼ_CỔNG_PARABOL|VE_CONG_PARABOL|VẼ_PARABOL_THỰC_TẾ|VE_PARABOL_THUC_TE|PARABOLIC_ARCH)\s*:[^\]]+\])/gi,
      '$1\n$2'
    )
    .replace(
      /(\[(?:VẼ_ĐỒ_THỊ|VE_DO_THI|GRAPH|VẼ_BBT|VE_BBT|BBT|VẼ_CỔNG_PARABOL|VE_CONG_PARABOL|VẼ_PARABOL_THỰC_TẾ|VE_PARABOL_THUC_TE|PARABOLIC_ARCH)\s*:[^\]]+\])\s*([^\n])/gi,
      '$1\n$2'
    );
}

function normalizeBbtToken(raw: string): string {
  return raw
    .replace(/\$/g, '')
    .replace(/\\infty/gi, '∞')
    .replace(/\+\s*inf(?:ty)?\b/gi, '+∞')
    .replace(/-\s*inf(?:ty)?\b/gi, '-∞')
    .replace(/\binf(?:ty)?\b/gi, '+∞')
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1/$2')
    .replace(/\s+/g, '')
    .trim();
}

/**
 * Phân tích mô tả bảng biến thiên dạng chữ do AI tự sinh (vd: "x | -inf, -1, 1, +inf y' | - | 0 | + | 0 | - y | -inf↗-2↘+inf↗+2↘-inf")
 * thành BBTData để render chuẩn 300 DPI.
 */
export function parseCustomBbtTableSpec(raw: string): BBTData | null {
  const s = raw.trim();
  if (!/(?:y|f)\s*(?:'|′|\^\\prime)/i.test(s) || !/[↗↘↑↓]|\\nearrow|\\searrow|\|/i.test(s)) {
    return null;
  }

  const normalized = s
    .replace(/\\nearrow|\\uparrow|↑/g, '↗')
    .replace(/\\searrow|\\downarrow|↓/g, '↘')
    .replace(/\\infty/gi, '∞')
    .replace(/\r\n/g, '\n');

  const yPrimeMatch = normalized.match(/(?:^|[\s|;])(?:y|f)\s*(?:'|′|\^\\prime)\s*(?:\(x\))?\s*\|/i);
  const yMatch = normalized.match(/(?:^|[\s|;])(?:y|f\s*\(x\))\s*\|/i);
  if (!yPrimeMatch || yPrimeMatch.index === undefined || !yMatch || yMatch.index === undefined) {
    return null;
  }

  const xPartRaw = normalized
    .slice(0, yPrimeMatch.index)
    .replace(/^\s*x\s*\|/i, '')
    .trim();
  const ypPartRaw = normalized
    .slice(yPrimeMatch.index + yPrimeMatch[0].length, yMatch.index)
    .trim();
  const yPartRaw = normalized
    .slice(yMatch.index + yMatch[0].length)
    .trim();

  const xTokens = xPartRaw
    .split(/[,|;]+/)
    .map(normalizeBbtToken)
    .filter(Boolean);
  if (xTokens.length < 2) return null;

  const ypTokens = ypPartRaw
    .split(/[|,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const signs: ('+' | '-')[] = [];
  const symbolsAtInternal: string[] = [];
  for (const tok of ypTokens) {
    if (tok === '+' || tok === '-') {
      signs.push(tok);
    } else if (tok === '0' || tok === '||' || tok === '∥' || tok.toLowerCase() === 'kxđ') {
      symbolsAtInternal.push(tok === '∥' || tok.toLowerCase() === 'kxđ' ? '||' : tok);
    }
  }

  const expectedIntervals = xTokens.length - 1;
  while (signs.length < expectedIntervals) {
    const prev = signs[signs.length - 1] ?? '+';
    signs.push(prev === '+' ? '-' : '+');
  }
  if (signs.length > expectedIntervals) {
    signs.length = expectedIntervals;
  }

  // Tách các giá trị trên dòng y (vd: +inf↘-5↗0↘-5↗+inf hoặc +∞, -5, 0, -5, +∞)
  const yRawItems = yPartRaw
    .replace(/[↗↘↑↓]/g, '|')
    .split(/[,|;]+/)
    .map(normalizeBbtToken)
    .filter(Boolean);

  const points: BBTPoint[] = xTokens.map((xLabel, idx) => {
    const isEndpoint = idx === 0 || idx === xTokens.length - 1;
    const yPrimeSymbol = isEndpoint ? '' : symbolsAtInternal[idx - 1] ?? '0';
    let yVal = yRawItems[idx] ?? '';

    // Luôn xác định yPos theo đúng dấu của y' (không bao giờ để mũi tên đi ngang hay ngược chiều)
    let yPos: 'top' | 'mid' | 'bottom' = 'mid';
    if (idx === 0) {
      yPos = signs[0] === '+' ? 'bottom' : 'top';
      if (!yVal || yVal === '+∞' || yVal === '-∞') {
        yVal = signs[0] === '+' ? '-∞' : '+∞';
      }
    } else if (idx === xTokens.length - 1) {
      const lastSign = signs[signs.length - 1];
      yPos = lastSign === '+' ? 'top' : 'bottom';
      if (!yVal || yVal === '+∞' || yVal === '-∞') {
        yVal = lastSign === '+' ? '+∞' : '-∞';
      }
    } else {
      const leftSign = signs[idx - 1];
      const rightSign = signs[idx];
      if (leftSign === '+' && rightSign === '-') yPos = 'top';
      else if (leftSign === '-' && rightSign === '+') yPos = 'bottom';
      else yPos = 'mid';
    }

    const pt: BBTPoint = {
      xLabel,
      yPrimeSymbol,
      yValue: yVal,
      yPos,
      isDoubleBar: yPrimeSymbol === '||',
    };
    if (pt.isDoubleBar) {
      const leftSign = signs[idx - 1];
      const rightSign = signs[idx];
      pt.leftLimit = leftSign === '+' ? '+∞' : '-∞';
      pt.rightLimit = rightSign === '+' ? '-∞' : '+∞';
    }
    return pt;
  });

  return {
    fnDisplay: 'y = f(x)',
    fnType: 'custom',
    points,
    intervals: signs.map((sign) => ({ sign })),
  };
}

export function normalizeMathExprForEngine(raw: string): string {
  return raw
    .replace(/^[yf]\s*\(?x?\)?\s*=\s*/i, '')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/−/g, '-')
    .replace(/×/g, '*')
    .replace(/·/g, '*')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildGraphConfigFromExpr(
  exprText: string,
  opts: VisualRenderOptions = {}
): GraphConfig {
  const {
    fontChoice = 'times',
    strokeChoice = 'standard',
    showGrid = true,
    showExtrema = true,
    showIntersections = true,
    showAsymptotes = true,
    isBoldLabels = true,
    isItalicLabels = true,
    fontSize = 12,
  } = opts;

  const parsed = parseFunctionCoeffs(exprText || 'x^3 - 3x + 2');
  let graphType: GraphConfig['type'] = 'cubic';
  let a = parsed.a;
  let b = parsed.b;
  let c = parsed.c;
  const d = parsed.d;
  const e = parsed.e;

  if (parsed.type === 'rational_1_1') {
    graphType = 'rational';
  } else if (parsed.type === 'rational_2_1') {
    graphType = 'rational_2_1';
  } else if (parsed.type === 'quartic') {
    graphType = 'quartic';
  } else if (parsed.type === 'quadratic') {
    graphType = 'quadratic';
  } else if (parsed.type === 'cubic' && Math.abs(parsed.a) < 1e-9 && Math.abs(parsed.b) > 1e-9) {
    graphType = 'quadratic';
    a = parsed.b;
    b = parsed.c;
    c = parsed.d;
  }

  let xMin = -5;
  let xMax = 5;
  let yMin = -5;
  let yMax = 5;

  if (graphType === 'quadratic' && Math.abs(a) > 1e-9) {
    const xv = -b / (2 * a);
    const yv = a * xv * xv + b * xv + c;
    const keyXs = [0, xv].filter((v) => Number.isFinite(v) && Math.abs(v) <= 20);
    const keyYs = [0, c, yv].filter((v) => Number.isFinite(v) && Math.abs(v) <= 20);
    for (const kx of keyXs) {
      if (kx < -4) xMin = Math.min(xMin, Math.floor(kx) - 1);
      if (kx > 4) xMax = Math.max(xMax, Math.ceil(kx) + 1);
    }
    for (const ky of keyYs) {
      if (ky < -4) yMin = Math.min(yMin, Math.floor(ky) - 1);
      if (ky > 4) yMax = Math.max(yMax, Math.ceil(ky) + 1);
    }
  }

  const curveWidth = strokeChoice === 'thin' ? 1.8 : strokeChoice === 'bold' ? 3.2 : 2.5;
  const fontFamily = fontChoice === 'latex' ? MATH_FONT_FAMILIES.latex : MATH_FONT_FAMILIES.times;

  return {
    type: graphType,
    a,
    b,
    c,
    d,
    e,
    xMin,
    xMax,
    yMin,
    yMax,
    showGrid,
    showExtrema,
    showIntersections,
    showOxIntersections: false,
    showAsymptotes,
    showExtremaDots: false,
    fontFamily,
    curveWidth,
    curveColor: '#000000',
    isBoldLabels,
    isItalic: isItalicLabels,
    fontSizeScale: fontSize / 12,
  };
}

/**
 * Render đồ thị hoặc Bảng biến thiên 300 DPI từ biểu thức hàm số.
 */
export async function renderAiVisualAsset(
  kind: 'graph' | 'bbt',
  exprText: string,
  opts: VisualRenderOptions = {}
): Promise<{ blob: Blob; dataUrl: string } | null> {
  try {
    const cleanExpr = normalizeMathExprForEngine(exprText);
    const offscreen = document.createElement('canvas');
    const fontFamily =
      opts.fontChoice === 'latex' ? MATH_FONT_FAMILIES.latex : MATH_FONT_FAMILIES.times;

    if (kind === 'graph') {
      const config = buildGraphConfigFromExpr(cleanExpr, opts);
      renderGraphToCanvas(config, offscreen, 2.4, {
        width: 420,
        height: 360,
        fontFamily,
      });
    } else {
      const customBbt = parseCustomBbtTableSpec(exprText);
      const bbtData = customBbt ?? analyzeFunction(cleanExpr || 'x^3 - 3x + 2');
      renderBBTToCanvas(bbtData, offscreen, 2.4, {
        fontFamily,
        strokeChoice: opts.strokeChoice ?? 'standard',
        isBold: true,
      });
    }

    const cropped = await cropCanvasWithMargin(offscreen, 24, 300);
    return { blob: cropped.blob, dataUrl: cropped.dataUrl };
  } catch {
    return null;
  }
}

const SECTION_HEADER_RE =
  /^\s*(?:\*\*|#{1,4}\s*)?(?:Câu|Bài|Ví dụ)\s+\d+|^\s*(?:\*\*|#{1,4}\s*)?PHẦN\s+[IVX]+/i;
const BBT_TAG_RE = /^\s*\[(?:VẼ_BBT|VE_BBT|BBT)\s*:\s*[^\]]+\]\s*$/im;
const DERIV_MARKER_RE = /(?:y|f|g|h)\s*(?:'|′|\^\\prime)/i;
const BBT_SYMBOL_RE = /\\infty|∞|\\nearrow|\\searrow|\\uparrow|\\downarrow|↗|↘|↑|↓/;
const MD_TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const MD_TABLE_SEP_RE = /^\s*\|[\s:|-]+\|\s*$/;

function normalizeTableFirstCell(rawCell: string): string {
  let cell = rawCell.trim();
  for (let i = 0; i < 4; i++) {
    const next = cell
      .replace(/\\(?:mathbf|mathrm|text|textit|textbf)\s*\{([^{}]*)\}/g, '$1')
      .replace(/[$*_`\s]/g, '');
    if (next === cell) break;
    cell = next;
  }
  return cell;
}

function isRedundantBbtMarkdownTable(tableLines: string[]): boolean {
  const blockText = tableLines.join('\n');
  const hasBbtSymbols = BBT_SYMBOL_RE.test(blockText);
  let hasXRow = false;
  let hasDerivRow = false;
  let hasYRow = false;

  for (const row of tableLines) {
    if (MD_TABLE_SEP_RE.test(row)) continue;
    const trimmed = row.trim().replace(/^\|/, '').replace(/\|$/, '');
    const firstCellRaw = trimmed.split('|')[0] ?? '';
    const firstCell = normalizeTableFirstCell(firstCellRaw);
    if (!firstCell) continue;

    if (/^[xt]$/i.test(firstCell)) {
      hasXRow = true;
    } else if (/^(?:y|f|g|h)(?:'|′|\^\\prime)(?:\([xt]\))?$/i.test(firstCell)) {
      hasDerivRow = true;
    } else if (/^(?:y|[fgh]\([xt]\))$/i.test(firstCell)) {
      hasYRow = true;
    }
  }

  return (hasXRow && hasDerivRow) || (hasYRow && hasBbtSymbols);
}

function sanitizeBbtSection(section: string): string {
  if (!BBT_TAG_RE.test(section)) return section;

  const stripBlockIfBbt = (block: string) =>
    DERIV_MARKER_RE.test(block) && BBT_SYMBOL_RE.test(block) ? '' : block;

  let cleaned = section
    .replace(/```[\s\S]*?```/g, stripBlockIfBbt)
    .replace(/\$\$[\s\S]*?\\begin\{(?:array|tabular)\}[\s\S]*?\$\$/g, stripBlockIfBbt)
    .replace(/\\\[[\s\S]*?\\begin\{(?:array|tabular)\}[\s\S]*?\\\]/g, stripBlockIfBbt);

  const lines = cleaned.split('\n');
  const outLines: string[] = [];
  let i = 0;

  while (i < lines.length) {
    if (MD_TABLE_ROW_RE.test(lines[i])) {
      const start = i;
      while (i < lines.length && MD_TABLE_ROW_RE.test(lines[i])) {
        i += 1;
      }
      const tableLines = lines.slice(start, i);
      if (tableLines.length >= 2 && isRedundantBbtMarkdownTable(tableLines)) {
        continue;
      }
      outLines.push(...tableLines);
    } else {
      outLines.push(lines[i]);
      i += 1;
    }
  }

  return outLines.join('\n').replace(/\n{3,}/g, '\n\n');
}

/**
 * Loại bỏ bảng biến thiên dạng Markdown/LaTeX/ASCII dư thừa khi câu hỏi đã có thẻ [VẼ_BBT: ...]
 * để tránh hiển thị trùng lặp bên dưới ảnh BBT 300 DPI.
 */
export function stripRedundantMarkdownBbt(text: string): string {
  if (!text) return text;
  const normalized = normalizeInlineVisualTags(text);
  const lines = normalized.split('\n');
  const sections: string[][] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (SECTION_HEADER_RE.test(line) && current.length > 0) {
      sections.push(current);
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) {
    sections.push(current);
  }

  return sections
    .map((sec) => sanitizeBbtSection(sec.join('\n')))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface ParabolicArchSpec {
  width: number;
  height: number;
  hideWidth?: boolean;
  hideHeight?: boolean;
  innerWidth?: number;
  innerHeight?: number;
  hideInnerWidth?: boolean;
  hideInnerHeight?: boolean;
  pointDist?: number;
  pointHeight?: number;
  hidePointHeight?: boolean;
  labels: string[];
  unit: string;
  showAxes: boolean;
}

function formatArchDim(val: number): string {
  if (!Number.isFinite(val)) return '';
  if (Math.abs(val - Math.round(val)) < 1e-4) {
    return String(Math.round(val));
  }
  return (Math.round(val * 100) / 100).toString();
}

function parseArchPositiveNum(raw: string): number | undefined {
  const cleaned = raw.trim().replace(',', '.');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

function parseArchBool(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'yes';
}

/**
 * Phân tích cú pháp [VẼ_CỔNG_PARABOL: width=8 | height=? | innerWidth=4 | innerHeight=3 | labels=A,B,C,D | unit=m]
 * và tự động giải chính xác ẩn số theo phương trình parabol y = H(1 - 4x²/W²).
 */
export function parseParabolicArchTag(rawSpec: string): ParabolicArchSpec | null {
  if (!rawSpec || !rawSpec.trim()) return null;

  let width: number | undefined;
  let height: number | undefined;
  let innerWidth: number | undefined;
  let innerHeight: number | undefined;
  let pointDist: number | undefined;
  let pointHeight: number | undefined;

  let hideWidth = false;
  let hideHeight = false;
  let hideInnerWidth = false;
  let hideInnerHeight = false;
  let hidePointHeight = false;
  let labels = ['A', 'B', 'C', 'D'];
  let unit = 'm';
  let showAxes = true;

  const parts = rawSpec.split(/[|;]+/);
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim().toLowerCase();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;

    if (key === 'width' || key === 'w_all' || key === 'ab') {
      if (val === '?') hideWidth = true;
      else width = parseArchPositiveNum(val);
    } else if (key === 'height' || key === 'h_all' || key === 'peak') {
      if (val === '?') hideHeight = true;
      else height = parseArchPositiveNum(val);
    } else if (key === 'innerwidth' || key === 'w' || key === 'cd') {
      if (val === '?') hideInnerWidth = true;
      else innerWidth = parseArchPositiveNum(val);
    } else if (key === 'innerheight' || key === 'h') {
      if (val === '?') hideInnerHeight = true;
      else innerHeight = parseArchPositiveNum(val);
    } else if (key === 'pointdist' || key === 'd' || key === 'dist') {
      pointDist = parseArchPositiveNum(val);
    } else if (key === 'pointheight' || key === 'hm') {
      if (val === '?') hidePointHeight = true;
      else pointHeight = parseArchPositiveNum(val);
    } else if (key === 'hideheight') {
      hideHeight = parseArchBool(val);
    } else if (key === 'hidewidth') {
      hideWidth = parseArchBool(val);
    } else if (key === 'hideinnerwidth') {
      hideInnerWidth = parseArchBool(val);
    } else if (key === 'hideinnerheight') {
      hideInnerHeight = parseArchBool(val);
    } else if (key === 'hidepointheight') {
      hidePointHeight = parseArchBool(val);
    } else if (key === 'labels') {
      const parsedLabels = val
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parsedLabels.length > 0) labels = parsedLabels;
    } else if (key === 'unit') {
      unit = val.toLowerCase() === 'none' ? '' : val;
    } else if (key === 'showaxes') {
      showAxes = !(val.toLowerCase() === 'false' || val === '0');
    }
  }

  const resolvedWidth = width && Number.isFinite(width) && width > 0 ? width : 8;
  let resolvedHeight = height && Number.isFinite(height) && height > 0 ? height : undefined;

  if (pointDist !== undefined && pointDist > 0 && pointDist < resolvedWidth) {
    const xM = -resolvedWidth / 2 + pointDist;
    const ratio = (2 * xM) / resolvedWidth;
    const factor = 1 - ratio * ratio;
    const targetPointH = pointHeight ?? innerHeight;

    if (factor > 1e-6) {
      if ((!resolvedHeight || hideHeight) && targetPointH !== undefined && targetPointH > 0) {
        resolvedHeight = targetPointH / factor;
        pointHeight = targetPointH;
      } else {
        if (!resolvedHeight) resolvedHeight = resolvedWidth / 2;
        pointHeight = resolvedHeight * factor;
      }
    }
    innerWidth = undefined;
    innerHeight = undefined;
  } else if (
    (innerWidth !== undefined && innerWidth > 0 && innerWidth < resolvedWidth) ||
    (innerHeight !== undefined && innerHeight > 0)
  ) {
    if (
      innerWidth !== undefined &&
      innerWidth > 0 &&
      innerWidth < resolvedWidth &&
      innerHeight !== undefined &&
      innerHeight > 0
    ) {
      const ratio = innerWidth / resolvedWidth;
      const factor = 1 - ratio * ratio;
      if (factor > 1e-6) {
        if (!resolvedHeight || hideHeight) {
          resolvedHeight = innerHeight / factor;
        } else {
          innerHeight = resolvedHeight * factor;
        }
      }
    } else if (
      resolvedHeight !== undefined &&
      resolvedHeight > 0 &&
      innerWidth !== undefined &&
      innerWidth > 0 &&
      innerWidth < resolvedWidth
    ) {
      const ratio = innerWidth / resolvedWidth;
      innerHeight = resolvedHeight * (1 - ratio * ratio);
    } else if (
      resolvedHeight !== undefined &&
      resolvedHeight > 0 &&
      innerHeight !== undefined &&
      innerHeight > 0 &&
      innerHeight < resolvedHeight
    ) {
      innerWidth = resolvedWidth * Math.sqrt(1 - innerHeight / resolvedHeight);
    }
  }

  if (!resolvedHeight || !Number.isFinite(resolvedHeight) || resolvedHeight <= 0) {
    resolvedHeight = resolvedWidth / 2;
  }
  if (!Number.isFinite(resolvedWidth) || resolvedWidth <= 0) {
    return null;
  }

  return {
    width: resolvedWidth,
    height: resolvedHeight,
    hideWidth,
    hideHeight,
    innerWidth,
    innerHeight,
    hideInnerWidth,
    hideInnerHeight,
    pointDist,
    pointHeight,
    hidePointHeight,
    labels,
    unit,
    showAxes,
  };
}

function drawArchArrowHead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size = 8
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, -size * 0.42);
  ctx.lineTo(-size * 0.78, 0);
  ctx.lineTo(-size, size * 0.42);
  ctx.closePath();
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.restore();
}

function drawArchDoubleArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number
) {
  ctx.save();
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  const angle = Math.atan2(y2 - y1, x2 - x1);
  drawArchArrowHead(ctx, x2, y2, angle, 7);
  drawArchArrowHead(ctx, x1, y1, angle + Math.PI, 7);
  ctx.restore();
}

function drawHaloText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  opts: {
    font: string;
    align?: CanvasTextAlign;
    baseline?: CanvasTextBaseline;
    color?: string;
    haloWidth?: number;
  }
) {
  ctx.save();
  ctx.font = opts.font;
  ctx.textAlign = opts.align ?? 'center';
  ctx.textBaseline = opts.baseline ?? 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = opts.haloWidth ?? 3.6;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = opts.color ?? '#000000';
  ctx.fillText(text, x, y);
  ctx.restore();
}

/**
 * Vẽ hình cổng parabol chuẩn toán học 100% lên Canvas (đen trắng chuẩn SGK, 300 DPI).
 */
export function renderParabolicArchToCanvas(
  spec: ParabolicArchSpec,
  canvas: HTMLCanvasElement,
  dpiScale = 2.4
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const width = 460;
  const height = 320;
  canvas.width = Math.round(width * dpiScale);
  canvas.height = Math.round(height * dpiScale);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  ctx.save();
  ctx.scale(dpiScale, dpiScale);

  // Nền trắng tinh khiết
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  const fontFam = MATH_FONT_FAMILIES.times;
  const plotW = 300;
  const plotH = 185;
  const originX = 215;
  const baseY = 248;

  const aspect = spec.height / spec.width;
  let scaleX: number;
  let scaleY: number;
  if (aspect >= 0.25 && aspect <= 1.4) {
    const iso = Math.min(plotW / spec.width, plotH / spec.height);
    scaleX = iso;
    scaleY = iso;
  } else if (aspect < 0.25) {
    scaleX = plotW / spec.width;
    scaleY = Math.min(plotH / spec.height, scaleX * 0.4);
  } else {
    scaleY = plotH / spec.height;
    scaleX = Math.min(plotW / spec.width, scaleY / 1.15);
  }

  const toX = (mx: number) => originX + mx * scaleX;
  const toY = (my: number) => baseY - my * scaleY;

  const xLeft = toX(-spec.width / 2);
  const xRight = toX(spec.width / 2);
  const yPeak = toY(spec.height);
  const unitSuffix = spec.unit ? ` ${spec.unit}` : '';

  // 1. Hình chữ nhật nội tiếp (giàn giáo / khung cửa / xe tải) nếu có
  if (
    spec.innerWidth !== undefined &&
    spec.innerHeight !== undefined &&
    spec.innerWidth > 0 &&
    spec.innerHeight > 0
  ) {
    const xC = toX(-spec.innerWidth / 2);
    const xD = toX(spec.innerWidth / 2);
    const yTop = toY(spec.innerHeight);

    ctx.save();
    ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.fillRect(xC, yTop, xD - xC, baseY - yTop);

    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(xC, baseY);
    ctx.lineTo(xC, yTop);
    ctx.lineTo(xD, yTop);
    ctx.lineTo(xD, baseY);
    ctx.stroke();
    ctx.restore();
  }

  // 2. Đường mặt đất / Hệ trục tọa độ Oxy
  ctx.save();
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1.6;
  const xAxisStart = Math.max(18, xLeft - 38);
  const xAxisEnd = Math.min(width - 18, xRight + 48);
  ctx.beginPath();
  ctx.moveTo(xAxisStart, baseY);
  ctx.lineTo(xAxisEnd, baseY);
  ctx.stroke();

  if (spec.showAxes) {
    drawArchArrowHead(ctx, xAxisEnd, baseY, 0, 8.5);
    const yAxisTop = Math.max(16, yPeak - 34);
    const yAxisBottom = baseY + 18;
    ctx.beginPath();
    ctx.moveTo(originX, yAxisBottom);
    ctx.lineTo(originX, yAxisTop);
    ctx.stroke();
    drawArchArrowHead(ctx, originX, yAxisTop, -Math.PI / 2, 8.5);

    drawHaloText(ctx, 'x', xAxisEnd - 2, baseY + 14, {
      font: `italic bold 16px ${fontFam}`,
    });
    drawHaloText(ctx, 'y', originX - 14, yAxisTop + 6, {
      font: `italic bold 16px ${fontFam}`,
    });
    drawHaloText(ctx, 'O', originX - 11, baseY + 13, {
      font: `italic bold 15px ${fontFam}`,
    });
  }
  ctx.restore();

  // 3. Vẽ đường cong Parabol chính xác theo y = H(1 - 4x²/W²)
  ctx.save();
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  const steps = 160;
  for (let i = 0; i <= steps; i++) {
    const t = -1 + (2 * i) / steps;
    const mx = (t * spec.width) / 2;
    const my = spec.height * (1 - t * t);
    const sx = toX(mx);
    const sy = toY(my);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.stroke();
  ctx.restore();

  // 4. Các chấm điểm & nhãn chân cổng A, B và đỉnh I
  const labelA = spec.labels[0] || 'A';
  const labelB = spec.labels[1] || 'B';
  const labelVertex = 'I';

  const drawDot = (sx: number, sy: number) => {
    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  drawDot(xLeft, baseY);
  drawDot(xRight, baseY);
  drawDot(originX, yPeak);

  drawHaloText(ctx, labelA, xLeft - 10, baseY + 14, {
    font: `italic bold 15px ${fontFam}`,
  });
  drawHaloText(ctx, labelB, xRight + 10, baseY + 14, {
    font: `italic bold 15px ${fontFam}`,
  });
  drawHaloText(ctx, labelVertex, originX + 12, yPeak - 11, {
    font: `italic bold 15px ${fontFam}`,
  });

  // 5. Đường gióng & kích thước chiều cao tổng thể (bên phải)
  const xDim = Math.min(width - 42, xRight + 26);
  ctx.save();
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.0;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(originX, yPeak);
  ctx.lineTo(xDim + 6, yPeak);
  ctx.stroke();
  ctx.restore();

  drawArchDoubleArrow(ctx, xDim, baseY, xDim, yPeak);
  const hLabel = spec.hideHeight ? 'H = ?' : `${formatArchDim(spec.height)}${unitSuffix}`;
  drawHaloText(ctx, hLabel, xDim + 8, (baseY + yPeak) / 2, {
    font: `bold 13px ${fontFam}`,
    align: 'left',
  });

  // 6. Đường gióng & kích thước bề rộng tổng thể AB (phía dưới)
  const yDimBottom = baseY + 40;
  ctx.save();
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.0;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(xLeft, baseY + 4);
  ctx.lineTo(xLeft, yDimBottom + 5);
  ctx.moveTo(xRight, baseY + 4);
  ctx.lineTo(xRight, yDimBottom + 5);
  ctx.stroke();
  ctx.restore();

  drawArchDoubleArrow(ctx, xLeft, yDimBottom, xRight, yDimBottom);
  const wLabel = spec.hideWidth
    ? `${labelA}${labelB} = ?`
    : `${formatArchDim(spec.width)}${unitSuffix}`;
  drawHaloText(ctx, wLabel, originX, yDimBottom + 13, {
    font: `bold 13px ${fontFam}`,
  });

  // 7. Nhãn & kích thước hình chữ nhật nội tiếp HOẶC điểm đo đơn lẻ M
  if (
    spec.innerWidth !== undefined &&
    spec.innerHeight !== undefined &&
    spec.innerWidth > 0 &&
    spec.innerHeight > 0
  ) {
    const xC = toX(-spec.innerWidth / 2);
    const xD = toX(spec.innerWidth / 2);
    const yTop = toY(spec.innerHeight);
    const labelC = spec.labels[2] || 'C';
    const labelD = spec.labels[3] || 'D';

    drawDot(xC, baseY);
    drawDot(xD, baseY);
    drawDot(xC, yTop);
    drawDot(xD, yTop);

    drawHaloText(ctx, labelC, xC, baseY + 15, {
      font: `italic bold 15px ${fontFam}`,
    });
    drawHaloText(ctx, labelD, xD, baseY + 15, {
      font: `italic bold 15px ${fontFam}`,
    });

    // Bề rộng phần nội tiếp CD
    const yInnerDim = yTop + Math.min(18, Math.max(11, (baseY - yTop) * 0.25));
    drawArchDoubleArrow(ctx, xC, yInnerDim, xD, yInnerDim);
    const innerWText = spec.hideInnerWidth
      ? '?'
      : `${formatArchDim(spec.innerWidth)}${unitSuffix}`;
    drawHaloText(ctx, innerWText, originX, yInnerDim + 12, {
      font: `bold 12.5px ${fontFam}`,
    });

    // Chiều cao h cạnh bên phải hình chữ nhật
    const innerHText = spec.hideInnerHeight
      ? 'h = ?'
      : `${formatArchDim(spec.innerHeight)}${unitSuffix}`;
    drawHaloText(ctx, innerHText, xD - 8, (baseY + yTop) / 2, {
      font: `bold 12.5px ${fontFam}`,
      align: 'right',
    });
  } else if (
    spec.pointDist !== undefined &&
    spec.pointHeight !== undefined &&
    spec.pointDist > 0 &&
    spec.pointDist < spec.width
  ) {
    const xMVal = -spec.width / 2 + spec.pointDist;
    const xM = toX(xMVal);
    const yM = toY(spec.pointHeight);
    const labelM = spec.labels[2] || 'M';

    // Đường gióng thẳng đứng nét đứt từ M xuống mặt đất + ký hiệu góc vuông
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(xM, yM);
    ctx.lineTo(xM, baseY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1.0;
    const sq = 7;
    const dir = xMVal >= 0 ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(xM + dir * sq, baseY);
    ctx.lineTo(xM + dir * sq, baseY - sq);
    ctx.lineTo(xM, baseY - sq);
    ctx.stroke();
    ctx.restore();

    drawDot(xM, yM);
    drawDot(xM, baseY);

    const mAlign: CanvasTextAlign = xMVal < 0 ? 'right' : 'left';
    const mDx = xMVal < 0 ? -8 : 8;
    drawHaloText(ctx, labelM, xM + mDx, yM - 8, {
      font: `italic bold 15px ${fontFam}`,
      align: mAlign,
    });

    const pHText = spec.hidePointHeight
      ? '?'
      : `${formatArchDim(spec.pointHeight)}${unitSuffix}`;
    drawHaloText(ctx, pHText, xM + (xMVal < 0 ? 7 : -7), (baseY + yM) / 2, {
      font: `bold 12.5px ${fontFam}`,
      align: xMVal < 0 ? 'left' : 'right',
    });

    // Khoảng cách ngang từ chân cổng A đến điểm đo
    const yDistDim = baseY + 21;
    drawArchDoubleArrow(ctx, xLeft, yDistDim, xM, yDistDim);
    drawHaloText(
      ctx,
      `${formatArchDim(spec.pointDist)}${unitSuffix}`,
      (xLeft + xM) / 2,
      yDistDim - 10,
      { font: `bold 12px ${fontFam}` }
    );
  }

  ctx.restore();
}

/**
 * Render thẻ [VẼ_CỔNG_PARABOL: ...] thành ảnh PNG 300 DPI sắc nét.
 */
export async function renderParabolicArchAsset(
  rawSpec: string
): Promise<{ blob: Blob; dataUrl: string } | null> {
  const spec = parseParabolicArchTag(rawSpec);
  if (!spec) return null;

  try {
    const offscreen = document.createElement('canvas');
    renderParabolicArchToCanvas(spec, offscreen, 2.4);
    const cropped = await cropCanvasWithMargin(offscreen, 24, 300);
    return { blob: cropped.blob, dataUrl: cropped.dataUrl };
  } catch {
    return null;
  }
}
