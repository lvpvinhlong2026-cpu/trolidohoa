import { GoogleGenAI } from '@google/genai';

const DEFAULT_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
];

function parseApiKeys(raw?: string): string[] {
  const keys: string[] = [];
  if (raw && typeof raw === 'string') {
    for (const part of raw.split(/[\n,;]+/)) {
      const trimmed = part.trim();
      if (trimmed) keys.push(trimmed);
    }
  }
  const envKeys = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.API_KEY,
  ];
  for (const k of envKeys) {
    if (k && k.trim()) {
      for (const part of k.split(/[\n,;]+/)) {
        const trimmed = part.trim();
        if (trimmed) keys.push(trimmed);
      }
    }
  }
  return Array.from(new Set(keys));
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { prompt, model, apiKey, imageBase64, temperature } = req.body || {};
    if (!prompt && !imageBase64) {
      return res.status(400).json({ error: 'Vui lòng nhập yêu cầu đầu vào.' });
    }

    const keysToTry = parseApiKeys(apiKey);
    if (keysToTry.length === 0) {
      return res.status(400).json({
        error: 'Thiếu Gemini API Key. Vui lòng mở "Cài đặt API Key Gemini" ở trên và dán key của bạn vào.',
      });
    }

    let contents: any = prompt;
    if (imageBase64 && typeof imageBase64 === 'string') {
      const match = imageBase64.match(/^data:([^;]+);base64,/);
      const mimeType = match ? match[1] : 'image/jpeg';
      const data = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      contents = [
        { text: prompt || 'Phân tích hình ảnh này:' },
        { inlineData: { mimeType, data } },
      ];
    }

    const modelsPool = Array.from(new Set([model, ...DEFAULT_MODELS].filter(Boolean) as string[]));
    const errors: string[] = [];

    for (const currentKey of keysToTry) {
      const client = new GoogleGenAI({ apiKey: currentKey });
      for (const modelName of modelsPool) {
        try {
          const response = await client.models.generateContent({
            model: modelName,
            contents,
            config: {
              temperature: typeof temperature === 'number' ? temperature : 0.4,
              maxOutputTokens: 8192,
            },
          });
          if (response?.text) {
            return res.status(200).json({ text: response.text });
          }
        } catch (err: any) {
          const msg = err?.message || String(err);
          errors.push(`[...${currentKey.slice(-4)}/${modelName}]: ${msg}`);
          if (/API_KEY_INVALID|key not valid/i.test(msg)) break;
        }
      }
    }

    return res.status(500).json({
      error: `Không gọi được Gemini AI. Chi tiết: ${errors.slice(0, 3).join(' | ')}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      error: err?.message || 'Lỗi máy chủ khi xử lý yêu cầu AI.',
    });
  }
}
