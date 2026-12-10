import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  TrendingUp,
  Table,
  ImagePlus,
  CheckCircle2,
  AlertCircle,
  Copy,
  Download,
  ExternalLink,
  ScanText,
  Sparkles,
  FileCheck2,
  ClipboardPaste,
  Wand2,
  ChevronDown,
  ChevronUp,
  Upload,
  X,
  Loader2,
  GitFork,
  ClipboardList
} from 'lucide-react';
import AiAssistantPanel from './AiAssistantPanel';
import WorksheetBuilderPanel from './WorksheetBuilderPanel';

const InequalityGraphTool = lazy(() => import('../components/InequalityGraphTool'));
const NumberLineTool = lazy(() => import('../components/NumberLineTool'));
const TableVariationTool = lazy(() => import('../components/TableVariationTool'));
const ProbabilityTreeEditor = lazy(() => import('../components/ProbabilityTreeEditor'));
const AnalysisTreeEditor = lazy(() => import('../components/AnalysisTreeEditor'));
import {
  analyzeFunction,
  parseFunctionCoeffs,
  renderBBTToCanvas
} from '../utils/bbtEngine';
import {
  GraphConfig,
  GraphLabelHitbox,
  renderGraphToCanvas
} from '../utils/functionGraphEngine';
import { cropCanvasWithMargin } from '../utils/wordAutoCropExport';
import {
  AiCalibrationResult,
  calibrateStyleFromSampleImage,
  fileToDataUrl
} from '../utils/aiStyleCalibrator';
import MathFontSelector, { MATH_FONT_FAMILIES, MathFontChoice, MathStrokeChoice } from '../components/MathFontSelector';
import {
  getSelectedTextFromWord,
  initOffice,
  insertPngBlobIntoWord,
  normalizeWordMathExpression,
  OfficeStatus
} from './officeBridge';

type AddinTab = 'graph' | 'bbt' | 'tree' | 'ai' | 'worksheet';
type GraphSubMode = 'oxy' | 'inequality' | 'number_line';
type BbtSubMode = 'auto' | 'custom';
type TreeSubMode = 'prob_tree' | 'analysis_tree';

const PRESET_FUNCTIONS = [
  { label: 'Bậc 3', expr: 'x^3 - 3x + 2' },
  { label: 'Trùng phương', expr: 'x^4 - 2x^2 - 3' },
  { label: 'Phân thức 1/1', expr: '(2x - 1)/(x - 1)' },
  { label: 'Phân thức 2/1', expr: '(x^2 - 2x + 2)/(x - 1)' },
  { label: 'Parabol', expr: 'x^2 - 4x + 3' },
];

export default function WordAddinApp() {
  const [officeStatus, setOfficeStatus] = useState<OfficeStatus>({ ready: false, isWordHost: false });
  const [activeTab, setActiveTab] = useState<AddinTab>('graph');
  const [graphSubMode, setGraphSubMode] = useState<GraphSubMode>('oxy');
  const [bbtSubMode, setBbtSubMode] = useState<BbtSubMode>('auto');
  const [treeSubMode, setTreeSubMode] = useState<TreeSubMode>('prob_tree');
  const [expression, setExpression] = useState<string>('x^3 - 3x + 2');

  // Tùy chọn đồ thị
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showExtrema, setShowExtrema] = useState<boolean>(true);
  const [showIntersections, setShowIntersections] = useState<boolean>(true);
  const [showAsymptotes, setShowAsymptotes] = useState<boolean>(true);
  const [axisBounds, setAxisBounds] = useState<{ xMin: number; xMax: number; yMin: number; yMax: number }>({
    xMin: -5,
    xMax: 5,
    yMin: -5,
    yMax: 5,
  });
  const [labelHitboxes, setLabelHitboxes] = useState<GraphLabelHitbox[]>([]);
  const [hoveredLabelId, setHoveredLabelId] = useState<string | null>(null);
  const [originOffset, setOriginOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [axisLabelXOffset, setAxisLabelXOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [axisLabelYOffset, setAxisLabelYOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [oxLabelOffsets, setOxLabelOffsets] = useState<Record<string, { offsetX?: number; offsetY?: number }>>({});
  const [oyLabelOffsets, setOyLabelOffsets] = useState<Record<string, { offsetX?: number; offsetY?: number }>>({});
  const [dragState, setDragState] = useState<{
    active: boolean;
    hitbox: GraphLabelHitbox;
    startMouseX: number;
    startMouseY: number;
    initialOffset: { x: number; y: number };
  } | null>(null);
  const [curveColor, setCurveColor] = useState<string>('#000000');
  const [showExtremaDots, setShowExtremaDots] = useState<boolean>(false);
  const [isBoldLabels, setIsBoldLabels] = useState<boolean>(true);
  const [isItalicLabels, setIsItalicLabels] = useState<boolean>(true);

  // Tùy chọn chung (Phông, Cỡ chữ & Nét)
  const [fontChoice, setFontChoice] = useState<MathFontChoice>('times');
  const [fontSize, setFontSize] = useState<number>(12);
  const [strokeChoice, setStrokeChoice] = useState<MathStrokeChoice>('standard');

  // Trạng thái AI Cân chỉnh theo mẫu tải lên
  const [showAiPanel, setShowAiPanel] = useState<boolean>(false);
  const [sampleImageDataUrl, setSampleImageDataUrl] = useState<string | null>(null);
  const [detectExpression, setDetectExpression] = useState<boolean>(true);
  const [isCalibrating, setIsCalibrating] = useState<boolean>(false);
  const [aiResult, setAiResult] = useState<AiCalibrationResult | null>(null);

  // Tùy chọn chèn Word
  const [widthCm, setWidthCm] = useState<number>(8);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  // Ảnh upload/clipboard ở tab "Khác"
  const [customImageBlob, setCustomImageBlob] = useState<Blob | null>(null);
  const [customImageUrl, setCustomImageUrl] = useState<string | null>(null);

  const graphCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bbtCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const embeddedContainerRef = useRef<HTMLDivElement | null>(null);

  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  // Khởi tạo Office.js khi mount
  useEffect(() => {
    initOffice().then((status) => {
      setOfficeStatus(status);
    });
  }, []);

  const buildGraphConfig = (exprText: string): GraphConfig => {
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

    const curveWidth = strokeChoice === 'thin' ? 1.8 : strokeChoice === 'bold' ? 3.2 : 2.5;
    const fontFamily = fontChoice === 'latex' ? MATH_FONT_FAMILIES.latex : MATH_FONT_FAMILIES.times;

    return {
      type: graphType,
      a,
      b,
      c,
      d,
      e,
      xMin: axisBounds.xMin,
      xMax: axisBounds.xMax,
      yMin: axisBounds.yMin,
      yMax: axisBounds.yMax,
      showGrid,
      showExtrema,
      showIntersections,
      showAsymptotes,
      showExtremaDots,
      fontFamily,
      curveWidth,
      curveColor,
      isBoldLabels,
      isItalic: isItalicLabels,
      fontSizeScale: fontSize / 12,
      originOffset,
      axisLabelXOffset,
      axisLabelYOffset,
      oxLabelOffsets,
      oyLabelOffsets,
    };
  };

  const renderVisualBlob = async (kind: 'graph' | 'bbt', exprText: string): Promise<Blob | null> => {
    try {
      const cleanExpr = normalizeWordMathExpression(exprText);
      const offscreen = document.createElement('canvas');
      const fontFamily = fontChoice === 'latex' ? MATH_FONT_FAMILIES.latex : MATH_FONT_FAMILIES.times;

      if (kind === 'graph') {
        const config = buildGraphConfig(cleanExpr);
        config.showOxIntersections = false;
        renderGraphToCanvas(config, offscreen, 2.4, {
          width: 420,
          height: 360,
          fontFamily,
        });
      } else {
        const bbtData = analyzeFunction(cleanExpr || 'x^3 - 3x + 2');
        renderBBTToCanvas(bbtData, offscreen, 2.4, {
          fontFamily,
          strokeChoice,
          isBold: true,
        });
      }

      const cropped = await cropCanvasWithMargin(offscreen, 24, 300);
      return cropped.blob;
    } catch {
      return null;
    }
  };

  // Vẽ lại Đồ thị 2D khi tham số thay đổi
  useEffect(() => {
    if (activeTab !== 'graph' || !graphCanvasRef.current) return;
    try {
      setRenderError(null);
      const fontFamily = fontChoice === 'latex' ? MATH_FONT_FAMILIES.latex : MATH_FONT_FAMILIES.times;
      const config = buildGraphConfig(expression || 'x^3 - 3x + 2');

      const res = renderGraphToCanvas(config, graphCanvasRef.current, 2.4, {
        width: 420,
        height: 360,
        fontFamily,
      });
      if (res && res.hitboxes) {
        setLabelHitboxes(res.hitboxes);
      }
    } catch (err: any) {
      setRenderError(err?.message || 'Không thể phân tích biểu thức hàm số.');
    }
  }, [
    activeTab,
    graphSubMode,
    expression,
    showGrid,
    showExtrema,
    showIntersections,
    showAsymptotes,
    showExtremaDots,
    axisBounds,
    curveColor,
    isBoldLabels,
    isItalicLabels,
    fontChoice,
    fontSize,
    strokeChoice,
    originOffset,
    axisLabelXOffset,
    axisLabelYOffset,
    oxLabelOffsets,
    oyLabelOffsets,
  ]);

  // Vẽ lại Bảng biến thiên khi tham số thay đổi
  useEffect(() => {
    if (activeTab !== 'bbt' || bbtSubMode !== 'auto' || !bbtCanvasRef.current) return;
    try {
      setRenderError(null);
      const bbtData = analyzeFunction(expression || 'x^3 - 3x + 2');
      const fontFamily = fontChoice === 'latex' ? MATH_FONT_FAMILIES.latex : MATH_FONT_FAMILIES.times;
      renderBBTToCanvas(bbtData, bbtCanvasRef.current, 2.4, {
        fontFamily,
        strokeChoice,
        isBold: isBoldLabels,
        isItalic: isItalicLabels,
        fontSizeScale: fontSize / 12,
      });
    } catch (err: any) {
      setRenderError(err?.message || 'Không thể lập bảng biến thiên cho biểu thức này.');
    }
  }, [activeTab, bbtSubMode, expression, fontChoice, fontSize, strokeChoice, isBoldLabels, isItalicLabels]);

  // Lấy hàm số đang bôi đen trong Word
  const handleReadFromWord = async () => {
    try {
      const text = await getSelectedTextFromWord();
      if (!text) {
        showToast('Hãy bôi đen một hàm số trong Word (vd: y = x^3 - 3x + 2) rồi bấm lại.', 'info');
        return;
      }
      const normalized = normalizeWordMathExpression(text);
      setExpression(normalized);
      showToast(`Đã nhận biểu thức: ${normalized}`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Không thể đọc vùng chọn từ Word.', 'error');
    }
  };

  // Chuyển SVG sang Canvas để xuất PNG 300 DPI
  const svgToCanvas = (svgEl: SVGSVGElement): Promise<HTMLCanvasElement> => {
    return new Promise((resolve, reject) => {
      const rect = svgEl.getBoundingClientRect();
      const width = Math.max(Math.round(rect.width || Number(svgEl.getAttribute('width')) || 600), 200);
      const height = Math.max(Math.round(rect.height || Number(svgEl.getAttribute('height')) || 400), 150);
      const clone = svgEl.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('width', String(width));
      clone.setAttribute('height', String(height));
      if (!clone.getAttribute('xmlns')) {
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      }

      const xml = new XMLSerializer().serializeToString(clone);
      const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        const scale = 2.5;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Không thể khởi tạo Canvas từ SVG.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(url);
        resolve(canvas);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Không thể chuyển sơ đồ SVG sang ảnh PNG.'));
      };
      img.src = url;
    });
  };

  // Lấy Blob ảnh 300 DPI của tab hiện tại
  const getCurrentExportBlob = async (): Promise<Blob> => {
    let targetCanvas: HTMLCanvasElement | null = null;
    if (activeTab === 'graph' && graphSubMode === 'oxy') {
      targetCanvas = graphCanvasRef.current;
    } else if (embeddedContainerRef.current) {
      const domExportEl = embeddedContainerRef.current.querySelector('[data-word-export="dom"]') as HTMLElement | null;
      if (domExportEl) {
        const { toCanvas } = await import('html-to-image');
        targetCanvas = await toCanvas(domExportEl, {
          backgroundColor: '#ffffff',
          pixelRatio: 3,
        });
      }
      if (!targetCanvas) {
        targetCanvas = embeddedContainerRef.current.querySelector('canvas');
      }
      if (!targetCanvas) {
        const explicitSvg = embeddedContainerRef.current.querySelector('svg[data-word-export="svg"]') as SVGSVGElement | null;
        const fallbackSvg = explicitSvg
          ? explicitSvg
          : Array.from(
              embeddedContainerRef.current.querySelectorAll('svg') as NodeListOf<SVGSVGElement>
            ).find(
              (el) => !el.classList.contains('lucide') && el.getBoundingClientRect().width >= 100
            ) ?? null;
        if (fallbackSvg) {
          targetCanvas = await svgToCanvas(fallbackSvg as SVGSVGElement);
        }
      }
    }

    if (!targetCanvas) {
      throw new Error('Không tìm thấy vùng vẽ để xuất ảnh.');
    }
    const cropped = await cropCanvasWithMargin(targetCanvas, 24, 300);
    return cropped.blob;
  };

  // Kéo thả chữ (O, x, y) và các số trên đồ thị Oxy
  const getGraphCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = graphCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = 420 / (rect.width || 420);
    const scaleY = 360 / (rect.height || 360);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handleGraphPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getGraphCanvasCoords(e);
    const hit = labelHitboxes.find(
      (h) => x >= h.x - 6 && x <= h.x + h.width + 6 && y >= h.y - 6 && y <= h.y + h.height + 6
    );
    if (!hit) return;

    try {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}

    let initialOffset = { x: 0, y: 0 };
    if (hit.type === 'origin') {
      initialOffset = { x: originOffset.x, y: originOffset.y };
    } else if (hit.type === 'ox') {
      const custom = oxLabelOffsets[hit.text];
      initialOffset = { x: custom?.offsetX ?? 0, y: custom?.offsetY ?? 0 };
    } else if (hit.type === 'oy') {
      const custom = oyLabelOffsets[hit.text];
      initialOffset = { x: custom?.offsetX ?? 0, y: custom?.offsetY ?? 0 };
    } else if (hit.type === 'axis_x') {
      initialOffset = { x: axisLabelXOffset.x, y: axisLabelXOffset.y };
    } else if (hit.type === 'axis_y') {
      initialOffset = { x: axisLabelYOffset.x, y: axisLabelYOffset.y };
    }

    setDragState({
      active: true,
      hitbox: hit,
      startMouseX: x,
      startMouseY: y,
      initialOffset,
    });
  };

  const handleGraphPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getGraphCanvasCoords(e);
    if (!dragState?.active) {
      const hit = labelHitboxes.find(
        (h) => x >= h.x - 6 && x <= h.x + h.width + 6 && y >= h.y - 6 && y <= h.y + h.height + 6
      );
      setHoveredLabelId(hit ? hit.id : null);
      return;
    }

    const dx = Math.round(x - dragState.startMouseX);
    const dy = Math.round(y - dragState.startMouseY);
    const nextX = dragState.initialOffset.x + dx;
    const nextY = dragState.initialOffset.y + dy;
    const hit = dragState.hitbox;

    if (hit.type === 'origin') {
      setOriginOffset({ x: nextX, y: nextY });
    } else if (hit.type === 'ox') {
      setOxLabelOffsets((prev) => ({
        ...prev,
        [hit.text]: { ...prev[hit.text], offsetX: nextX, offsetY: nextY },
      }));
    } else if (hit.type === 'oy') {
      setOyLabelOffsets((prev) => ({
        ...prev,
        [hit.text]: { ...prev[hit.text], offsetX: nextX, offsetY: nextY },
      }));
    } else if (hit.type === 'axis_x') {
      setAxisLabelXOffset({ x: nextX, y: nextY });
    } else if (hit.type === 'axis_y') {
      setAxisLabelYOffset({ x: nextX, y: nextY });
    }
  };

  const handleGraphPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragState?.active) {
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}
      setDragState(null);
    }
  };

  const hasCustomLabelOffsets =
    originOffset.x !== 0 ||
    originOffset.y !== 0 ||
    axisLabelXOffset.x !== 0 ||
    axisLabelXOffset.y !== 0 ||
    axisLabelYOffset.x !== 0 ||
    axisLabelYOffset.y !== 0 ||
    Object.keys(oxLabelOffsets).length > 0 ||
    Object.keys(oyLabelOffsets).length > 0;

  const resetLabelOffsets = () => {
    setOriginOffset({ x: 0, y: 0 });
    setAxisLabelXOffset({ x: 0, y: 0 });
    setAxisLabelYOffset({ x: 0, y: 0 });
    setOxLabelOffsets({});
    setOyLabelOffsets({});
  };

  // Chèn trực tiếp vào tài liệu Word
  const handleInsertToWord = async () => {
    setIsBusy(true);
    try {
      const blob = await getCurrentExportBlob();
      const res = await insertPngBlobIntoWord(blob, {
        widthCm: widthCm > 0 ? widthCm : undefined,
        location: 'replace',
      });
      showToast(res.message, res.mode === 'word' ? 'success' : 'info');
    } catch (err: any) {
      showToast(err?.message || 'Lỗi khi chèn ảnh vào Word.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  // Sao chép 300 DPI vào Clipboard
  const handleCopyClipboard = async () => {
    setIsBusy(true);
    try {
      const blob = await getCurrentExportBlob();
      if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
        showToast('Đã sao chép ảnh 300 DPI vào Clipboard!', 'success');
      } else {
        showToast('Trình duyệt không hỗ trợ Clipboard API.', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'Không thể sao chép ảnh.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  // Tải file PNG 300 DPI
  const handleDownloadPng = async () => {
    setIsBusy(true);
    try {
      const blob = await getCurrentExportBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `DoHoaToan_${activeTab}_300dpi.png`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Đã tải ảnh PNG 300 DPI.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Không thể tải ảnh.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  // Dán ảnh từ Clipboard vào tab Khác
  const handlePasteFromClipboard = async () => {
    try {
      if (!navigator.clipboard || !navigator.clipboard.read) {
        showToast('Trình duyệt không cho phép đọc Clipboard tự động. Hãy chọn tệp ảnh.', 'info');
        return;
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          if (customImageUrl) URL.revokeObjectURL(customImageUrl);
          setCustomImageBlob(blob);
          setCustomImageUrl(URL.createObjectURL(blob));
          showToast('Đã nạp ảnh từ Clipboard! Bấm "Chèn vào Word" bên dưới.', 'success');
          return;
        }
      }
      showToast('Không tìm thấy hình ảnh nào trong Clipboard.', 'info');
    } catch {
      showToast('Vui lòng cấp quyền Clipboard hoặc dùng nút Chọn ảnh từ máy.', 'info');
    }
  };

  const handleSelectImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (customImageUrl) URL.revokeObjectURL(customImageUrl);
    setCustomImageBlob(file);
    setCustomImageUrl(URL.createObjectURL(file));
    showToast(`Đã nạp ảnh: ${file.name}`, 'success');
  };

  // Xử lý tải ảnh mẫu cho AI cân chỉnh
  const handleSelectSampleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      setSampleImageDataUrl(dataUrl);
      setAiResult(null);
      showToast(`Đã nạp ảnh mẫu: ${file.name}`, 'info');
    } catch (err: any) {
      showToast(err?.message || 'Không thể đọc ảnh mẫu.', 'error');
    }
  };

  // Dán ảnh mẫu từ Clipboard cho AI cân chỉnh
  const handlePasteSampleFromClipboard = async () => {
    try {
      if (!navigator.clipboard || !navigator.clipboard.read) {
        showToast('Trình duyệt không cho phép đọc Clipboard. Vui lòng chọn file ảnh.', 'info');
        return;
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const dataUrl = await fileToDataUrl(blob);
          setSampleImageDataUrl(dataUrl);
          setAiResult(null);
          showToast('Đã dán ảnh mẫu từ Clipboard!', 'info');
          return;
        }
      }
      showToast('Không tìm thấy ảnh nào trong Clipboard.', 'info');
    } catch {
      showToast('Vui lòng dùng nút "Tải ảnh mẫu" từ máy tính.', 'info');
    }
  };

  // Gọi AI phân tích & cân chỉnh theo ảnh mẫu
  const handleRunAiCalibration = async () => {
    if (!sampleImageDataUrl) {
      showToast('Vui lòng tải lên hoặc dán một ảnh mẫu trước.', 'info');
      return;
    }
    setIsCalibrating(true);
    try {
      const result = await calibrateStyleFromSampleImage({
        imageDataUrl: sampleImageDataUrl,
        currentTab: activeTab === 'bbt' ? 'bbt' : 'graph',
        detectExpression,
      });

      setFontChoice(result.fontChoice);
      setStrokeChoice(result.strokeChoice);
      if (typeof result.showGrid === 'boolean') setShowGrid(result.showGrid);
      if (typeof result.showExtrema === 'boolean') setShowExtrema(result.showExtrema);
      if (typeof result.showIntersections === 'boolean') setShowIntersections(result.showIntersections);
      if (typeof result.showAsymptotes === 'boolean') setShowAsymptotes(result.showAsymptotes);
      if (typeof result.showExtremaDots === 'boolean') setShowExtremaDots(result.showExtremaDots);
      if (typeof result.isBoldLabels === 'boolean') setIsBoldLabels(result.isBoldLabels);
      if (typeof result.isItalic === 'boolean') setIsItalicLabels(result.isItalic);
      if (result.curveColor) setCurveColor(result.curveColor);
      if (
        typeof result.xMin === 'number' &&
        typeof result.xMax === 'number' &&
        typeof result.yMin === 'number' &&
        typeof result.yMax === 'number'
      ) {
        setAxisBounds({
          xMin: result.xMin,
          xMax: result.xMax,
          yMin: result.yMin,
          yMax: result.yMax,
        });
      }
      if (result.recommendedWidthCm) {
        setWidthCm(result.recommendedWidthCm);
      }
      if (detectExpression && result.expression) {
        setExpression(result.expression);
      }
      if (result.detectedKind === 'bbt' || result.detectedKind === 'graph') {
        setActiveTab(result.detectedKind);
      }

      setAiResult(result);
      showToast('AI đã cân chỉnh xong theo mẫu tải lên!', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Lỗi khi gọi AI cân chỉnh theo mẫu.', 'error');
    } finally {
      setIsCalibrating(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#f3f2f1] text-slate-800 font-sans text-xs select-none">
      {/* Header Word Add-in */}
      <header className="bg-[#0066CC] text-white px-3 py-2 flex items-center justify-between shadow-sm shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-teal-200 shrink-0" />
          <div className="truncate">
            <h1 className="font-bold text-[13px] leading-tight truncate">Trợ Lý Đồ Họa Toán</h1>
            <div className="flex items-center gap-1.5 text-[10px] text-teal-100">
              <span
                className={`inline-block w-1.5 h-1.5 rounded-full ${
                  officeStatus.isWordHost ? 'bg-emerald-300' : 'bg-amber-300'
                }`}
              />
              <span>
                {officeStatus.isWordHost ? 'Đã kết nối Microsoft Word' : 'Chế độ xem trước Web'}
              </span>
            </div>
          </div>
        </div>

        <a
          href="/"
          target="_blank"
          rel="noopener noreferrer"
          title="Mở ứng dụng đầy đủ trên trình duyệt"
          className="flex items-center gap-1 px-2 py-1 rounded bg-white/15 hover:bg-white/25 text-white text-[11px] font-medium transition-colors shrink-0"
        >
          <span>Bản đầy đủ</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      </header>

      {/* Thanh Tab gọn cho Taskpane */}
      <nav className="bg-white border-b border-slate-200 flex shrink-0 overflow-x-auto">
        <button
          onClick={() => setActiveTab('graph')}
          className={`flex-1 py-2 px-1.5 flex items-center justify-center gap-1 font-semibold border-b-2 transition-colors whitespace-nowrap text-[11px] ${
            activeTab === 'graph'
              ? 'border-[#0066CC] text-[#0066CC] bg-teal-50/50'
              : 'border-transparent text-slate-600 hover:bg-slate-50'
          }`}
        >
          <TrendingUp className="w-3.5 h-3.5" />
          <span>Đồ thị</span>
        </button>
        <button
          onClick={() => setActiveTab('bbt')}
          className={`flex-1 py-2 px-1.5 flex items-center justify-center gap-1 font-semibold border-b-2 transition-colors whitespace-nowrap text-[11px] ${
            activeTab === 'bbt'
              ? 'border-[#0066CC] text-[#0066CC] bg-teal-50/50'
              : 'border-transparent text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Table className="w-3.5 h-3.5" />
          <span>BBT</span>
        </button>
        <button
          onClick={() => setActiveTab('tree')}
          className={`flex-1 py-2 px-1.5 flex items-center justify-center gap-1 font-semibold border-b-2 transition-colors whitespace-nowrap text-[11px] ${
            activeTab === 'tree'
              ? 'border-[#0066CC] text-[#0066CC] bg-teal-50/50'
              : 'border-transparent text-slate-600 hover:bg-slate-50'
          }`}
        >
          <GitFork className="w-3.5 h-3.5" />
          <span>Sơ đồ</span>
        </button>
        <button
          onClick={() => setActiveTab('ai')}
          className={`flex-1 py-2 px-1.5 flex items-center justify-center gap-1 font-semibold border-b-2 transition-colors whitespace-nowrap text-[11px] ${
            activeTab === 'ai'
              ? 'border-[#0066CC] text-[#0066CC] bg-teal-50/50'
              : 'border-transparent text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Trợ lý AI</span>
        </button>
        <button
          onClick={() => setActiveTab('worksheet')}
          className={`flex-1 py-2 px-1.5 flex items-center justify-center gap-1 font-semibold border-b-2 transition-colors whitespace-nowrap text-[11px] ${
            activeTab === 'worksheet'
              ? 'border-[#0066CC] text-[#0066CC] bg-teal-50/50'
              : 'border-transparent text-slate-600 hover:bg-slate-50'
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5" />
          <span>Phiếu HT</span>
        </button>
      </nav>

      {/* Thông báo Toast (cố định để luôn thấy kể cả khi cuộn xuống dưới) */}
      {toast && (
        <div
          className={`fixed top-2 left-2.5 right-2.5 z-50 px-2.5 py-2 rounded-md border flex items-start gap-2 text-[11px] shadow-md ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : toast.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-sky-50 border-sky-200 text-sky-800'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          )}
          <span className="leading-snug">{toast.text}</span>
        </div>
      )}

      {/* Nội dung chính */}
      <main className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
        {activeTab === 'graph' && (
          <div className="bg-white rounded-lg border border-slate-200 p-1 grid grid-cols-3 gap-1 shadow-xs">
            {[
              { id: 'oxy' as const, label: 'Đồ thị Oxy' },
              { id: 'inequality' as const, label: 'Miền nghiệm BPT' },
              { id: 'number_line' as const, label: 'Trục số (L10)' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setGraphSubMode(item.id)}
                className={`py-1.5 px-1 rounded text-[10px] font-semibold transition-colors ${
                  graphSubMode === item.id
                    ? 'bg-[#0066CC] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        {activeTab === 'bbt' && (
          <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs">
            <MathFontSelector
              font={fontChoice}
              onFontChange={setFontChoice}
              fontSize={fontSize}
              onFontSizeChange={setFontSize}
              isBold={isBoldLabels}
              onBoldChange={setIsBoldLabels}
              isItalic={isItalicLabels}
              onItalicChange={setIsItalicLabels}
              stroke={strokeChoice}
              onStrokeChange={setStrokeChoice}
            />
          </div>
        )}

        {activeTab === 'tree' && (
          <div className="bg-white rounded-lg border border-slate-200 p-1 grid grid-cols-2 gap-1 shadow-xs">
            {[
              { id: 'prob_tree' as const, label: 'Sơ Đồ Hình Cây' },
              { id: 'analysis_tree' as const, label: 'Phân Tích Đi Xuống' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTreeSubMode(item.id)}
                className={`py-1.5 px-1 rounded text-[10px] font-semibold transition-colors ${
                  treeSubMode === item.id
                    ? 'bg-[#0066CC] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        {activeTab === 'graph' && graphSubMode === 'oxy' && (
          <>
            {/* Ô nhập hàm số + nút Đọc từ Word */}
            <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="font-semibold text-slate-700 text-[11px]">
                  Biểu thức hàm số y = f(x)
                </label>
                {officeStatus.isWordHost && (
                  <button
                    onClick={handleReadFromWord}
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-teal-50 hover:bg-teal-100 text-[#0066CC] border border-teal-200 text-[10px] font-semibold transition-colors"
                    title="Lấy biểu thức đang bôi đen trong Word"
                  >
                    <ScanText className="w-3 h-3" />
                    <span>Đọc từ Word</span>
                  </button>
                )}
              </div>

              <input
                type="text"
                value={expression}
                onChange={(e) => setExpression(e.target.value)}
                placeholder="VD: x^3 - 3x + 2 hoặc (2x-1)/(x-1)"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 focus:border-[#0066CC] focus:ring-1 focus:ring-[#0066CC] outline-none font-mono text-[12px] bg-slate-50"
              />

              {/* Mẫu nhanh */}
              <div className="flex flex-wrap gap-1">
                {PRESET_FUNCTIONS.map((p) => (
                  <button
                    key={p.label}
                    onClick={() => setExpression(p.expr)}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                      expression === p.expr
                        ? 'bg-[#0066CC] text-white border-[#0066CC]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* AI Cân chỉnh theo mẫu tải lên */}
            <div className="bg-white rounded-lg border border-teal-200/80 shadow-xs overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAiPanel((prev) => !prev)}
                className="w-full px-2.5 py-2 flex items-center justify-between bg-gradient-to-r from-teal-50/90 to-sky-50/70 hover:from-teal-50 hover:to-sky-100/70 transition-colors"
              >
                <span className="flex items-center gap-1.5 font-bold text-[11px] text-[#0066CC]">
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>AI cân chỉnh theo mẫu tải lên</span>
                </span>
                {showAiPanel ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[#0066CC]" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[#0066CC]" />
                )}
              </button>

              {showAiPanel && (
                <div className="p-2.5 space-y-2 border-t border-teal-100">
                  <div className="flex gap-1.5">
                    <label className="flex-1 py-1.5 px-2 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors">
                      <Upload className="w-3.5 h-3.5 text-[#0066CC]" />
                      <span>Tải ảnh mẫu</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleSelectSampleFile}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={handlePasteSampleFromClipboard}
                      className="flex-1 py-1.5 px-2 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5 text-[#0066CC]" />
                      <span>Dán mẫu</span>
                    </button>
                  </div>

                  {sampleImageDataUrl && (
                    <div className="relative rounded border border-slate-200 bg-slate-50 p-1.5 flex justify-center">
                      <img
                        src={sampleImageDataUrl}
                        alt="Ảnh mẫu"
                        className="max-h-28 object-contain rounded"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSampleImageDataUrl(null);
                          setAiResult(null);
                        }}
                        className="absolute top-1 right-1 p-0.5 rounded-full bg-white/90 hover:bg-rose-50 text-slate-500 hover:text-rose-600 border border-slate-200 shadow-xs"
                        title="Xóa ảnh mẫu"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={detectExpression}
                      onChange={(e) => setDetectExpression(e.target.checked)}
                      className="accent-[#0066CC]"
                    />
                    <span>Nhận diện cả hàm số từ ảnh mẫu</span>
                  </label>

                  <button
                    type="button"
                    onClick={handleRunAiCalibration}
                    disabled={isCalibrating || !sampleImageDataUrl}
                    className="w-full py-1.5 px-2.5 rounded bg-[#0066CC] hover:bg-[#0052A3] disabled:opacity-50 text-white font-semibold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
                  >
                    {isCalibrating ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>AI đang phân tích mẫu...</span>
                      </>
                    ) : (
                      <>
                        <Wand2 className="w-3.5 h-3.5" />
                        <span>AI Phân tích & Cân chỉnh ngay</span>
                      </>
                    )}
                  </button>

                  {aiResult && (
                    <div className="p-2 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 text-[10.5px] leading-relaxed">
                      <span className="font-semibold">Kết quả cân chỉnh: </span>
                      {aiResult.explanation}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Định dạng đồ thị / BBT thống nhất toàn hệ thống */}
            <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs">
              <MathFontSelector
                font={fontChoice}
                onFontChange={setFontChoice}
                fontSize={fontSize}
                onFontSizeChange={setFontSize}
                isBold={isBoldLabels}
                onBoldChange={setIsBoldLabels}
                isItalic={isItalicLabels}
                onItalicChange={setIsItalicLabels}
                stroke={strokeChoice}
                onStrokeChange={setStrokeChoice}
                extraRow2Left={
                  activeTab === 'graph' ? (
                    <button
                      type="button"
                      onClick={() => setShowGrid((v) => !v)}
                      className={`px-2 h-7 rounded border text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                        showGrid
                          ? 'bg-[#EFF6FC] text-[#0F6CBD] border-[#0F6CBD]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <span>Lưới Oxy</span>
                    </button>
                  ) : undefined
                }
                extraRow3={
                  activeTab === 'graph' ? (
                    <div className="grid grid-cols-3 gap-1.5 pt-1.5 border-t border-slate-100">
                      <label className="flex items-center gap-1 text-[10.5px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showExtrema}
                          onChange={(e) => setShowExtrema(e.target.checked)}
                          className="accent-[#0066CC]"
                        />
                        <span>Cực trị</span>
                      </label>
                      <label className="flex items-center gap-1 text-[10.5px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showIntersections}
                          onChange={(e) => setShowIntersections(e.target.checked)}
                          className="accent-[#0066CC]"
                        />
                        <span>Giao trục</span>
                      </label>
                      <label className="flex items-center gap-1 text-[10.5px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showAsymptotes}
                          onChange={(e) => setShowAsymptotes(e.target.checked)}
                          className="accent-[#0066CC]"
                        />
                        <span>Tiệm cận</span>
                      </label>
                    </div>
                  ) : undefined
                }
              />
            </div>

            {/* Vùng xem trước Canvas */}
            <div className="bg-white rounded-lg border border-slate-200 p-2 shadow-xs flex flex-col items-center justify-center min-h-[180px]">
              {renderError ? (
                <div className="text-rose-600 text-[11px] text-center px-3 py-6">{renderError}</div>
              ) : activeTab === 'graph' ? (
                <>
                  <canvas
                    ref={graphCanvasRef}
                    onPointerDown={handleGraphPointerDown}
                    onPointerMove={handleGraphPointerMove}
                    onPointerUp={handleGraphPointerUp}
                    onPointerCancel={handleGraphPointerUp}
                    onPointerLeave={() => {
                      if (!dragState?.active) setHoveredLabelId(null);
                    }}
                    style={{
                      cursor: dragState?.active ? 'grabbing' : hoveredLabelId ? 'grab' : 'default',
                      touchAction: 'none',
                    }}
                    className="max-w-full h-auto rounded border border-slate-100"
                  />
                  <div className="w-full flex items-center justify-between gap-2 mt-1.5 px-1 text-[10px] text-slate-500">
                    <span>Kéo trực tiếp chữ (O, x, y) hoặc số trên đồ thị để di chuyển</span>
                    {hasCustomLabelOffsets && (
                      <button
                        type="button"
                        onClick={resetLabelOffsets}
                        className="text-[#0066CC] font-semibold hover:underline shrink-0"
                      >
                        Đặt lại vị trí
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <canvas
                  ref={bbtCanvasRef}
                  className="max-w-full h-auto rounded border border-slate-100"
                />
              )}
            </div>
          </>
        )}

        {((activeTab === 'graph' && graphSubMode !== 'oxy') ||
          activeTab === 'bbt' ||
          activeTab === 'tree') && (
          <div ref={embeddedContainerRef} className="bg-white rounded-lg border border-slate-200 p-2 shadow-xs overflow-x-auto">
            <Suspense
              fallback={
                <div className="py-8 flex items-center justify-center gap-2 text-slate-500 text-[11px]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#0066CC]" />
                  <span>Đang nạp công cụ...</span>
                </div>
              }
            >
              {activeTab === 'graph' && graphSubMode === 'inequality' && (
                <InequalityGraphTool graphFont={fontChoice} />
              )}
              {activeTab === 'graph' && graphSubMode === 'number_line' && (
                <NumberLineTool graphFont={fontChoice} isBold={isBoldLabels} />
              )}
              {activeTab === 'bbt' && (
                <TableVariationTool
                  externalStyle={{
                    fontChoice,
                    fontSize,
                    strokeChoice,
                    isBold: isBoldLabels,
                    isItalic: isItalicLabels,
                  }}
                />
              )}
              {activeTab === 'tree' && treeSubMode === 'prob_tree' && (
                <ProbabilityTreeEditor />
              )}
              {activeTab === 'tree' && treeSubMode === 'analysis_tree' && (
                <AnalysisTreeEditor />
              )}
            </Suspense>
          </div>
        )}

        {activeTab === 'ai' && (
          <AiAssistantPanel
            isWordHost={officeStatus.isWordHost}
            widthCm={widthCm}
            hideAttachmentButtons
            hideSubjectGrade
            renderVisualBlob={renderVisualBlob}
            onToast={showToast}
          />
        )}

        {activeTab === 'worksheet' && (
          <WorksheetBuilderPanel
            isWordHost={officeStatus.isWordHost}
            widthCm={widthCm}
            hidePasteButton
            hideSubjectGrade
            renderVisualBlob={renderVisualBlob}
            onToast={showToast}
          />
        )}
      </main>

      {/* Thanh hành động cố định dưới đáy (dùng cho tab Đồ thị, BBT, Sơ đồ) */}
      {(activeTab === 'graph' || activeTab === 'bbt' || activeTab === 'tree') && (
      <footer className="bg-white border-t border-slate-200 p-2.5 space-y-2 shrink-0 shadow-[0_-2px_8px_rgba(0,0,0,0.04)]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-600">Chiều rộng khi chèn:</span>
          <select
            value={widthCm}
            onChange={(e) => setWidthCm(Number(e.target.value))}
            className="px-2 py-1 rounded border border-slate-300 bg-slate-50 text-[11px] font-semibold text-slate-700"
          >
            <option value={0}>Tự động (Gốc)</option>
            <option value={6}>6 cm (Nhỏ gọn)</option>
            <option value={8}>8 cm (Chuẩn đề thi)</option>
            <option value={10}>10 cm (Vừa)</option>
            <option value={12}>12 cm (Lớn)</option>
          </select>
        </div>

        <button
          onClick={handleInsertToWord}
          disabled={isBusy}
          className="w-full py-2.5 px-3 rounded-md bg-[#0066CC] hover:bg-[#0052A3] disabled:opacity-60 text-white font-bold text-[12px] flex items-center justify-center gap-2 shadow-xs transition-colors"
        >
          <FileCheck2 className="w-4 h-4" />
          <span>
            {isBusy
              ? 'Đang xử lý...'
              : officeStatus.isWordHost
              ? 'Chèn vào Word (300 DPI)'
              : 'Sao chép / Chèn (300 DPI)'}
          </span>
        </button>

        <div className="flex gap-2">
          <button
            onClick={handleCopyClipboard}
            disabled={isBusy}
            className="flex-1 py-1.5 px-2 rounded border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold flex items-center justify-center gap-1.5 transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Sao chép</span>
          </button>
          <button
            onClick={handleDownloadPng}
            disabled={isBusy}
            className="flex-1 py-1.5 px-2 rounded border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold flex items-center justify-center gap-1.5 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Tải PNG</span>
          </button>
        </div>
      </footer>
      )}
    </div>
  );
}
