import { GoogleGenAI } from '@google/genai';

const DEFAULT_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
];

let cachedWorkingModel: string | null = null;

async function discoverModels(apiKey: string): Promise<string[]> {
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    if (!r.ok) return [];
    const json = await r.json();
    const list = Array.isArray(json?.models) ? json.models : [];
    return list
      .filter(
        (m: any) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          typeof m.name === 'string' &&
          /gemini/i.test(m.name)
      )
      .map((m: any) => String(m.name).replace(/^models\//, ''))
      .sort((a: string, b: string) => {
        const aFlash = /flash/i.test(a) ? 0 : 1;
        const bFlash = /flash/i.test(b) ? 0 : 1;
        if (aFlash !== bFlash) return aFlash - bFlash;
        return b.localeCompare(a, undefined, { numeric: true });
      });
  } catch {
    return [];
  }
}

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

    const modelsPool = Array.from(
      new Set([cachedWorkingModel, model, ...DEFAULT_MODELS, 'gemini-2.5-flash', 'gemini-2.0-flash'].filter(Boolean) as string[])
    );
    const errors: string[] = [];

    for (const currentKey of keysToTry) {
      const client = new GoogleGenAI({ apiKey: currentKey });
      const tryModels = async (pool: string[]) => {
        for (const modelName of pool) {
          const supportsThinking = /(?:2\.5|3\.)/i.test(modelName);
          const configs: Record<string, any>[] = supportsThinking
            ? [
                {
                  temperature: typeof temperature === 'number' ? temperature : 0.4,
                  maxOutputTokens: 4096,
                  thinkingConfig: { thinkingBudget: 0 },
                },
                {
                  temperature: typeof temperature === 'number' ? temperature : 0.4,
                  maxOutputTokens: 4096,
                },
              ]
            : [
                {
                  temperature: typeof temperature === 'number' ? temperature : 0.4,
                  maxOutputTokens: 4096,
                },
              ];

          for (const cfg of configs) {
            try {
              const response = await client.models.generateContent({
                model: modelName,
                contents,
                config: cfg,
              });
              if (response?.text) {
                cachedWorkingModel = modelName;
                return response.text;
              }
              break;
            } catch (err: any) {
              const msg = err?.message || String(err);
              errors.push(`[...${currentKey.slice(-4)}/${modelName}]: ${msg}`);
              if (/API_KEY_INVALID|key not valid/i.test(msg)) return 'INVALID_KEY';
              if (/thinking/i.test(msg) && cfg.thinkingConfig) {
                continue;
              }
              break;
            }
          }
        }
        return null;
      };

      const firstText = await tryModels(modelsPool);
      if (firstText === 'INVALID_KEY') continue;
      if (firstText) return res.status(200).json({ text: firstText });

      const discovered = await discoverModels(currentKey);
      const fallbackPool = discovered.filter((m) => !modelsPool.includes(m)).slice(0, 5);
      if (fallbackPool.length > 0) {
        const fallbackText = await tryModels(fallbackPool);
        if (fallbackText && fallbackText !== 'INVALID_KEY') {
          return res.status(200).json({ text: fallbackText });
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
