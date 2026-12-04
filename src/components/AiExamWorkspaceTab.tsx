import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Sparkles } from 'lucide-react';
import AiAssistantPanel from '../word-addin/AiAssistantPanel';
import { renderAiVisualAsset } from '../utils/aiVisualRenderer';

/**
 * Giao diện Trợ lý AI Soạn đề & Giải Toán trên Web App chính.
 */
export default function AiExamWorkspaceTab() {
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const handleRenderVisualBlob = async (kind: 'graph' | 'bbt', expr: string) => {
    const asset = await renderAiVisualAsset(kind, expr);
    return asset?.blob ?? null;
  };

  return (
    <div className="p-4 max-w-3xl mx-auto space-y-4">
      <div className="pb-2 border-b border-slate-200 dark:border-slate-700">
        <h2 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#0d7377]" />
          <span>Trợ lý AI Soạn đề & Giải Toán</span>
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Soạn câu hỏi, tạo cả đề 3 phần (CV mới Bộ GD&amp;ĐT), tạo câu hỏi tương tự và tạo Phiếu học tập từ ảnh, PDF, Word (.doc/.docx) theo SGK Kết nối tri thức với cuộc sống, tự động vẽ hình 300 DPI.
        </p>
      </div>

      {toast && (
        <div
          className={`px-3 py-2 rounded-md border flex items-center gap-2 text-xs shadow-xs ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : toast.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-sky-50 border-sky-200 text-sky-800'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      <AiAssistantPanel
        isWordHost={false}
        widthCm={8}
        renderVisualBlob={handleRenderVisualBlob}
        onToast={showToast}
      />
    </div>
  );
}
