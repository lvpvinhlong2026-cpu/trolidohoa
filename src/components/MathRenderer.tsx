import React, { Component } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { AlertTriangle, Crop, Image as ImageIcon } from 'lucide-react';

export interface MathRendererProps {
  content: string;
  inline?: boolean;
  className?: string;
  imageMap?: Record<string, string>;
  onOpenCrop?: (targetId: string) => void;
}

export interface LatexValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Kiểm tra cú pháp các biểu thức LaTeX ($...$, $$...$$) trước khi đưa vào state hiển thị.
 */
export function validateLatexSyntax(text: string): LatexValidationResult {
  if (!text) return { valid: true, errors: [] };
  const normalized = text
    .replace(/\\\[/g, '$$')
    .replace(/\\\]/g, '$$')
    .replace(/\\\(/g, '$')
    .replace(/\\\)/g, '$');

  const errors: string[] = [];
  const mathRe = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let m: RegExpExecArray | null;

  while ((m = mathRe.exec(normalized)) !== null) {
    const isDisplay = m[1] !== undefined;
    const expr = (m[1] ?? m[2] ?? '').trim();
    if (!expr) continue;
    try {
      katex.renderToString(expr, {
        displayMode: isDisplay,
        throwOnError: true,
        strict: false,
      });
    } catch (err: any) {
      errors.push(`${expr}: ${err?.message || 'Lỗi cú pháp LaTeX'}`);
    }
  }

  return { valid: errors.length === 0, errors };
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

interface LocalErrorBoundaryProps {
  fallbackText: string;
  children: React.ReactNode;
}

class LocalMathErrorBoundary extends Component<
  LocalErrorBoundaryProps,
  ErrorBoundaryState
> {
  props: LocalErrorBoundaryProps;
  state: ErrorBoundaryState = { hasError: false, message: '' };

  constructor(props: LocalErrorBoundaryProps) {
    super(props);
    this.props = props;
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Lỗi hiển thị công thức toán học',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-2 rounded border border-rose-200 bg-rose-50 text-rose-700 text-xs space-y-1 overflow-x-auto">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Lỗi cú pháp hiển thị khối công thức: {this.state.message}</span>
          </div>
          <pre className="whitespace-pre-wrap font-mono text-[11px] text-rose-900">
            {this.props.fallbackText}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

const SVG_BLOCK_SPLIT_RE = /(\[(?:VẼ_HÌNH|VE_HINH|DRAW_GEOMETRY|SVG)\s*[:\]]\s*<svg[\s\S]*?<\/svg>\s*\]?|<svg[\s\S]*?<\/svg>)/gi;

function parseSafeSvgMarkup(rawSegment: string): string | null {
  const m = rawSegment.match(/<svg[\s\S]*?<\/svg>/i);
  if (!m) return null;
  let svg = m[0].trim();
  if (!/xmlns\s*=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  svg = svg
    .replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;')
    .replace(/(<(?:text|tspan)\b[^>]*>)([\s\S]*?)(<\/(?:text|tspan)>)/gi, (_all, open, inner, close) => {
      if (/<[a-zA-Z]/.test(inner)) return `${open}${inner}${close}`;
      return `${open}${inner.replace(/</g, '&lt;').replace(/>/g, '&gt;')}${close}`;
    });

  if (typeof DOMParser !== 'undefined') {
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const err = parsed.querySelector('parsererror');
    const root = parsed.documentElement;
    if (!err && root && root.nodeName.toLowerCase() === 'svg') {
      root.setAttribute('style', 'max-width:100%;height:auto;background:#ffffff;display:block;margin:0 auto;');
      return new XMLSerializer().serializeToString(root);
    }
  }
  return svg;
}

export function MathRenderer({
  content,
  inline = true,
  className = '',
  imageMap,
  onOpenCrop,
}: MathRendererProps) {
  const rawSegments = (content || '').split(SVG_BLOCK_SPLIT_RE);

  const normalizeMarkdownSegment = (seg: string) =>
    seg
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/\\\[/g, '$$$$')
      .replace(/\\\]/g, '$$$$')
      .replace(/\\\(/g, '$')
      .replace(/\\\)/g, '$')
      .replace(/\[(HÌNH|HINH|IMAGE)[_\s]+(\d+)\]/gi, '\n\n![Hình $2](image_$2)\n\n');

  const ContainerTag = inline ? 'span' : 'div';
  const containerClass = inline
    ? `inline-math-container leading-relaxed break-words inline-block max-w-full overflow-x-auto align-baseline ${className}`.trim()
    : `block-math-container my-3 overflow-x-auto max-w-full p-4 bg-slate-50 rounded-lg border border-slate-100 dark:bg-slate-800 dark:border-slate-700 font-sans ${className}`.trim();

  const renderMarkdownBlock = (mdText: string, keyIdx: number) => {
    const processedContent = normalizeMarkdownSegment(mdText);
    if (!processedContent.trim()) return null;
    return (
      <React.Fragment key={`md-${keyIdx}-${processedContent.length}`}>
        <LocalMathErrorBoundary fallbackText={mdText}>
        <ReactMarkdown
          remarkPlugins={[remarkMath, remarkGfm]}
          rehypePlugins={[
            [rehypeKatex, { throwOnError: false, errorColor: '#dc2626', strict: false }],
          ]}
          components={{
            p: ({ node, ...props }) =>
              inline ? <span {...props} /> : <p className="mb-2 overflow-x-auto" {...props} />,
            table: ({ node, ...props }) => (
              <div className="overflow-x-auto max-w-full my-2">
                <table
                  className="border-collapse border border-slate-300 dark:border-slate-600 text-sm w-full"
                  {...props}
                />
              </div>
            ),
            th: ({ node, ...props }) => (
              <th
                className="border border-slate-300 dark:border-slate-600 px-3 py-1.5 bg-slate-100 dark:bg-slate-700 font-bold text-left"
                {...props}
              />
            ),
            td: ({ node, ...props }) => (
              <td
                className="border border-slate-300 dark:border-slate-600 px-3 py-1.5"
                {...props}
              />
            ),
            ul: ({ node, ...props }) => <ul className="list-disc list-inside mb-2" {...props} />,
            ol: ({ node, ...props }) => <ol className="list-decimal list-inside mb-2" {...props} />,
            img: ({ node, src, alt, ...props }) => {
              const rawSrc = src || '';
              let finalSrc = '';

              if (rawSrc.startsWith('data:image/') || rawSrc.startsWith('http')) {
                finalSrc = rawSrc;
              } else if (imageMap) {
                const cleanKey = rawSrc
                  .replace(/^(image_|hình_|hinh_|img_)/i, '')
                  .replace(/\.(png|jpe?g|webp)$/i, '')
                  .trim();
                const numKey = parseInt(cleanKey, 10).toString();

                finalSrc =
                  imageMap[rawSrc] ||
                  imageMap[rawSrc.toLowerCase()] ||
                  imageMap[cleanKey] ||
                  imageMap[numKey] ||
                  imageMap[`image_${cleanKey}`] ||
                  imageMap[`image_${numKey}`] ||
                  imageMap[`hình_${cleanKey}`] ||
                  imageMap[`hình_${numKey}`] ||
                  imageMap[`hinh_${cleanKey}`] ||
                  imageMap[`hinh_${numKey}`] ||
                  imageMap[`hình ${cleanKey}`] ||
                  imageMap[`hình ${numKey}`] ||
                  imageMap[`hinh ${cleanKey}`] ||
                  imageMap[`hinh ${numKey}`] ||
                  (alt ? imageMap[alt] || imageMap[alt.toLowerCase()] : '') ||
                  '';
              }

              const hasValidImage =
                finalSrc && (finalSrc.startsWith('data:image/') || finalSrc.startsWith('http'));

              if (!hasValidImage) {
                return (
                  <div className="my-3 p-3 bg-amber-50/80 dark:bg-amber-950/30 border border-dashed border-amber-300 dark:border-amber-700/60 rounded-2xl max-w-[420px] mx-auto text-center shadow-xs">
                    <div className="flex items-center justify-center gap-2 text-amber-800 dark:text-amber-300 text-xs font-bold">
                      <ImageIcon size={16} />
                      <span>
                        {alt || 'Hình minh họa'} ({rawSrc})
                      </span>
                    </div>
                    <p className="text-[11px] text-amber-700/80 dark:text-amber-400/80 mt-1">
                      Chưa có ảnh đồ thị/hình vẽ tương ứng trong bộ nhớ.
                    </p>
                    {onOpenCrop && (
                      <button
                        type="button"
                        onClick={() => onOpenCrop(rawSrc)}
                        className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer"
                      >
                        <Crop size={14} />
                        Cắt ảnh từ PDF / Tài liệu ngay
                      </button>
                    )}
                  </div>
                );
              }

              return (
                <span className="block my-3 text-center">
                  <img
                    src={finalSrc}
                    alt={alt || 'Hình minh họa'}
                    className="max-w-full max-h-[320px] mx-auto rounded-xl border border-slate-200 dark:border-slate-700 shadow-xs object-contain bg-white p-1"
                    {...props}
                  />
                  {alt && <span className="block text-xs text-slate-500 italic mt-1">{alt}</span>}
                </span>
              );
            },
          }}
        >
          {processedContent}
        </ReactMarkdown>
      </LocalMathErrorBoundary>
      </React.Fragment>
    );
  };

  return (
    <ContainerTag className={containerClass}>
      {rawSegments.map((seg, idx) => {
        if (!seg) return null;
        if (/<svg[\s\S]*?<\/svg>/i.test(seg)) {
          const safeSvg = parseSafeSvgMarkup(seg);
          if (safeSvg) {
            return (
              <span
                key={`svg-${idx}`}
                className="block my-2.5 p-2 rounded-lg border border-slate-200 bg-white text-center shadow-xs overflow-x-auto"
                dangerouslySetInnerHTML={{ __html: safeSvg }}
              />
            );
          }
        }
        return renderMarkdownBlock(seg, idx);
      })}
    </ContainerTag>
  );
}

export default MathRenderer;
