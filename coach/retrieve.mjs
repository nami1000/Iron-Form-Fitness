// Baseline retriever: BM25 keyword search over the knowledge-base chunks.
// Zero dependencies, runs offline. It is the yardstick that an embedding
// retriever has to beat on coach/evals before it replaces this.

const STOP = new Set('a an and are as at be but by can do does for from how i if in is it its me my of on or should so that the this to was what when which why will with you your'.split(' '));

export function tokenize(text) {
  return (text.toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter((t) => !STOP.has(t))
    .map((t) => (t.length > 4 && t.endsWith('ing') ? t.slice(0, -3) : t))
    .map((t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t));
}

export function buildIndex(chunks, { k1 = 1.2, b = 0.75 } = {}) {
  const docs = chunks.map((c) => {
    const toks = tokenize(`${c.title} ${c.title} ${c.text}`); // title counted twice
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
    return { chunk: c, tf, len: toks.length };
  });
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avg = docs.reduce((s, d) => s + d.len, 0) / docs.length;
  const N = docs.length;
  const idf = (t) => Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));

  return function search(query, k = 5) {
    const q = [...new Set(tokenize(query))];
    return docs
      .map((d) => {
        let score = 0;
        for (const t of q) {
          const f = d.tf.get(t);
          if (f) score += idf(t) * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / avg));
        }
        return { ...d.chunk, score };
      })
      .filter((r) => r.score > 0)
      .sort((x, y) => y.score - x.score)
      .slice(0, k);
  };
}
