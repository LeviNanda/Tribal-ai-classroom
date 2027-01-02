/**
 * HTTP client for the Model 2 Python Teaching Engine microservice.
 *
 * Env vars:
 *   MODEL2_BASE_URL   (e.g. http://127.0.0.1:8000)
 *   MODEL2_API_KEY    (optional shared secret sent as x-api-key)
 *   MODEL2_TIMEOUT_MS (default 180000 ms for chapter OCR/preparation)
 */
const logger = require('./logger');

function getConfig() {
  const baseUrl = String(process.env.MODEL2_BASE_URL || '').trim().replace(/\/+$/, '');
  const apiKey = String(process.env.MODEL2_API_KEY || '').trim();
  const timeoutMs = Math.max(5000, Number(process.env.MODEL2_TIMEOUT_MS || 180000));
  return { baseUrl, apiKey, timeoutMs, configured: !!baseUrl };
}

function authHeaders(apiKey, extra = {}) {
  return apiKey ? { 'x-api-key': apiKey, ...extra } : { ...extra };
}

async function request(method, path, { body, headers, timeoutMs } = {}) {
  const cfg = getConfig();
  if (!cfg.configured) {
    throw Object.assign(
      new Error('Model 2 teaching engine is not configured. Set MODEL2_BASE_URL on the backend.'),
      { status: 503, code: 'MODEL2_NOT_CONFIGURED' }
    );
  }
  const url = cfg.baseUrl + path;
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const reqHeaders = authHeaders(
    cfg.apiKey,
    body && !isForm ? { 'Content-Type': 'application/json', ...(headers || {}) } : (headers || {})
  );
  const started = Date.now();
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: reqHeaders,
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
      signal: AbortSignal.timeout(timeoutMs || cfg.timeoutMs)
    });
  } catch (e) {
    logger.error('model2.network', { method, path, ms: Date.now() - started, error: e.message });
    throw Object.assign(
      new Error('Cannot reach the Model 2 teaching engine right now. Make sure it is running.'),
      { status: 503, code: 'MODEL2_UNREACHABLE' }
    );
  }

  let data = null;
  const ct = String(res.headers.get('content-type') || '');
  if (ct.includes('application/json')) {
    data = await res.json().catch(() => null);
  } else {
    const text = await res.text().catch(() => '');
    data = text ? { detail: text } : null;
  }

  if (!res.ok) {
    let raw = data?.detail || data?.error || `Model 2 error (${res.status}).`;
    let msg = typeof raw === 'string' ? raw : 'Model 2 request failed.';
    if (/^\s*<!doctype|^\s*<html/i.test(msg)) {
      if (/1033|Cloudflare Tunnel error/i.test(msg)) {
        msg = 'Model 2 tunnel is offline (Cloudflare 1033). Make sure the Colab cell is running and update MODEL2_BASE_URL on Vercel.';
      } else {
        msg = `Model 2 returned an HTTP ${res.status} error page. Check that the service is running.`;
      }
    } else if (msg.length > 300) {
      msg = msg.slice(0, 300) + '…';
    }
    logger.warn('model2.error', { method, path, status: res.status, ms: Date.now() - started, detail: msg });
    throw Object.assign(new Error(msg), {
      status: res.status === 401 ? 502 : res.status,
      code: 'MODEL2_ERROR',
      detail: data
    });
  }
  return data;
}

async function health() {
  const cfg = getConfig();
  if (!cfg.configured) return { configured: false, reachable: false, llm: null, translator: null, h5: null };
  try {
    const data = await request('GET', '/health', { timeoutMs: 15000 });
    return { configured: true, reachable: !!data?.ok, llm: data?.llm || null, translator: data?.translator || null, h5: data?.h5 || null };
  } catch (e) {
    return { configured: true, reachable: false, llm: null, translator: null, h5: null, error: e.message };
  }
}

async function uploadBookChaptersFirst({ buffer, filename, ocrLang = 'auto' }) {
  const fd = new FormData();
  const blob = new Blob([buffer], { type: 'application/pdf' });
  fd.append('file', blob, filename || 'book.pdf');
  fd.append('ocr_lang', ocrLang || 'auto');
  fd.append('chapters_first', 'true');
  return request('POST', '/books', { body: fd, timeoutMs: 120000 });
}

const getBook = (bookId, { includeText = true } = {}) =>
  request('GET', `/books/${encodeURIComponent(bookId)}?include_text=${includeText ? 'true' : 'false'}`, { timeoutMs: 30000 });

const prepareChapter = (bookId, number, { firstPage, lastPage } = {}) => {
  const q = new URLSearchParams();
  if (firstPage && lastPage) {
    q.set('first_page', String(firstPage));
    q.set('last_page', String(lastPage));
  }
  const suffix = q.toString() ? '?' + q.toString() : '';
  return request('POST', `/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(number)}/prepare${suffix}`, {
    timeoutMs: Math.max(getConfig().timeoutMs, 300000)
  });
};

const patchTitles = (bookId, titles) =>
  request('PATCH', `/books/${encodeURIComponent(bookId)}/titles`, { body: { titles }, timeoutMs: 30000 });

const putSectionText = (bookId, sectionId, text) =>
  request('PUT', `/books/${encodeURIComponent(bookId)}/sections/${encodeURIComponent(sectionId)}/text`, {
    body: { text },
    timeoutMs: 60000
  });

const translateTexts = ({ texts, sourceLang = 'ory_Orya', targetLang = 'sat_Olck', bookId, sectionIds = [] }) =>
  request('POST', '/translate', {
    body: {
      texts,
      source_lang: sourceLang,
      target_lang: targetLang,
      book_id: bookId || undefined,
      section_ids: sectionIds
    },
    timeoutMs: Math.max(getConfig().timeoutMs, 180000)
  });

const getH5Info = (bookId) => request('GET', `/books/${encodeURIComponent(bookId)}/h5`, { timeoutMs: 30000 });

async function exportH5(bookId) {
  const cfg = getConfig();
  if (!cfg.configured) {
    throw Object.assign(
      new Error('Model 2 teaching engine is not configured. Set MODEL2_BASE_URL on the backend.'),
      { status: 503, code: 'MODEL2_NOT_CONFIGURED' }
    );
  }
  const res = await fetch(`${cfg.baseUrl}/books/${encodeURIComponent(bookId)}/export-h5`, {
    method: 'GET',
    headers: authHeaders(cfg.apiKey),
    signal: AbortSignal.timeout(60000)
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw Object.assign(new Error(data?.detail || data?.error || `Could not export .h5 (${res.status}).`), { status: res.status });
  }
  return Buffer.from(await res.arrayBuffer());
}

const startSession = ({ model2BookId, chapterIds = [], sectionIds = [], language, includeActivities = false }) =>
  request('POST', '/sessions', {
    body: {
      book_id: model2BookId,
      chapter_ids: chapterIds,
      section_ids: sectionIds,
      language: language || undefined,
      include_activities: !!includeActivities
    },
    timeoutMs: 120000
  });

const getSession = (sid) => request('GET', `/sessions/${encodeURIComponent(sid)}`, { timeoutMs: 30000 });
const nextStep = (sid) => request('POST', `/sessions/${encodeURIComponent(sid)}/next`, { timeoutMs: 60000 });
const submitAnswer = (sid, text) => request('POST', `/sessions/${encodeURIComponent(sid)}/answer`, { body: { text }, timeoutMs: 90000 });
const askDoubt = (sid, text) => request('POST', `/sessions/${encodeURIComponent(sid)}/doubt`, { body: { text }, timeoutMs: 90000 });
const getRecap = (sid) => request('POST', `/sessions/${encodeURIComponent(sid)}/recap`, { timeoutMs: 60000 });

module.exports = {
  getConfig,
  health,
  uploadBookChaptersFirst,
  getBook,
  prepareChapter,
  patchTitles,
  putSectionText,
  translateTexts,
  getH5Info,
  exportH5,
  startSession,
  getSession,
  nextStep,
  submitAnswer,
  askDoubt,
  getRecap
};
