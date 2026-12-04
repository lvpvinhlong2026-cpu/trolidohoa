import React, { useEffect, useRef, useState } from 'react';
import { Check, Crop, Plus, X } from 'lucide-react';

interface ImageCropModalProps {
  imageUrl: string;
  imageLabel: string;
  onClose: () => void;
  onApply: (croppedDataUrl: string, mode: 'replace' | 'add') => void;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export default function ImageCropModal({
  imageUrl,
  imageLabel,
  onClose,
  onApply,
}: ImageCropModalProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [startPt, setStartPt] = useState<{ x: number; y: number } | null>(null);
  const [cropRect, setCropRect] = useState<CropRect | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const getRelativePoint = (e: React.MouseEvent<HTMLDivElement>) => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    return { x, y };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const pt = getRelativePoint(e);
    if (!pt) return;
    setDragging(true);
    setStartPt(pt);
    setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragging || !startPt) return;
    const pt = getRelativePoint(e);
    if (!pt) return;
    setCropRect({
      x: Math.min(startPt.x, pt.x),
      y: Math.min(startPt.y, pt.y),
      w: Math.abs(pt.x - startPt.x),
      h: Math.abs(pt.y - startPt.y),
    });
  };

  const handleMouseUp = () => {
    setDragging(false);
  };

  const produceCroppedDataUrl = (): string | null => {
    const img = imgRef.current;
    if (!img || !cropRect || cropRect.w < 8 || cropRect.h < 8) return null;
    const displayRect = img.getBoundingClientRect();
    if (!displayRect.width || !displayRect.height) return null;

    const scaleX = img.naturalWidth / displayRect.width;
    const scaleY = img.naturalHeight / displayRect.height;

    const sx = Math.round(cropRect.x * scaleX);
    const sy = Math.round(cropRect.y * scaleY);
    const sw = Math.max(1, Math.round(cropRect.w * scaleX));
    const sh = Math.max(1, Math.round(cropRect.h * scaleY));

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    return canvas.toDataURL('image/png');
  };

  const handleConfirm = (mode: 'replace' | 'add') => {
    const cropped = produceCroppedDataUrl();
    if (!cropped) return;
    onApply(cropped, mode);
  };

  const hasValidCrop = Boolean(cropRect && cropRect.w >= 10 && cropRect.h >= 10);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-[1px] flex items-center justify-center p-3">
      <div className="bg-white rounded-lg border border-slate-200 shadow-xl max-w-2xl w-full flex flex-col max-h-[90vh]">
        <div className="px-3 py-2 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#0d7377]">
            <Crop className="w-4 h-4" />
            <span>Cắt hình ảnh: {imageLabel}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-100 text-slate-500"
            title="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 overflow-auto flex-1 flex flex-col items-center justify-center bg-slate-100 select-none">
          <p className="text-[11px] text-slate-600 mb-2">
            Kéo chuột lên ảnh để chọn vùng hình vẽ cần cắt đưa vào Phiếu học tập.
          </p>
          <div
            className="relative inline-block cursor-crosshair border border-slate-300 bg-white shadow-sm"
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
          >
            <img
              ref={imgRef}
              src={imageUrl}
              alt={imageLabel}
              draggable={false}
              className="max-h-[60vh] max-w-full block object-contain pointer-events-none"
            />
            {cropRect && cropRect.w > 2 && cropRect.h > 2 && (
              <div
                className="absolute border-2 border-[#0d7377] bg-[#0d7377]/15 pointer-events-none"
                style={{
                  left: cropRect.x,
                  top: cropRect.y,
                  width: cropRect.w,
                  height: cropRect.h,
                }}
              />
            )}
          </div>
        </div>

        <div className="px-3 py-2 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 bg-white">
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 rounded border border-slate-300 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={!hasValidCrop}
            onClick={() => handleConfirm('add')}
            className="px-2.5 py-1.5 rounded border border-[#0d7377] text-[#0d7377] hover:bg-teal-50 disabled:opacity-40 text-[11px] font-semibold flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm thành hình mới</span>
          </button>
          <button
            type="button"
            disabled={!hasValidCrop}
            onClick={() => handleConfirm('replace')}
            className="px-3 py-1.5 rounded bg-[#0d7377] hover:bg-[#0a5c5f] disabled:opacity-40 text-white text-[11px] font-bold flex items-center gap-1"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Cắt &amp; thay thế</span>
          </button>
        </div>
      </div>
    </div>
  );
}
