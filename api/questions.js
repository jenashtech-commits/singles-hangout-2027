const crypto = require('crypto');
const { redis, QUESTIONS_KEY } = require('./_lib');
const QUESTION_INDEX = 'wr:question-index';
const RETENTION_SECONDS = 30 * 24 * 60 * 60;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  try {
    const body = req.body || {};
    // Quietly accept honeypot submissions without storing them.
    if (String(body.website || '').trim()) return res.status(200).json({ ok: true });
    const question = String(body.question || '').trim();
    if (question.length < 10 || question.length > 2000) {
      return res.status(400).json({ error: 'Please enter a question between 10 and 2,000 characters.' });
    }
    // Rate-limit without retaining the submitter's IP address in the question record.
    const forwarded = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
    const ipKey = crypto.createHash('sha256').update(forwarded).digest('hex').slice(0, 24);
    const rateKey = 'wr:question-rate:' + ipKey;
    const attempts = Number(await redis('INCR', rateKey));
    if (attempts === 1) await redis('EXPIRE', rateKey, 3600);
    if (attempts > 5) return res.status(429).json({ error: 'You have reached the question limit for now. Please try again later.' });

    const id = 'WQ-' + crypto.randomBytes(5).toString('hex').toUpperCase();
    const record = { id, question, t: Date.now() };
    const expiresAt = Math.floor(record.t / 1000) + RETENTION_SECONDS;
    await redis('SET', 'wr:question:' + id, JSON.stringify(record), 'EX', RETENTION_SECONDS);
    await redis('ZADD', QUESTION_INDEX, expiresAt, id);
    return res.status(201).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: 'We could not save your question. Please try again later.' });
  }
};
