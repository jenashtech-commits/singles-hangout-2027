const crypto = require('crypto');
const { redis, all, clean, isAdmin, last9, normChurch, normAge, KEY, QUESTIONS_KEY } = require('./_lib');
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!isAdmin(req)) return res.status(401).json({ error: 'Wrong password' });
  const { action, id, fields, paid } = req.body || {};
  try {
    if (action === 'login') return res.status(200).json({ ok: true });
    if (action === 'list') return res.status(200).json({ regs: (await all()).sort((a, b) => b.t - a.t) });
    if (action === 'questions') {
      const indexKey = 'wr:question-index', now = Math.floor(Date.now() / 1000);
      const legacy = (await redis('HGETALL', QUESTIONS_KEY)) || [];
      for (let i = 0; i < legacy.length; i += 2) {
        const record = JSON.parse(legacy[i + 1]);
        const remaining = Math.floor((record.t + 30 * 24 * 60 * 60 * 1000 - Date.now()) / 1000);
        if (remaining > 0) {
          await redis('SET', 'wr:question:' + record.id, JSON.stringify(record), 'EX', remaining);
          await redis('ZADD', indexKey, Math.floor(record.t / 1000) + 30 * 24 * 60 * 60, record.id);
        }
        await redis('HDEL', QUESTIONS_KEY, legacy[i]);
      }
      const expired = (await redis('ZRANGEBYSCORE', indexKey, '-inf', now)) || [];
      for (const qid of expired) await redis('ZREM', indexKey, qid);
      const ids = (await redis('ZRANGEBYSCORE', indexKey, '(' + now, '+inf')) || [];
      const questions = [];
      for (const qid of ids) {
        const value = await redis('GET', 'wr:question:' + qid);
        if (value) questions.push(JSON.parse(value));
        else await redis('ZREM', indexKey, qid);
      }
      return res.status(200).json({ questions: questions.sort((a, b) => b.t - a.t) });
    }
    if (action === 'deleteQuestion') {
      await redis('DEL', 'wr:question:' + String(id));
      await redis('ZREM', 'wr:question-index', String(id));
      await redis('HDEL', QUESTIONS_KEY, String(id));
      return res.status(200).json({ ok: true });
    }
    if (action === 'delete') { await redis('HDEL', KEY, String(id)); return res.status(200).json({ ok: true }); }
    if (action === 'import') {
      const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 500) : [];
      const regs = await all(), now = Date.now(), args = [], skipped = [];
      const phones = new Set(regs.map(r => last9(r.phone)).filter(Boolean));
      const names = new Set(regs.map(r => r.name.toLowerCase() + '|' + r.church));
      rows.forEach((x, i) => {
        const c = clean({ ...x, church: normChurch(x.church), age: normAge(x.age) }, true);
        if (c.error) { skipped.push((x.name || '(blank)') + ': ' + c.error); return; }
        const p = last9(c.data.phone), nk = c.data.name.toLowerCase() + '|' + c.data.church;
        if ((p && phones.has(p)) || names.has(nk)) { skipped.push(c.data.name + ': already registered'); return; }
        if (p) phones.add(p); names.add(nk);
        const rid = 'WR-' + crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
        args.push(rid, JSON.stringify({ id: rid, ...c.data, paid: !!x.paid, t: now - i, imported: true }));
      });
      if (args.length) await redis('HSET', KEY, ...args);
      return res.status(200).json({ added: args.length / 2, skipped });
    }
    const raw = await redis('HGET', KEY, String(id));
    if (!raw) return res.status(404).json({ error: 'Not found' });
    const cur = JSON.parse(raw);
    if (action === 'paid') cur.paid = !!paid, cur.paidAt = paid ? Date.now() : null;
    else if (action === 'update') {
      const c = clean(fields || {}, true);
      if (c.error) return res.status(400).json({ error: c.error });
      Object.assign(cur, c.data);
    } else return res.status(400).json({ error: 'Unknown action' });
    await redis('HSET', KEY, cur.id, JSON.stringify(cur));
    res.status(200).json({ ok: true, reg: cur });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
};
