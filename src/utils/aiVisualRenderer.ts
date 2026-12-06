import { analyzeFunction, parseFunctionCoeffs, renderBBTToCanvas } from './bbtEngine';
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
  } else if (parsed.type === 'cubic' && Math.abs(parsed.a) < 1e-9 && Math.abs(parsed.b) > 1e-9) {
    graphType = 'quadratic';
    a = parsed.b;
    b = parsed.c;
    c = parsed.d;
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
    xMin: -5,
    xMax: 5,
    yMin: -5,
    yMax: 5,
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
      const bbtData = analyzeFunction(cleanExpr || 'x^3 - 3x + 2');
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
