const WIZ_KEY = 'tribal.wizard.v1';

export const freshWiz = () => ({
  classNo: null, classId: null, subject: null, chapterId: null,
  topicIds: [], language: null, presenter: null, scheduledFor: ''
});

export function loadWiz() {
  const w = freshWiz();
  try {
    const raw = sessionStorage.getItem(WIZ_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      Object.assign(w, p);
      w.classNo = w.classNo ? +w.classNo : null;
      w.chapterId = w.chapterId ? +w.chapterId : null;
      w.topicIds = Array.isArray(w.topicIds)
        ? w.topicIds.map(Number).filter(n => Number.isInteger(n) && n > 0) : [];
    }
  } catch { /* ignore corrupted state */ }
  return w;
}

export function saveWiz(w) {
  try { sessionStorage.setItem(WIZ_KEY, JSON.stringify(w)); } catch { /* ignore */ }
}

export function clearWiz() {
  try { sessionStorage.removeItem(WIZ_KEY); } catch { /* ignore */ }
}

export function firstMissingStep(w = loadWiz()) {
  if (!w.classNo) return 1;
  if (!w.subject) return 2;
  if (!w.chapterId) return 3;
  if (!w.topicIds.length) return 4;
  if (!w.language) return 5;
  if (!w.presenter) return 6;
  return 7;
}
