import { Logger } from '@nestjs/common';

type Phase = 'classify' | 'reply';
type Attempt<T> = { value: T } | { retry: boolean; stop?: boolean };
const transient = new Set([408, 500, 502, 503, 504]);
const defaults = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'];

// Per-process health only: no DB writes, no shared customer history.
export class GeminiClient {
  private readonly logger = new Logger('ChatbotGemini');
  private readonly cooldown = new Map<string, number>();
  private lastSuccess = '';
  private authUntil = 0;

  private models(phase: Phase): string[] {
    const configured = [
      process.env.GEMINI_MODEL?.trim() || defaults[0],
      process.env.GEMINI_FALLBACK_MODEL?.trim() || defaults[1],
      ...(process.env.GEMINI_EXTRA_MODELS ?? '').split(',').map(s => s.trim()),
      ...defaults,
    ];
    if (phase === 'reply') configured.unshift(process.env.GEMINI_REPLY_MODEL?.trim() || this.lastSuccess);
    return [...new Set(configured.filter(m => /^[a-zA-Z0-9._-]{1,100}$/.test(m)))].slice(0, 4);
  }

  async requestJson<T>(body: string, phase: Phase, validate: (raw: unknown) => T | null): Promise<T | null> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || Date.now() < this.authUntil) return null;
    const now = Date.now();
    for (const [model, until] of this.cooldown) if (until <= now) this.cooldown.delete(model);
    const models = this.models(phase).filter(m => !this.cooldown.has(m));
    // Budgets fit within the frontend's 60-second request timeout.
    const deadline = now + (phase === 'classify' ? 24000 : 12000);
    const limit = phase === 'classify' ? 6500 : 3500;
    let retryModel: string | undefined;

    const attempt = async (model: string): Promise<Attempt<T>> => {
      const remaining = deadline - Date.now();
      if (remaining < 500) return { retry: false, stop: true };
      const signal = AbortSignal.timeout(Math.min(remaining, limit));
      this.logger.log(`Gemini ${phase}: ${model}`);
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body, signal,
        });
        if (!res.ok) {
          this.logger.warn(`Gemini ${model} HTTP ${res.status}`);
          await res.body?.cancel().catch(() => undefined);
          if ([401, 403].includes(res.status)) {
            this.authUntil = Date.now() + 30000;
            return { retry: false, stop: true };
          }
          if (res.status === 429) {
            const header = res.headers.get('retry-after');
            const seconds = header && /^\d+$/.test(header) ? Number(header) * 1000 : header ? Date.parse(header) - Date.now() : 0;
            this.cooldown.set(model, Date.now() + Math.min(300000, Math.max(30000, Number.isFinite(seconds) ? seconds : 0)));
            return { retry: false };
          }
          if (res.status === 404) {
            this.cooldown.set(model, Date.now() + 60000);
            return { retry: false };
          }
          if (transient.has(res.status)) {
            this.cooldown.set(model, Date.now() + 10000);
            return { retry: true };
          }
          // Bad request, forbidden content, etc.: do not blindly retry.
          return { retry: false, stop: true };
        }
        const data = await res.json() as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
        try {
          const raw = data.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text ?? '').join('') ?? '';
          const value = validate(JSON.parse(raw));
          if (value !== null) {
            this.lastSuccess = model;
            this.cooldown.delete(model);
            this.logger.log(`Gemini ${model}: OK (${phase})`);
            return { value };
          }
        } catch { /* Invalid JSON/schema is not a valid AI answer. */ }
        this.logger.warn(`Gemini ${model}: invalid response (${phase})`);
        return { retry: false };
      } catch {
        this.logger.warn(`Gemini ${model}: network/timeout (${phase})`);
        this.cooldown.set(model, Date.now() + 10000);
        return { retry: true };
      }
    };

    for (const model of models) {
      const result = await attempt(model);
      if ('value' in result) return result.value;
      if (result.stop) return null;
      if (result.retry && !retryModel) retryModel = model;
    }
    // One retry at most, after rotation; no retry for 429/401/403/404.
    const delay = 500 + Math.floor(Math.random() * 250);
    if (retryModel && deadline - Date.now() > delay + 500) {
      await new Promise<void>(resolve => setTimeout(resolve, delay));
      const result = await attempt(retryModel);
      if ('value' in result) return result.value;
    }
    return null;
  }
}
