import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Sparkles, Shuffle } from 'lucide-react';
import AiAssistantPanel from '../word-addin/AiAssistantPanel';
import ExamToolsPanel from '../word-addin/ExamToolsPanel';

/**
 * Giao diện tích hợp 2 cột cho Web App chính:
 * - Cột trái: Trợ lý AI soạn đề & câu hỏi Toán
 * - Cột phải: Chuẩn hóa đề & Trộn đề trắc nghiệm DOCX
 */
export default function AiExamWorkspaceTab() {
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const noopRenderVisualBlob = async () => null;

  return (
    <div className="p-4 max-w-6xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-700">
        <div>
          <h2 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#0d7377]" />
            <span>Trợ lý AI & Công cụ Đề thi Toán học</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Soạn câu hỏi Toán bằng Gemini AI, chuẩn hóa định dạng và trộn đề xuất file Word (.docx) ngay trên một màn hình.
          </p>
        </div>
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <section className="bg-slate-50/70 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#0d7377] pb-1 border-b border-slate-200/80">
            <Sparkles className="w-3.5 h-3.5" />
            <span>1. Trợ lý AI Soạn đề & Giải Toán</span>
          </div>
          <AiAssistantPanel
            isWordHost={false}
            widthCm={8}
            renderVisualBlob={noopRenderVisualBlob}
            onToast={showToast}
          />
        </section>

        <section className="bg-slate-50/70 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#0d7377] pb-1 border-b border-slate-200/80">
            <Shuffle className="w-3.5 h-3.5" />
            <span>2. Chuẩn hóa & Trộn đề trắc nghiệm (.docx)</span>
          </div>
          <ExamToolsPanel isWordHost={false} onToast={showToast} />
        </section>
      </div>
    </div>
  );
}
