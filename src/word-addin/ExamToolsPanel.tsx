import React, { useState } from 'react';
import {
  Wand2,
  Shuffle,
  Download,
  ScanText,
  FileCheck2,
  Copy,
  Loader2,
} from 'lucide-react';
import {
  exportShuffledExamDocx,
  normalizeExamText,
  shuffleExam,
} from '../utils/examTools';
import {
  getDocumentOrSelectionTextFromWord,
  replaceDocumentOrSelectionTextInWord,
} from './officeBridge';

interface ExamToolsPanelProps {
  isWordHost: boolean;
  onToast: (text: string, type?: 'success' | 'error' | 'info') => void;
}

const SAMPLE_EXAM = `Câu 1: Cho hàm số y = x^3 - 3x + 2. Giá trị cực đại của hàm số bằng:
*A. 4
B. 0
C. 2
D. -2

Câu 2: Đường tiệm cận ngang của đồ thị hàm số y = (2x - 1)/(x - 1) là:
A. x = 1
*B. y = 2
C. y = 1
D. x = 2`;

export default function ExamToolsPanel({ isWordHost, onToast }: ExamToolsPanelProps) {
  const [sourceText, setSourceText] = useState<string>(SAMPLE_EXAM);
  const [renumberQuestions, setRenumberQuestions] = useState<boolean>(true);
  const [normalizeOptions, setNormalizeOptions] = useState<boolean>(true);
  const [removeBlankLines, setRemoveBlankLines] = useState<boolean>(true);
  const [appendAnswerTable, setAppendAnswerTable] = useState<boolean>(true);

  const [numVariants, setNumVariants] = useState<number>(4);
  const [startCode, setStartCode] = useState<number>(101);
  const [examTitle, setExamTitle] = useState<string>('ĐỀ KIỂM TRA TOÁN HỌC');
  const [isExporting, setIsExporting] = useState<boolean>(false);

  const handleLoadFromWord = async () => {
    try {
      const res = await getDocumentOrSelectionTextFromWord();
      if (!res.text) {
        onToast('Tài liệu Word hiện đang trống.', 'info');
        return;
      }
      setSourceText(res.text);
      onToast(
        res.source === 'selection'
          ? 'Đã lấy đoạn văn bản đang bôi đen từ Word!'
          : 'Đã lấy toàn bộ nội dung tài liệu Word!',
        'success'
      );
    } catch {
      onToast('Không thể đọc nội dung từ Word.', 'error');
    }
  };

  const handleNormalize = async (applyToWord: boolean) => {
    if (!sourceText.trim()) {
      onToast('Vui lòng nhập hoặc lấy nội dung đề từ Word.', 'error');
      return;
    }

    const normalized = normalizeExamText(sourceText, {
      renumberQuestions,
      normalizeOptions,
      removeBlankLines,
      appendAnswerTable,
    });
    setSourceText(normalized);

    if (applyToWord) {
      try {
        const res = await replaceDocumentOrSelectionTextInWord(normalized);
        onToast(res.message, res.mode === 'word' ? 'success' : 'info');
      } catch (err: any) {
        onToast(err?.message || 'Lỗi khi cập nhật vào Word.', 'error');
      }
    } else {
      onToast('Đã chuẩn hóa đề thi!', 'success');
    }
  };

  const handleShuffleAndDownload = async () => {
    if (!sourceText.trim()) {
      onToast('Chưa có nội dung đề để trộn.', 'error');
      return;
    }

    setIsExporting(true);
    try {
      const result = shuffleExam(sourceText, numVariants, startCode);
      const blob = await exportShuffledExamDocx(result, examTitle.trim() || 'ĐỀ KIỂM TRA TOÁN HỌC');

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `TronDe_${numVariants}MaDe_${startCode}.docx`;
      a.click();
      URL.revokeObjectURL(url);

      onToast(
        `Đã trộn xong ${numVariants} mã đề (${result.variants.map((v) => v.code).join(', ')}) và tải file DOCX!`,
        'success'
      );
    } catch (err: any) {
      onToast(err?.message || 'Không thể trộn đề. Kiểm tra lại định dạng Câu / A.B.C.D.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleShuffleCopyText = async () => {
    try {
      const result = shuffleExam(sourceText, numVariants, startCode);
      const combined = [
        ...result.variants.map((v) => v.text),
        '==============================',
        result.answerTableText,
      ].join('\n\n');
      await navigator.clipboard.writeText(combined);
      onToast(`Đã sao chép ${numVariants} mã đề và bảng đáp án vào Clipboard!`, 'success');
    } catch (err: any) {
      onToast(err?.message || 'Không thể trộn đề.', 'error');
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Khung nhập/lấy nội dung đề */}
      <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-[11px] text-slate-700">Nội dung đề thi</span>
          {isWordHost && (
            <button
              type="button"
              onClick={handleLoadFromWord}
              className="flex items-center gap-1 px-2 py-1 rounded bg-teal-50 hover:bg-teal-100 text-[#0d7377] font-semibold text-[10px] border border-teal-200"
            >
              <ScanText className="w-3 h-3" />
              <span>Lấy từ Word</span>
            </button>
          )}
        </div>

        <textarea
          value={sourceText}
          onChange={(e) => setSourceText(e.target.value)}
          rows={7}
          className="w-full px-2 py-1.5 rounded border border-slate-300 text-[11px] font-sans leading-relaxed focus:outline-none focus:border-[#0d7377]"
          placeholder="Dán đề thi hoặc bấm 'Lấy từ Word'. Đáp án đúng đánh dấu *A. hoặc [ĐÚNG]."
        />
        <p className="text-[10px] text-slate-500">
          Mẹo: Đánh dấu đáp án đúng bằng <b>*A.</b> hoặc <b>[ĐÚNG]</b> để tạo bảng đáp án & trộn đề tự động.
        </p>
      </div>

      {/* Chuẩn hóa đề */}
      <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2">
        <div className="flex items-center gap-1.5 font-bold text-[11px] text-slate-800">
          <Wand2 className="w-3.5 h-3.5 text-[#0d7377]" />
          <span>Chuẩn hóa đề thi</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={renumberQuestions}
              onChange={(e) => setRenumberQuestions(e.target.checked)}
              className="accent-[#0d7377]"
            />
            <span>Đánh lại số câu</span>
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={normalizeOptions}
              onChange={(e) => setNormalizeOptions(e.target.checked)}
              className="accent-[#0d7377]"
            />
            <span>Chuẩn hóa A.B.C.D.</span>
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={removeBlankLines}
              onChange={(e) => setRemoveBlankLines(e.target.checked)}
              className="accent-[#0d7377]"
            />
            <span>Xóa dòng trống thừa</span>
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={appendAnswerTable}
              onChange={(e) => setAppendAnswerTable(e.target.checked)}
              className="accent-[#0d7377]"
            />
            <span>Tạo bảng đáp án</span>
          </label>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={() => handleNormalize(false)}
            className="flex-1 py-1.5 px-2 rounded border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-[11px]"
          >
            Chuẩn hóa tại đây
          </button>
          <button
            type="button"
            onClick={() => handleNormalize(true)}
            className="flex-1 py-1.5 px-2 rounded bg-[#0d7377] hover:bg-[#0a5c5f] text-white font-semibold text-[11px] flex items-center justify-center gap-1"
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>{isWordHost ? 'Cập nhật Word' : 'Sao chép chuẩn'}</span>
          </button>
        </div>
      </div>

      {/* Trộn đề trắc nghiệm */}
      <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2">
        <div className="flex items-center gap-1.5 font-bold text-[11px] text-slate-800">
          <Shuffle className="w-3.5 h-3.5 text-[#0d7377]" />
          <span>Trộn đề trắc nghiệm nhanh</span>
        </div>

        <div>
          <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Tiêu đề đề thi</label>
          <input
            type="text"
            value={examTitle}
            onChange={(e) => setExamTitle(e.target.value)}
            className="w-full px-2 py-1 rounded border border-slate-300 text-[11px]"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Số mã đề</label>
            <select
              value={numVariants}
              onChange={(e) => setNumVariants(Number(e.target.value))}
              className="w-full px-2 py-1 rounded border border-slate-300 bg-slate-50 text-[11px]"
            >
              <option value={2}>2 mã đề</option>
              <option value={4}>4 mã đề</option>
              <option value={6}>6 mã đề</option>
              <option value={8}>8 mã đề</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Mã bắt đầu</label>
            <input
              type="number"
              value={startCode}
              onChange={(e) => setStartCode(Number(e.target.value) || 101)}
              className="w-full px-2 py-1 rounded border border-slate-300 text-[11px]"
            />
          </div>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={handleShuffleAndDownload}
            disabled={isExporting}
            className="flex-1 py-2 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-[11px] flex items-center justify-center gap-1.5"
          >
            {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            <span>Trộn & Tải DOCX</span>
          </button>
          <button
            type="button"
            onClick={handleShuffleCopyText}
            className="px-2.5 py-2 rounded-md border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-[11px] flex items-center gap-1"
            title="Sao chép văn bản đã trộn"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy</span>
          </button>
        </div>
      </div>
    </div>
  );
}
