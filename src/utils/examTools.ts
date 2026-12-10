import {
  AlignmentType,
  Document,
  Packer,
  PageBreak,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

export interface NormalizeExamOptions {
  renumberQuestions: boolean;
  normalizeOptions: boolean;
  removeBlankLines: boolean;
  appendAnswerTable: boolean;
}

export interface ParsedOption {
  label: 'A' | 'B' | 'C' | 'D';
  text: string;
  isCorrect: boolean;
}

export interface ParsedQuestion {
  originalNumber: number;
  stem: string;
  options: ParsedOption[];
  solution?: string;
}

export interface ShuffledVariant {
  code: string;
  questions: ParsedQuestion[];
  text: string;
  answers: { number: number; answer: string }[];
}

export interface ShuffleExamResult {
  variants: ShuffledVariant[];
  answerTableText: string;
}

const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  'n': 'ⁿ',
  'x': 'ˣ',
};

const SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  'n': 'ₙ',
  'i': 'ᵢ',
};

function toSuperscript(str: string): string {
  return str
    .split('')
    .map((ch) => SUPERSCRIPT_MAP[ch] ?? ch)
    .join('');
}

function toSubscript(str: string): string {
  return str
    .split('')
    .map((ch) => SUBSCRIPT_MAP[ch] ?? ch)
    .join('');
}

/**
 * Chuyển các biểu thức LaTeX phổ biến sang chữ Unicode dễ đọc trong Word
 * (dùng khi không chọn chế độ giữ nguyên LaTeX cho MathType Toggle TeX).
 */
export function convertLatexToUnicode(input: string): string {
  let out = input;
  // Bỏ cặp $$...$$ hoặc $...$
  out = out.replace(/\$\$([\s\S]*?)\$\$/g, '$1').replace(/\$([^$]+?)\$/g, '$1');
  // Phân số \frac{a}{b} -> (a)/(b) hoặc a/b nếu đơn giản
  out = out.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, (_m, a, b) => {
    const cleanA = a.trim();
    const cleanB = b.trim();
    const wrapA = /[+\-\s]/.test(cleanA) ? `(${cleanA})` : cleanA;
    const wrapB = /[+\-\s]/.test(cleanB) ? `(${cleanB})` : cleanB;
    return `${wrapA}/${wrapB}`;
  });
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');
  out = out
    .replace(/\\left\b|\\right\b/g, '')
    .replace(/\\leq?\b/g, '≤')
    .replace(/\\geq?\b/g, '≥')
    .replace(/\\neq?\b/g, '≠')
    .replace(/\\approx/g, '≈')
    .replace(/\\infty/g, '∞')
    .replace(/\\pi/g, 'π')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\Delta/g, 'Δ')
    .replace(/\\delta/g, 'δ')
    .replace(/\\varphi|\\phi/g, 'φ')
    .replace(/\\theta/g, 'θ')
    .replace(/\\cdot/g, '·')
    .replace(/\\times/g, '×')
    .replace(/\\pm/g, '±')
    .replace(/\\in\b/g, '∈')
    .replace(/\\notin\b/g, '∉')
    .replace(/\\subset/g, '⊂')
    .replace(/\\cup/g, '∪')
    .replace(/\\cap/g, '∩')
    .replace(/\\forall/g, '∀')
    .replace(/\\exists/g, '∃')
    .replace(/\\Rightarrow/g, '⇒')
    .replace(/\\Leftrightarrow/g, '⇔')
    .replace(/\\rightarrow|\\to\b/g, '→')
    .replace(/\\mathbb\{R\}/g, 'ℝ')
    .replace(/\\mathbb\{N\}/g, 'ℕ')
    .replace(/\\mathbb\{Z\}/g, 'ℤ')
    .replace(/\\mathbb\{Q\}/g, 'ℚ');

  // Số mũ x^{2} hoặc x^2
  out = out.replace(/\^\{([^{}]+)\}/g, (_m, exp) => toSuperscript(exp));
  out = out.replace(/\^([0-9+\-nx])/g, (_m, exp) => toSuperscript(exp));
  // Chỉ số dưới a_{1} hoặc a_1
  out = out.replace(/_\{([^{}]+)\}/g, (_m, sub) => toSubscript(sub));
  out = out.replace(/_([0-9ni])/g, (_m, sub) => toSubscript(sub));

  return out;
}

/**
 * Chuẩn hóa văn bản đề thi Toán (đánh số câu, chuẩn hóa A/B/C/D, xóa dòng trống, tạo bảng đáp án).
 */
export function normalizeExamText(raw: string, options: NormalizeExamOptions): string {
  let text = raw.replace(/\r\n/g, '\n');

  if (options.removeBlankLines) {
    text = text
      .split('\n')
      .map((line) => line.trimEnd())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  if (options.normalizeOptions) {
    // Chuẩn hóa các dạng a), A), a., A: thành A. (giữ nguyên dấu * nếu có ở trước)
    text = text.replace(/(^|\s)(\*?)([A-Da-d])\s*[\)\.\:]\s+/gm, (_m, prefix, star, letter) => {
      return `${prefix}${star}${letter.toUpperCase()}. `;
    });
  }

  if (options.renumberQuestions) {
    let qIndex = 1;
    text = text.replace(/^(?:Câu|Bài)\s+\d+\s*[:\.\-]?\s*/gim, () => {
      const label = `Câu ${qIndex}. `;
      qIndex += 1;
      return label;
    });
  }

  if (options.appendAnswerTable) {
    const parsed = parseMultipleChoiceQuestions(text);
    const answers = parsed
      .map((q, idx) => {
        const correct = q.options.find((o) => o.isCorrect);
        return correct ? `${idx + 1}.${correct.label}` : null;
      })
      .filter(Boolean) as string[];

    if (answers.length > 0) {
      const rows: string[] = [];
      for (let i = 0; i < answers.length; i += 10) {
        rows.push(answers.slice(i, i + 10).join('   '));
      }
      text = `${text.trim()}\n\n--- BẢNG ĐÁP ÁN ---\n${rows.join('\n')}`;
    }
  }

  return text;
}

/**
 * Phân tích danh sách câu hỏi trắc nghiệm 4 lựa chọn từ văn bản.
 * Hỗ trợ đánh dấu đáp án đúng bằng: *A., A*., [ĐÚNG], hoặc <u>A.</u>.
 */
export function parseMultipleChoiceQuestions(raw: string): ParsedQuestion[] {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const blocks = normalized
    .split(/(?=^(?:Câu|Bài)\s+\d+[\s:\.\-])/gim)
    .map((b) => b.trim())
    .filter((b) => /^(?:Câu|Bài)\s+\d+/i.test(b));

  const questions: ParsedQuestion[] = [];

  for (const block of blocks) {
    const headerMatch = block.match(/^(?:Câu|Bài)\s+(\d+)\s*[:\.\-]?\s*([\s\S]*)$/i);
    if (!headerMatch) continue;

    const originalNumber = Number(headerMatch[1]);
    let body = headerMatch[2].trim();

    // Tách phần Lời giải nếu có
    let solution: string | undefined;
    const solMatch = body.match(/\n(?:Lời giải|Hướng dẫn(?:\s+giải)?)\s*[:\.]?\s*([\s\S]*)$/i);
    if (solMatch && solMatch.index !== undefined) {
      solution = solMatch[1].trim();
      body = body.slice(0, solMatch.index).trim();
    }

    // Tìm 4 phương án A, B, C, D
    const optionRegex = /(?:^|\s)(\*?(?:<u>)?[A-D](?:<\/u>)?\*?\s*[\.\)])\s*/g;
    const matches = Array.from(body.matchAll(optionRegex));
    if (matches.length < 4) continue;

    // Lấy 4 match đầu tiên tương ứng A, B, C, D
    const optMatches = matches.slice(0, 4);
    const stem = body.slice(0, optMatches[0].index).trim();
    const options: ParsedOption[] = [];

    for (let i = 0; i < 4; i++) {
      const m = optMatches[i];
      const nextStart = i < 3 ? optMatches[i + 1].index! : body.length;
      const contentStart = (m.index ?? 0) + m[0].length;
      let optText = body.slice(contentStart, nextStart).trim();

      const rawMarker = m[1];
      let isCorrect = rawMarker.includes('*') || /<u>/i.test(rawMarker);
      if (/\[ĐÚNG\]/i.test(optText)) {
        isCorrect = true;
        optText = optText.replace(/\[ĐÚNG\]/gi, '').trim();
      }
      if (/^<u>[\s\S]*<\/u>$/i.test(optText)) {
        isCorrect = true;
        optText = optText.replace(/^<u>|<\/u>$/gi, '').trim();
      }

      const labelMatch = rawMarker.match(/[A-D]/);
      const label = (labelMatch ? labelMatch[0] : ['A', 'B', 'C', 'D'][i]) as 'A' | 'B' | 'C' | 'D';
      options.push({ label, text: optText, isCorrect });
    }

    if (stem && options.length === 4) {
      questions.push({ originalNumber, stem, options, solution });
    }
  }

  return questions;
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Trộn đề trắc nghiệm thành nhiều mã đề (trộn cả thứ tự câu và phương án A/B/C/D).
 */
export function shuffleExam(
  raw: string,
  numVariants = 4,
  startCode = 101
): ShuffleExamResult {
  const parsed = parseMultipleChoiceQuestions(raw);
  if (parsed.length === 0) {
    throw new Error(
      'Không tìm thấy câu hỏi trắc nghiệm hợp lệ (cần dạng "Câu 1. ... A. ... B. ... C. ... D. ...").'
    );
  }

  const labels: ('A' | 'B' | 'C' | 'D')[] = ['A', 'B', 'C', 'D'];
  const variants: ShuffledVariant[] = [];

  for (let v = 0; v < numVariants; v++) {
    const code = String(startCode + v);
    const shuffledQuestions = shuffleArray(parsed).map((q) => {
      const shuffledOpts = shuffleArray(q.options).map((opt, idx) => ({
        ...opt,
        label: labels[idx],
      }));
      return {
        ...q,
        options: shuffledOpts,
      };
    });

    const answers = shuffledQuestions.map((q, idx) => {
      const correct = q.options.find((o) => o.isCorrect);
      return {
        number: idx + 1,
        answer: correct ? correct.label : '?',
      };
    });

    const lines: string[] = [`MÃ ĐỀ ${code}`, ''];
    shuffledQuestions.forEach((q, idx) => {
      lines.push(`Câu ${idx + 1}. ${q.stem}`);
      q.options.forEach((opt) => {
        lines.push(`${opt.label}. ${opt.text}`);
      });
      lines.push('');
    });

    variants.push({
      code,
      questions: shuffledQuestions,
      text: lines.join('\n').trim(),
      answers,
    });
  }

  const answerLines: string[] = ['BẢNG ĐÁP ÁN TỔNG HỢP', ''];
  for (const variant of variants) {
    const pairs = variant.answers.map((a) => `${a.number}.${a.answer}`);
    answerLines.push(`Mã đề ${variant.code}: ${pairs.join('  ')}`);
  }

  return {
    variants,
    answerTableText: answerLines.join('\n'),
  };
}

/**
 * Xuất kết quả trộn đề ra file Word (.docx) gồm từng mã đề trên trang riêng và bảng đáp án.
 */
export async function exportShuffledExamDocx(
  result: ShuffleExamResult,
  examTitle = 'ĐỀ KIỂM TRA TOÁN HỌC'
): Promise<Blob> {
  const children: (Paragraph | Table)[] = [];

  result.variants.forEach((variant, vIdx) => {
    if (vIdx > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 120 },
        children: [
          new TextRun({ text: `${examTitle} - MÃ ĐỀ ${variant.code}`, bold: true, size: 28 }),
        ],
      })
    );

    variant.questions.forEach((q, idx) => {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 60 },
          children: [
            new TextRun({ text: `Câu ${idx + 1}. `, bold: true, size: 24 }),
            new TextRun({ text: q.stem, size: 24 }),
          ],
        })
      );

      q.options.forEach((opt) => {
        children.push(
          new Paragraph({
            indent: { left: 360 },
            spacing: { after: 40 },
            children: [
              new TextRun({ text: `${opt.label}. `, bold: true, size: 24 }),
              new TextRun({ text: opt.text, size: 24 }),
            ],
          })
        );
      });
    });
  });

  // Trang cuối: Bảng đáp án tổng hợp
  children.push(new Paragraph({ children: [new PageBreak()] }));
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
      children: [new TextRun({ text: 'BẢNG ĐÁP ÁN TỔNG HỢP', bold: true, size: 28 })],
    })
  );

  const numQuestions = result.variants[0]?.answers.length ?? 0;
  const headerCells = [
    new TableCell({
      children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Câu', bold: true, size: 22 })] })],
    }),
    ...result.variants.map(
      (v) =>
        new TableCell({
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [new TextRun({ text: `Mã ${v.code}`, bold: true, size: 22 })],
            }),
          ],
        })
    ),
  ];

  const rows: TableRow[] = [new TableRow({ children: headerCells })];

  for (let i = 0; i < numQuestions; i++) {
    const rowCells = [
      new TableCell({
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: String(i + 1), bold: true, size: 22 })],
          }),
        ],
      }),
      ...result.variants.map(
        (v) =>
          new TableCell({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: v.answers[i]?.answer || '-', size: 22 })],
              }),
            ],
          })
      ),
    ];
    rows.push(new TableRow({ children: rowCells }));
  }

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows,
    })
  );

  const doc = new Document({
    sections: [{ children }],
  });

  return Packer.toBlob(doc);
}
