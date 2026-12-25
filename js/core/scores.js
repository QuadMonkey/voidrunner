// Top 10, localStorage. Blocked storage keeps the table for this session; corrupt entries are dropped.
const KEY = 'voidrunner.scores.v1';
let memory = [];

const valid = (e) => e && Number.isFinite(e.score);

export function getScores() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null) {
      const list = JSON.parse(raw);
      memory = Array.isArray(list) ? list.filter(valid).sort((a, b) => b.score - a.score).slice(0, 10) : [];
    }
  } catch { /* blocked or corrupt: fall back to the session copy */ }
  return memory.map((e) => ({ ...e }));
}

/** @returns 1-based rank of the new entry, or 0 if it did not make the table. */
export function addScore({ score, embersSaved = 0, sector = 1, depth = 0, difficulty = 'runner', date = Date.now() }) {
  if (!Number.isFinite(score) || score <= 0) return 0;
  const entry = { score, embersSaved, sector, depth, difficulty, date };
  const list = getScores();
  let i = list.findIndex((e) => score > e.score);
  if (i < 0) i = list.length;
  if (i >= 10) return 0;
  list.splice(i, 0, entry);
  memory = list.slice(0, 10);
  try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* session only */ }
  return i + 1;
}
