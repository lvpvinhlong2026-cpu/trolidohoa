import { GoogleGenAI } from '@google/genai';

const DEFAULT_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-3-flash-preview',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
];

const INVALID_LEGACY_MODELS = new Set([
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
]);

let cachedWorkingModel: string | null = null;

function isValidModelName(name?: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.trim().length > 0 &&
    !INVALID_LEGACY_MODELS.has(name.trim())
  );
}

function extractTextFromResponse(resp: any): string {
  const parts = resp?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const joined = parts
      .filter((p: any) => typeof p?.text === 'string' && !p?.thought)
      .map((p: any) => p.text)
      .join('');
    if (joined) return joined;
  }
  return typeof resp?.text === 'string' ? resp.text : '';
}

function getModelSortTier(name: string): number {
  if (/gemini/i.test(name) && /flash/i.test(name)) return 0;
  if (/gemini/i.test(name)) return 1;
  return 2;
}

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
          /(?:gemini|gemma-3-(?:27b|12b)-it)/i.test(m.name) &&
          !/embedding|imagen|veo|tts|aqa|robotics|computer-use|audio|live|deep-research|nano/i.test(
            m.name
          )
      )
      .map((m: any) => String(m.name).replace(/^models\//, ''))
      .filter((name: string) => !INVALID_LEGACY_MODELS.has(name))
      .sort((a: string, b: string) => {
        const tierDiff = getModelSortTier(a) - getModelSortTier(b);
        if (tierDiff !== 0) return tierDiff;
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

function buildConfigs(
  modelName: string,
  temperature: number,
  maxOutputTokens: number
): Record<string, any>[] {
  const supportsThinking = /(?:2\.5|3\.)/i.test(modelName);
  return supportsThinking
    ? [
        {
          temperature,
          maxOutputTokens,
          thinkingConfig: { thinkingBudget: 0 },
        },
        {
          temperature,
          maxOutputTokens,
        },
      ]
    : [
        {
          temperature,
          maxOutputTokens,
        },
      ];
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const {
      prompt,
      model,
      apiKey,
      imageBase64,
      imagesBase64,
      temperature,
      maxOutputTokens,
      stream,
    } = req.body || {};

    const rawImages: string[] = [];
    if (Array.isArray(imagesBase64)) {
      for (const img of imagesBase64) {
        if (typeof img === 'string' && img.trim()) {
          rawImages.push(img);
        }
      }
    }
    if (typeof imageBase64 === 'string' && imageBase64.trim() && !rawImages.includes(imageBase64)) {
      rawImages.push(imageBase64);
    }
    const boundedImages = rawImages.slice(0, 4);

    if (!prompt && boundedImages.length === 0) {
      return res.status(400).json({ error: 'Vui lòng nhập yêu cầu đầu vào.' });
    }

    const keysToTry = parseApiKeys(apiKey);
    if (keysToTry.length === 0) {
      return res.status(400).json({
        error: 'Thiếu Gemini API Key. Vui lòng mở "Cài đặt API Key Gemini" ở trên và dán key của bạn vào.',
      });
    }

    let contents: any = prompt;
    if (boundedImages.length > 0) {
      const partsList: any[] = [{ text: prompt || 'Phân tích hình ảnh này:' }];
      for (const img of boundedImages) {
        const match = img.match(/^data:([^;]+);base64,/);
        const mimeType = match ? match[1] : 'image/jpeg';
        const data = img.includes(',') ? img.split(',')[1] : img;
        partsList.push({ inlineData: { mimeType, data } });
      }
      contents = partsList;
    }

    const resolvedTemp = typeof temperature === 'number' ? temperature : 0.4;
    const requestedTokens =
      typeof maxOutputTokens === 'number' && Number.isFinite(maxOutputTokens)
        ? Math.round(maxOutputTokens)
        : 8192;
    const resolvedMaxTokens = Math.max(1024, Math.min(16384, requestedTokens));

    if (cachedWorkingModel && INVALID_LEGACY_MODELS.has(cachedWorkingModel)) {
      cachedWorkingModel = null;
    }

    const modelsPool = Array.from(
      new Set(
        [
          isValidModelName(cachedWorkingModel) ? cachedWorkingModel : null,
          isValidModelName(model) ? model.trim() : null,
          ...DEFAULT_MODELS,
        ].filter(Boolean) as string[]
      )
    );
    const errors: string[] = [];

    if (stream === true) {
      let headersSent = false;

      const tryStreamModels = async (
        client: GoogleGenAI,
        currentKey: string,
        pool: string[]
      ): Promise<'DONE' | 'INVALID_KEY' | 'FAILED'> => {
        for (const modelName of pool) {
          const configs = buildConfigs(modelName, resolvedTemp, resolvedMaxTokens);
          for (const cfg of configs) {
            try {
              const streamIter = await client.models.generateContentStream({
                model: modelName,
                contents,
                config: cfg,
              });

              for await (const chunk of streamIter) {
                const chunkText = extractTextFromResponse(chunk);
                if (!chunkText) continue;

                if (!headersSent) {
                  headersSent = true;
                  cachedWorkingModel = modelName;
                  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
                  res.setHeader('Cache-Control', 'no-cache, no-transform');
                  res.setHeader('Connection', 'keep-alive');
                  if (typeof res.flushHeaders === 'function') {
                    res.flushHeaders();
                  }
                }
                res.write(`data: ${JSON.stringify({ chunk: chunkText })}\n\n`);
              }

              if (headersSent) {
                res.write('data: {"done":true}\n\n');
                res.end();
                return 'DONE';
              }
              errors.push(`[...${currentKey.slice(-4)}/${modelName}]: Empty stream response`);
              break;
            } catch (err: any) {
              const msg = err?.message || String(err);
              if (headersSent) {
                res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
                res.end();
                return 'DONE';
              }
              errors.push(`[...${currentKey.slice(-4)}/${modelName}]: ${msg}`);
              if (
                cachedWorkingModel === modelName &&
                /404|not found|no longer available|429|quota|rate limit|exceeded|resource_exhausted/i.test(msg)
              ) {
                cachedWorkingModel = null;
              }
              if (/API_KEY_INVALID|key not valid|free tier is not available|project-unavailable|set up billing/i.test(msg)) return 'INVALID_KEY';
              if (/thinking/i.test(msg) && cfg.thinkingConfig) {
                continue;
              }
              break;
            }
          }
        }
        return 'FAILED';
      };

      for (const currentKey of keysToTry) {
        const client = new GoogleGenAI({ apiKey: currentKey });
        const firstStatus = await tryStreamModels(client, currentKey, modelsPool);
        if (firstStatus === 'DONE') return;
        if (firstStatus === 'INVALID_KEY') continue;

        const discovered = await discoverModels(currentKey);
        const fallbackPool = discovered.filter((m) => !modelsPool.includes(m)).slice(0, 6);
        if (fallbackPool.length > 0) {
          const fallbackStatus = await tryStreamModels(client, currentKey, fallbackPool);
          if (fallbackStatus === 'DONE') return;
        }
      }

      if (!headersSent) {
        return res.status(500).json({
          error: `Không gọi được Gemini AI. Chi tiết: ${errors.slice(0, 3).join(' | ')}`,
        });
      }
      return;
    }

    for (const currentKey of keysToTry) {
      const client = new GoogleGenAI({ apiKey: currentKey });
      const tryModels = async (pool: string[]) => {
        for (const modelName of pool) {
          const configs = buildConfigs(modelName, resolvedTemp, resolvedMaxTokens);
          for (const cfg of configs) {
            try {
              const response = await client.models.generateContent({
                model: modelName,
                contents,
                config: cfg,
              });
              const text = extractTextFromResponse(response);
              if (text) {
                cachedWorkingModel = modelName;
                return text;
              }
              break;
            } catch (err: any) {
              const msg = err?.message || String(err);
              errors.push(`[...${currentKey.slice(-4)}/${modelName}]: ${msg}`);
              if (
                cachedWorkingModel === modelName &&
                /404|not found|no longer available|429|quota|rate limit|exceeded|resource_exhausted/i.test(msg)
              ) {
                cachedWorkingModel = null;
              }
              if (/API_KEY_INVALID|key not valid|free tier is not available|project-unavailable|set up billing/i.test(msg)) return 'INVALID_KEY';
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
      const fallbackPool = discovered.filter((m) => !modelsPool.includes(m)).slice(0, 6);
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
    if (res.headersSent) {
      try {
        res.write(`data: ${JSON.stringify({ error: err?.message || 'Lỗi máy chủ khi xử lý yêu cầu AI.' })}\n\n`);
        res.end();
      } catch {
        // ignore
      }
      return;
    }
    return res.status(500).json({
      error: err?.message || 'Lỗi máy chủ khi xử lý yêu cầu AI.',
    });
  }
}
