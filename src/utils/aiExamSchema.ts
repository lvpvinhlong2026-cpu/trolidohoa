import { validateLatexSyntax } from '../components/MathRenderer';

export type VerificationStatus = 'verified' | 'uncertain';

export interface AiExamSelfCheck {
  domain_and_range_ok: boolean;
  algebra_and_derivative_ok: boolean;
  solution_matches_answer: boolean;
  notes?: string;
}

export interface AiExamQuestionItem {
  section?: string;
  number: number;
  chapter?: string;
  question_text: string;
  visual_tag?: string;
  options?: string[];
  correct_answer?: string;
  solution?: string;
  verification_status: VerificationStatus;
  uncertainty_reason?: string;
  self_check?: AiExamSelfCheck;
}

export interface AiExamStructuredResponse {
  exam_title?: string;
  verification_status: VerificationStatus;
  uncertainty_reason?: string;
  questions: AiExamQuestionItem[];
}

export interface VerifiedExamParseResult {
  isStructuredJson: boolean;
  examTitle: string;
  overallStatus: VerificationStatus;
  overallUncertaintyReason?: string;
  verifiedMarkdown: string;
  verifiedCount: number;
  uncertainItems: AiExamQuestionItem[];
}

/**
 * JSON Schema bắt buộc cho đầu ra của AI (tương thích Gemini responseSchema).
 */
export const AI_EXAM_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    exam_title: { type: 'string' },
    verification_status: { type: 'string', enum: ['verified', 'uncertain'] },
    uncertainty_reason: { type: 'string' },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          section: { type: 'string' },
          number: { type: 'integer' },
          chapter: { type: 'string' },
          question_text: { type: 'string' },
          visual_tag: { type: 'string' },
          options: {
            type: 'array',
            items: { type: 'string' },
          },
          correct_answer: { type: 'string' },
          solution: { type: 'string' },
          verification_status: { type: 'string', enum: ['verified', 'uncertain'] },
          uncertainty_reason: { type: 'string' },
          self_check: {
            type: 'object',
            properties: {
              domain_and_range_ok: { type: 'boolean' },
              algebra_and_derivative_ok: { type: 'boolean' },
              solution_matches_answer: { type: 'boolean' },
              notes: { type: 'string' },
            },
            required: [
              'domain_and_range_ok',
              'algebra_and_derivative_ok',
              'solution_matches_answer',
            ],
          },
        },
        required: ['number', 'question_text', 'verification_status', 'self_check'],
      },
    },
  },
  required: ['verification_status', 'questions'],
} as const;

export const AI_EXAM_STRICT_VERIFICATION_PROMPT = `
QUY TẮC BẮT BUỘC VỀ ĐỊNH DẠNG JSON & TỰ KIỂM TRA TOÁN HỌC (ZERO-HALLUCINATION):
1. KHÔNG trả về văn bản tự do. BẮT BUỘC trả về DUY NHẤT một đối tượng JSON hợp lệ theo cấu trúc:
{
  "exam_title": "Tiêu đề đề kiểm tra / phiếu học tập (nếu có)",
  "verification_status": "verified" | "uncertain",
  "uncertainty_reason": "Lý do nếu toàn bộ đề chưa chắc chắn (để trống nếu verified)",
  "questions": [
    {
      "section": "Tên phần (vd: PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn)",
      "number": 1,
      "chapter": "Chương I" | "Chương II" | "...",
      "question_text": "Nội dung câu hỏi (chưa gồm chữ Câu 1.)",
      "visual_tag": "CHỈ chọn 1 thẻ phù hợp nhất: [VẼ_BBT: ...] hoặc [VẼ_ĐỒ_THỊ: ...] với hàm số; chỉ dùng [VẼ_HÌNH: <svg>...</svg>] cho hình học (dùng nháy đơn ' trong thuộc tính SVG)",
      "options": ["A. ...", "*B. ...", "C. ...", "D. ..."],
      "correct_answer": "B" hoặc "Đáp số: 12",
      "solution": "Lời giải chi tiết (nếu được yêu cầu)",
      "verification_status": "verified" | "uncertain",
      "uncertainty_reason": "Ghi rõ lý do nếu nghi ngờ/thiếu giả thiết/ảnh mờ",
      "self_check": {
        "domain_and_range_ok": true,
        "algebra_and_derivative_ok": true,
        "solution_matches_answer": true,
        "notes": "Tóm tắt kiểm tra ĐKXĐ, đạo hàm, thế nghiệm"
      }
    }
  ]
}
2. ESCAPE LATEX & TIẾNG VIỆT TRONG JSON:
   - Mọi nội dung tiếng Việt (kể cả trong "solution" và "notes") BẮT BUỘC viết tiếng Việt có dấu đầy đủ, chuẩn chính tả; TUYỆT ĐỐI KHÔNG viết không dấu.
   - Khi cần xuống dòng trong chuỗi JSON, dùng xuống dòng JSON chuẩn (\n), KHÔNG viết thành hai dấu gạch chéo (\\n).
   - Mọi công thức, tập hợp, ký hiệu toán học (ở cả "question_text", "options" A/B/C/D và "solution") BẮT BUỘC bọc trong cặp dấu "$...$" (vd: "A. $\\\\{m; p\\\\}$", "$(1; +\\\\infty)$"); KHÔNG viết LaTeX trần ngoài "$...$".
   - Mọi dấu gạch chéo ngược của lệnh LaTeX trong chuỗi JSON BẮT BUỘC escape thành hai dấu (vd: "\\\\frac{1}{2}", "\\\\sqrt{x}", "\\\\int_0^1", "\\\\vec{a}").
3. QUY TRÌNH TỰ KIỂM TRA 3 BƯỚC BẮT BUỘC CHO MỌI CÂU:
   - Bước 1 (domain_and_range_ok): Kiểm tra điều kiện xác định và miền giá trị.
   - Bước 2 (algebra_and_derivative_ok): Kiểm tra lại phép biến đổi đại số/giải tích (thế nghiệm, dấu đạo hàm, giá trị biên).
   - Bước 3 (solution_matches_answer): Đối chiếu tính nhất quán giữa lời giải và đáp án cuối cùng.
4. CHUẨN SGK KẾT NỐI TRI THỨC VỚI CUỘC SỐNG (GDPT 2018) & ZERO-HALLUCINATION:
   - Bám sát 100% định nghĩa, thuật ngữ, ký hiệu và phương pháp giải của SGK "Kết nối tri thức với cuộc sống" (NXB Giáo dục Việt Nam). Không dùng kiến thức đã giảm tải của chương trình cũ (2006).
   - Nếu đề bài thiếu giả thiết, hình ảnh mờ không đọc rõ số liệu, hoặc quy định chưa được xác thực chắc chắn: TUYỆT ĐỐI KHÔNG ĐOÁN MÒ HAY TỰ BỊA SỐ LIỆU. Đặt verification_status = "uncertain" và ghi uncertainty_reason đúng mẫu:
     "⚠️ Thông tin chưa đủ cơ sở xác thực: [Nêu rõ phần đề mờ / thiếu dữ kiện / chưa có văn bản]. Vui lòng bổ sung hoặc tải lên tài liệu gốc để hệ thống xử lý chính xác."`.trim();

/**
 * Phục hồi chuỗi JSON có chứa ký tự LaTeX bị AI quên double-escape (\frac, \sqrt, \times, \tan, \beta, \rho...).
 */
function repairUnescapedLatexInJson(jsonStr: string): string {
  // Replace single backslash inside strings that is NOT a valid JSON escape (\", \\, \/, \b, \f, \n, \r, \t, \uXXXX)
  // Đặc biệt chú ý các lệnh LaTeX bắt đầu bằng b, f, n, r, t (\beta, \frac, \neq, \right, \tan, \times, \text, \to...)
  return jsonStr.replace(
    /\\(?!["\\/bfnrtu]|u[0-9a-fA-F]{4})/g,
    '\\\\'
  );
}

function escapeControlCharsInsideJsonStrings(jsonStr: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < jsonStr.length; i++) {
    const ch = jsonStr[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (inString) {
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function tryParseJsonPayload(rawText: string): AiExamStructuredResponse | null {
  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  const attempts = [
    cleaned,
    repairUnescapedLatexInJson(cleaned),
    escapeControlCharsInsideJsonStrings(cleaned),
    escapeControlCharsInsideJsonStrings(repairUnescapedLatexInJson(cleaned)),
  ];
  for (const candidate of attempts) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.questions)) {
        return parsed as AiExamStructuredResponse;
      }
    } catch {
      // try next attempt
    }
  }
  return null;
}

function normalizeAiTextNewlines(text: string): string {
  // Chuyển \n bị AI double-escape thành xuống dòng thật (tránh đụng \neq, \nabla, \notin, \nu, \natural, \nrightarrow)
  return text.replace(/\\n(?![a-zA-Z])/g, '\n');
}

function buildQuestionMarkdown(q: AiExamQuestionItem): string {
  const lines: string[] = [];
  const qText = normalizeAiTextNewlines((q.question_text || '').trim());
  const prefix = /^Câu\s+\d+[\.:]/i.test(qText) ? '' : `Câu ${q.number}. `;
  lines.push(`${prefix}${qText}`);

  if (q.visual_tag && q.visual_tag.trim()) {
    lines.push(q.visual_tag.trim().replace(/\s*\n+\s*/g, ' '));
  }

  if (Array.isArray(q.options) && q.options.length > 0) {
    for (const opt of q.options) {
      if (opt && opt.trim()) lines.push(normalizeAiTextNewlines(opt.trim()));
    }
  }

  if (
    q.correct_answer &&
    q.correct_answer.trim() &&
    (!q.options || q.options.length === 0)
  ) {
    const ans = normalizeAiTextNewlines(q.correct_answer.trim());
    lines.push(/^Đáp\s*số:/i.test(ans) ? ans : `Đáp số: ${ans}`);
  }

  if (q.solution && q.solution.trim()) {
    const sol = normalizeAiTextNewlines(q.solution.trim());
    lines.push(/^Lời\s*giải:/i.test(sol) ? sol : `Lời giải: ${sol}`);
  }

  return lines.join('\n');
}

/**
 * Phân tích đầu ra JSON từ AI, thực thi cổng kiểm tra 3 bước và loại bỏ mọi câu "uncertain"
 * khỏi nội dung hiển thị chính thức (đưa vào hàng chờ kiểm tra thủ công).
 */
export function parseAndVerifyAiExamResponse(rawText: string): VerifiedExamParseResult {
  const parsed = tryParseJsonPayload(rawText);

  if (!parsed) {
    // Fallback an toàn nếu model trả về text không đúng JSON schema
    const latexCheck = validateLatexSyntax(rawText);
    return {
      isStructuredJson: false,
      examTitle: '',
      overallStatus: 'uncertain',
      overallUncertaintyReason:
        '⚠️ Thông tin chưa đủ cơ sở xác thực: AI trả về chưa đúng cấu trúc kiểm định chuẩn' +
        (latexCheck.valid
          ? '. Vui lòng bổ sung hoặc thử gửi lại để hệ thống xử lý chính xác.'
          : ` (phát hiện ${latexCheck.errors.length} lỗi cú pháp công thức).`),
      verifiedMarkdown: '',
      verifiedCount: 0,
      uncertainItems: [
        {
          number: 1,
          question_text: rawText.slice(0, 1500),
          verification_status: 'uncertain',
          uncertainty_reason:
            '⚠️ Thông tin chưa đủ cơ sở xác thực: Đầu ra chưa đạt cấu trúc kiểm định chuẩn nên hệ thống tạm giữ để kiểm tra thủ công.',
        },
      ],
    };
  }

  const verifiedSections: string[] = [];
  const uncertainItems: AiExamQuestionItem[] = [];
  let currentSection = '';
  let verifiedCount = 0;

  if (parsed.exam_title && parsed.exam_title.trim()) {
    verifiedSections.push(`**${parsed.exam_title.trim()}**`);
  }

  for (const q of parsed.questions) {
    const selfCheckFailed =
      q.self_check &&
      (!q.self_check.domain_and_range_ok ||
        !q.self_check.algebra_and_derivative_ok ||
        !q.self_check.solution_matches_answer);

    const combinedForLatexCheck = [
      q.question_text || '',
      ...(q.options || []),
      q.correct_answer || '',
      q.solution || '',
    ].join('\n');
    const latexCheck = validateLatexSyntax(combinedForLatexCheck);

    if (q.verification_status !== 'verified' || selfCheckFailed || !latexCheck.valid) {
      const reasons: string[] = [];
      if (q.uncertainty_reason) reasons.push(q.uncertainty_reason);
      if (selfCheckFailed) reasons.push('Không đạt đủ 3 bước tự kiểm tra toán học.');
      if (!latexCheck.valid) reasons.push(`Lỗi cú pháp LaTeX: ${latexCheck.errors[0]}`);
      uncertainItems.push({
        ...q,
        verification_status: 'uncertain',
        uncertainty_reason: reasons.join(' ') || 'Nội dung chưa đủ độ tin cậy.',
      });
      continue;
    }

    if (q.section && q.section.trim() && q.section.trim() !== currentSection) {
      currentSection = q.section.trim();
      verifiedSections.push(`\n**${currentSection}**`);
    }

    verifiedSections.push(buildQuestionMarkdown(q));
    verifiedCount += 1;
  }

  return {
    isStructuredJson: true,
    examTitle: parsed.exam_title?.trim() || '',
    overallStatus:
      parsed.verification_status === 'verified' && verifiedCount > 0 ? 'verified' : 'uncertain',
    overallUncertaintyReason: parsed.uncertainty_reason,
    verifiedMarkdown: verifiedSections.join('\n\n').trim(),
    verifiedCount,
    uncertainItems,
  };
}
