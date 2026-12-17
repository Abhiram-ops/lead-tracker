// Save many rows quickly: one request per chunk instead of one per row.
// A chunk is all-or-nothing in the database, so if one fails we retry that chunk row by row,
// which saves every good row and names exactly the ones that were refused. Pure: the two save
// functions are passed in, so this is tested without a database.

/**
 * items: [{ row, label, values }]  (as produced by planImport).
 * Returns { saved: [saved row objects], failed: [{ row, label, message }] }.
 */
export async function insertInChunks(items, { insertMany, insertOne, size = 200, onProgress = () => {} }) {
  const saved = [], failed = [];
  let done = 0;
  for (let i = 0; i < items.length; i += size) {
    const chunk = items.slice(i, i + size);
    try {
      saved.push(...await insertMany(chunk.map((c) => c.values)));
      done += chunk.length;
    } catch {
      for (const c of chunk) {
        try { saved.push(await insertOne(c.values)); }
        catch (err) { failed.push({ row: c.row, label: c.label, message: String(err?.message || err) }); }
        done++;
        onProgress(done);
      }
      continue;
    }
    onProgress(done);
  }
  return { saved, failed };
}
