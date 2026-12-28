/**
 * AI INTEGRATION POINT
 *
 * The rest of the app only calls these functions, so the provider can be
 * swapped without touching routes or frontend:
 *
 * narrate({lesson, language, presenter})        -> { text, audioUrl|null, subtitles }
 * answer({question, lesson, language})          -> { text, audioUrl|null }
 * transcribe({audioBase64, language})           -> { text }
 * translate({text, from, to})                   -> { text }
 * evaluateAnswer({question, spoken, language})  -> { correct, recognized }
 * indexBook({bookId, fileUrl, classId, subjectId}) -> { queued }
 * generateLesson({classNo, subject, topic, language}) -> { title, content }
 * tts({text, language, presenter})              -> { audioUrl|null }
 * searchContent({query, classId, subjectId})    -> { results: [] }
 *
 * AI_PROVIDER=stub  -> offline placeholder that never pretends to be real AI.
 * AI_PROVIDER=http  -> POST {AI_BASE_URL}/<fn> with the args as JSON body.
 *                      Timeout: AI_TIMEOUT_MS (default 20s), retries: AI_RETRIES (default 2).
 */
const logger = require('../lib/logger');

const TIMEOUT_MS = +(process.env.AI_TIMEOUT_MS || 20000);
const RETRIES = Math.max(0, +(process.env.AI_RETRIES || 2));

async function logged(name, fn, args) {
  const started = Date.now();
  try {
    const out = await fn(args);
    logger.info('ai.call', { fn: name, ms: Date.now() - started, ok: true });
    return out;
  } catch (e) {
    logger.error('ai.call', { fn: name, ms: Date.now() - started, ok: false, error: e.message });
    throw Object.assign(new Error('The AI service is unavailable right now. Please try again.'), { status: 503 });
  }
}

/* ---------- Offline stub: clearly marked, never fabricated content ---------- */
const stubRaw = {
  async narrate({ lesson }) { return { text: lesson?.content || '', audioUrl: null, subtitles: lesson?.content || '' }; },
  async answer({ question, lesson }) {
    return { text: `(AI not connected yet) You asked: "${question}". Current topic: ${lesson?.title || 'n/a'}.`, audioUrl: null };
  },
  async transcribe() { return { text: '' }; },
  async translate({ text }) { return { text }; },
  async evaluateAnswer({ question, spoken }) {
    return { recognized: spoken, correct: (question?.answerText || '').toLowerCase() === (spoken || '').toLowerCase().trim() };
  },
  async indexBook({ bookId }) { return { queued: true, bookId }; },
  async generateLesson() { return { title: '', content: '', unavailable: true }; },
  async tts() { return { audioUrl: null }; },
  async searchContent() { return { results: [] }; }
};

/* ---------- HTTP provider ---------- */
function httpRaw(name) {
  return async (args) => {
    let lastErr;
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      try {
        const r = await fetch(`${process.env.AI_BASE_URL}/${name}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.AI_API_KEY || ''}` },
          body: JSON.stringify(args),
          signal: AbortSignal.timeout(TIMEOUT_MS)
        });
        if (!r.ok) throw new Error(`AI service ${name} failed: ${r.status}`);
        return await r.json();
      } catch (e) {
        lastErr = e;
        if (e.name === 'TimeoutError' || e.name === 'AbortError') break; // no point retrying a timeout
        await new Promise(res => setTimeout(res, 250 * (attempt + 1)));
      }
    }
    throw lastErr;
  };
}

/* ---------- Gemini: answers classroom questions from the current lesson only ---------- */
const useGemini = !!(process.env.GEMINI_API_KEY || '').trim();

async function geminiAnswer({ question, lesson, language }) {
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const prompt = `You are a kind school teacher. Answer in ${language || 'English'}, in at most 4 simple sentences.
Use only the lesson below. If the answer is not in it, say that this lesson does not cover it.

Lesson title: ${lesson?.title || ''}
Lesson text: ${lesson?.content || ''}

Student question: ${String(question || '').slice(0, 500)}`;
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY.trim() },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!r.ok) throw new Error(`Gemini failed: ${r.status}`);
  const data = await r.json();
  const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
  if (!text) throw new Error('Gemini returned no text');
  return { text, audioUrl: null };
}

const FUNCTIONS = ['narrate', 'answer', 'transcribe', 'translate', 'evaluateAnswer', 'indexBook', 'generateLesson', 'tts', 'searchContent'];
const useHttp = process.env.AI_PROVIDER === 'http' && !!process.env.AI_BASE_URL;

const provider = {};
for (const name of FUNCTIONS) {
  const raw = useGemini && name === 'answer' ? geminiAnswer : useHttp ? httpRaw(name) : stubRaw[name];
  provider[name] = args => logged(name, raw, args);
}

provider.status = () => useGemini ? { provider: 'gemini', available: true, baseUrl: null, note: 'Only question answering uses Gemini.' } : ({
  hasGeminiKey: false,
  provider: useHttp ? 'http' : 'stub',
  available: useHttp,
  baseUrl: useHttp ? process.env.AI_BASE_URL : null,
  note: useHttp ? null : 'Offline stub: AI answers are placeholders, not generated content.'
});

module.exports = provider;
