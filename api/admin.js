const { redis, isAdmin } = require('./_lib');
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!isAdmin(req)) return res.status(401).json({ error: 'Wrong password' });
  const { action, id } = req.body || {};
  try {
    if (action === 'login') return res.status(200).json({ ok: true });
    if (action === 'feedbacks') {
      const indexKey = 'wr:feedback-index', now = Math.floor(Date.now() / 1000);
      const expired = (await redis('ZRANGEBYSCORE', indexKey, '-inf', now)) || [];
      for (const fid of expired) await redis('ZREM', indexKey, fid);
      const ids = (await redis('ZRANGEBYSCORE', indexKey, '(' + now, '+inf')) || [];
      const feedbacks = [];
      for (const fid of ids) {
        const value = await redis('GET', 'wr:feedback:' + fid);
        if (value) feedbacks.push(JSON.parse(value));
        else await redis('ZREM', indexKey, fid);
      }
      return res.status(200).json({ feedbacks: feedbacks.sort((a, b) => b.t - a.t) });
    }
    if (action === 'deleteFeedback') {
      await redis('DEL', 'wr:feedback:' + String(id));
      await redis('ZREM', 'wr:feedback-index', String(id));
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'Unknown action' });
  } catch (e) { return res.status(500).json({ error: 'Server error' }); }
};