import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, ClipboardList, Sparkles } from 'lucide-react';
import AiAssistantPanel from '../word-addin/AiAssistantPanel';
import WorksheetBuilderPanel from '../word-addin/WorksheetBuilderPanel';
import { renderAiVisualAsset } from '../utils/aiVisualRenderer';

interface AiExamWorkspaceTabProps {
  mode?: 'ai_exam' | 'worksheet';
}

/**
 * Giao diện Trợ lý AI Soạn đề / Tạo Phiếu học tập trên Web App chính.
 */
export default function AiExamWorkspaceTab({ mode = 'ai_exam' }: AiExamWorkspaceTabProps) {
  const isWorksheet = mode === 'worksheet';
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
          {isWorksheet ? (
            <ClipboardList className="w-4 h-4 text-[#0d7377]" />
          ) : (
            <Sparkles className="w-4 h-4 text-[#0d7377]" />
          )}
          <span>
            {isWorksheet
              ? 'Tạo Phiếu Học Tập (GDPT 2018)'
              : 'Trợ lý AI Soạn đề & Giải Toán'}
          </span>
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isWorksheet
            ? 'Tải tệp bài học (.doc, .docx, .pdf hoặc Ảnh) để AI thiết kế Phiếu học tập (Kiến thức trọng tâm & Ví dụ minh họa) cho học sinh từ trung bình yếu trở lên.'
            : 'Soạn câu hỏi, tạo cả đề 3 phần (CV mới Bộ GD&ĐT), tạo câu hỏi tương tự theo SGK Kết nối tri thức với cuộc sống, tự động vẽ hình 300 DPI.'}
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

      {isWorksheet ? (
        <WorksheetBuilderPanel
          isWordHost={false}
          widthCm={8}
          renderVisualBlob={handleRenderVisualBlob}
          onToast={showToast}
        />
      ) : (
        <AiAssistantPanel
          isWordHost={false}
          widthCm={8}
          renderVisualBlob={handleRenderVisualBlob}
          onToast={showToast}
        />
      )}
    </div>
  );
}
