/**
 * AI INTEGRATION POINT  (owner: AI teammate)
 * The rest of the app only ever calls these 5 functions. Replace the HTTP
 * endpoints below (or the stub) without touching routes or frontend.
 *
 * narrate({lesson, language, presenter})     -> { text, audioUrl|null, subtitles }
 * answer({question, lesson, language})       -> { text, audioUrl|null }
 * transcribe({audioBase64, language})        -> { text }        (speech-to-text)
 * translate({text, from, to})                -> { text }
 * evaluateAnswer({question, spoken, language}) -> { correct:boolean, recognized:string }
 * indexBook({bookId, fileUrl, classId, subjectId}) -> { queued:boolean }
 *
 * Expected HTTP contract when AI_PROVIDER=http: POST {AI_BASE_URL}/<fn>
 * with JSON body = the args above, JSON response = the return shape above.
 */
const stub = {
  async narrate({ lesson }) { return { text: lesson.content, audioUrl: null, subtitles: lesson.content }; },
  async answer({ question, lesson }) {
    return { text: `(AI not connected yet) You asked: "${question}". Current topic: ${lesson?.title || 'n/a'}.`, audioUrl: null };
  },
  async transcribe() { return { text: '' }; },
  async translate({ text }) { return { text }; },
  async evaluateAnswer({ question, spoken }) {
    return { recognized: spoken, correct: (question.answerText || '').toLowerCase() === (spoken || '').toLowerCase().trim() };
  },
  // Called after a book upload succeeds. Non-blocking; the upload must not wait on it.
  // Contract: { bookId, fileUrl, classId, subjectId } -> { queued:true }
  async indexBook({ bookId }) { return { queued: true, bookId }; }
};
const http = new Proxy({}, { get: (_, fn) => async (args) => {
  const r = await fetch(`${process.env.AI_BASE_URL}/${fn}`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.AI_API_KEY || ''}` },
    body: JSON.stringify(args), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`AI service ${fn} failed: ${r.status}`);
  return r.json();
}});
module.exports = (process.env.AI_PROVIDER === 'http') ? http : stub;
