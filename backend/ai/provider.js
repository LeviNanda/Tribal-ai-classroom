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

function pcmToWav(pcmBuffer, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const blockAlign = channels * bitsPerSample / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function parsePcmRate(mimeType) {
  const m = String(mimeType || '').match(/rate=(\d+)/i);
  return m ? Number(m[1]) : 24000;
}

function isPcmMime(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  return m.includes('audio/l16') || m.includes('codec=pcm') || m.includes('audio/pcm');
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

async function geminiTts({ text, language, presenter }) {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) throw Object.assign(new Error('Speech service is not configured.'), { status: 503 });
  const lang = String(language || 'English').trim();
  if (/santali/i.test(lang)) throw Object.assign(new Error('Santali voice is not available yet.'), { status: 400 });

  const cleanText = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleanText) throw Object.assign(new Error('Text is required.'), { status: 400 });
  if (cleanText.length > 4000) throw Object.assign(new Error('Text is too long for speech.'), { status: 400 });

  const gender = String(presenter || 'female').toLowerCase() === 'male' ? 'male' : 'female';
  const voiceName = gender === 'male' ? 'Puck' : 'Kore';
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';
  const prompt = `Speak the following in ${lang} as a warm, clear, unhurried Indian school teacher. Read only the text.\n\n${cleanText}`;

  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName } }
        }
      }
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });

  if (!r.ok) {
    let detail = '';
    try { const j = await r.json(); detail = j?.error?.message || ''; } catch {}
    if (r.status === 429) throw Object.assign(new Error('Speech quota reached. Please try again in a moment.'), { status: 429 });
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('Speech service is not available.'), { status: 503 });
    throw new Error(detail || `Gemini TTS failed: ${r.status}`);
  }

  const data = await r.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const inline = parts.map(p => p.inlineData).find(Boolean);
  if (!inline?.data) throw new Error('Gemini returned no audio');
  const mimeType = inline.mimeType || 'audio/wav';
  const buf = Buffer.from(inline.data, 'base64');
  const wav = isPcmMime(mimeType) ? pcmToWav(buf, parsePcmRate(mimeType), 1, 16) : buf;
  return { audio: wav, mimeType: 'audio/wav', voiceName, model };
}

const FUNCTIONS = ['narrate', 'answer', 'transcribe', 'translate', 'evaluateAnswer', 'indexBook', 'generateLesson', 'tts', 'searchContent'];
const useHttp = process.env.AI_PROVIDER === 'http' && !!process.env.AI_BASE_URL;

const provider = {};
for (const name of FUNCTIONS) {
  const raw = useGemini && name === 'answer'
    ? geminiAnswer
    : (useGemini && name === 'tts' ? geminiTts : (useHttp ? httpRaw(name) : stubRaw[name]));
  provider[name] = args => logged(name, raw, args);
}
provider.generateSpeech = (args) => logged('tts', useGemini ? geminiTts : (useHttp ? httpRaw('tts') : stubRaw.tts), args);

provider.status = () => useGemini ? { provider: 'gemini', available: true, baseUrl: null, note: 'Only question answering uses Gemini.' } : ({
  hasGeminiKey: false,
  provider: useHttp ? 'http' : 'stub',
  available: useHttp,
  baseUrl: useHttp ? process.env.AI_BASE_URL : null,
  note: useHttp ? null : 'Offline stub: AI answers are placeholders, not generated content.'
});

module.exports = provider;
