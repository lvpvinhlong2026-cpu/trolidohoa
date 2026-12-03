import React from 'react';

export type MathFontChoice = 'latex' | 'times';
export type MathStrokeChoice = 'thin' | 'standard' | 'bold';

export const MATH_FONT_FAMILIES: Record<MathFontChoice, string> = {
  latex: '"KaTeX_Main", "KaTeX_Math", "Computer Modern", "Latin Modern Roman", serif',
  times: '"Times New Roman", "STIX Two Text", "Cambria Math", serif',
};

export interface MathFontSelectorProps {
  // Phông chữ (Times New Roman / LaTeX KaTeX)
  value?: MathFontChoice;
  onChange?: (font: MathFontChoice) => void;
  font?: MathFontChoice;
  onFontChange?: (font: MathFontChoice) => void;

  // Cỡ chữ (tùy chọn)
  fontSize?: number;
  onFontSizeChange?: (size: number) => void;

  // Nét vẽ (Nét mảnh / Chuẩn SGK / Nét đậm)
  stroke?: MathStrokeChoice;
  onStrokeChange?: (stroke: MathStrokeChoice) => void;

  // Độ đậm / nghiêng chữ
  isBold?: boolean;
  onBoldChange?: (isBold: boolean) => void;
  isItalic?: boolean;
  onItalicChange?: (isItalic: boolean) => void;

  showLabel?: boolean;
  className?: string;
  size?: 'sm' | 'md';
  extraRow1Right?: React.ReactNode;
  extraRow2Left?: React.ReactNode;
  extraRow3?: React.ReactNode;
  layout?: 'stacked' | 'inline';
}

export default function MathFontSelector({
  value,
  onChange,
  font,
  onFontChange,
  fontSize,
  onFontSizeChange,
  stroke,
  onStrokeChange,
  isBold,
  onBoldChange,
  isItalic,
  onItalicChange,
  className = '',
  extraRow1Right,
  extraRow2Left,
  extraRow3,
  layout = 'stacked',
}: MathFontSelectorProps) {
  const currentFont = font ?? value ?? 'times';
  const handleFontChange = (f: MathFontChoice) => {
    if (onFontChange) onFontChange(f);
    if (onChange) onChange(f);
  };

  const fontControl = (
    <div className="flex items-center gap-1.5 flex-1 min-w-0">
      <button
        type="button"
        onClick={() => handleFontChange('times')}
        className={`flex-1 py-1 px-2 rounded border text-[11px] font-serif font-bold transition-colors whitespace-nowrap cursor-pointer ${
          currentFont === 'times'
            ? 'bg-[#EFF6FC] text-[#0F6CBD] border-[#0F6CBD]'
            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50'
        }`}
        title="Phông chữ Times New Roman (Chuẩn Sách giáo khoa & Bộ GD&ĐT)"
      >
        Times New Roman
      </button>

      <button
        type="button"
        onClick={() => handleFontChange('latex')}
        className={`flex-1 py-1 px-2 rounded border text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
          currentFont === 'latex'
            ? 'bg-[#EFF6FC] text-[#0F6CBD] border-[#0F6CBD]'
            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50'
        }`}
        title="Phông chữ LaTeX / KaTeX (Chuẩn đề thi & bài báo toán)"
      >
        LaTeX KaTeX
      </button>
    </div>
  );

  const fontSizeControl = fontSize !== undefined && onFontSizeChange && (
    <select
      value={fontSize}
      onChange={(e) => onFontSizeChange(Number(e.target.value))}
      className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0"
      title="Cỡ chữ"
    >
      {[10, 11, 12, 13, 14, 16, 18].map((sz) => (
        <option key={sz} value={sz}>
          {sz}
        </option>
      ))}
    </select>
  );

  const boldControl = isBold !== undefined && onBoldChange && (
    <button
      type="button"
      onClick={() => onBoldChange(!isBold)}
      className={`w-7 h-7 rounded border font-bold text-[11px] flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
        isBold
          ? 'bg-[#EFF6FC] text-[#0F6CBD] border-[#0F6CBD]'
          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50'
      }`}
      title="In đậm nhãn"
    >
      B
    </button>
  );

  const italicControl = isItalic !== undefined && onItalicChange && (
    <button
      type="button"
      onClick={() => onItalicChange(!isItalic)}
      className={`w-7 h-7 rounded border italic font-serif font-bold text-[11px] flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
        isItalic
          ? 'bg-[#EFF6FC] text-[#0F6CBD] border-[#0F6CBD]'
          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50'
      }`}
      title="In nghiêng biến số"
    >
      I
    </button>
  );

  const strokeControl = stroke !== undefined && onStrokeChange && (
    <select
      value={stroke}
      onChange={(e) => onStrokeChange(e.target.value as MathStrokeChoice)}
      className="ml-auto px-2 h-7 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 shrink-0"
      title="Độ dày nét"
    >
      <option value="thin">Nét mảnh</option>
      <option value="standard">Chuẩn SGK</option>
      <option value="bold">Nét đậm</option>
    </select>
  );

  if (layout === 'inline') {
    return (
      <div className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}>
        {fontControl}
        {fontSizeControl}
        {boldControl}
        {italicControl}
        {extraRow2Left}
        {strokeControl}
        {extraRow1Right}
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-2 w-full ${className}`}>
      {/* Hàng 1: Times New Roman | LaTeX KaTeX | Cỡ chữ */}
      <div className="flex items-center gap-1.5 w-full">
        {fontControl}
        {fontSizeControl}
        {extraRow1Right && <div className="shrink-0">{extraRow1Right}</div>}
      </div>

      {/* Hàng 2: B | I | Nút phụ (vd: Lưới Oxy) | Độ dày nét */}
      {(boldControl || italicControl || extraRow2Left || strokeControl) && (
        <div className="flex items-center gap-1.5 flex-wrap w-full">
          {boldControl}
          {italicControl}
          {extraRow2Left}
          {strokeControl}
        </div>
      )}

      {/* Hàng 3 (tùy chọn): các checkbox mở rộng */}
      {extraRow3}
    </div>
  );
}
