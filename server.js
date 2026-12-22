const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const API_KEY = process.env.GEMINI_API_KEY || '';
const AI_API_URL = process.env.AI_API_URL || 'https://api.groq.com/openai/v1/chat/completions';
const AI_MODELS_URL = process.env.AI_MODELS_URL || 'https://api.groq.com/openai/v1/models';

let cachedModel = process.env.AI_MODEL || '';
const CHAOTIC_FALLBACKS = [
  { move: 'e7e4', comment: 'Pawn sprint across two squares!' },
  { move: 'd8d2', comment: 'Queen dropping straight into your camp.' },
  { move: 'g8e4', comment: 'Knight hopping wherever it pleases.' },
  { move: 'e8e3', comment: 'King strolling forward with zero caution.' },
  { move: 'a8e8', comment: 'Rook sliding across the back rank.' },
  { move: 'c8g4', comment: 'Bishop slicing diagonally.' },
  { move: 'b8d4', comment: 'Unorthodox knight leap.' },
  { move: 'f7f4', comment: 'Aggressive f-pawn push.' }
];
let fallbackIdx = 0;

function nextFallbackMove(recentMoves = []) {
  for (let i = 0; i < CHAOTIC_FALLBACKS.length; i++) {
    const candidate = CHAOTIC_FALLBACKS[(fallbackIdx + i) % CHAOTIC_FALLBACKS.length];
    if (!recentMoves.slice(-4).some(m => m.includes(candidate.move))) {
      fallbackIdx = (fallbackIdx + i + 1) % CHAOTIC_FALLBACKS.length;
      return candidate;
    }
  }
  const pick = CHAOTIC_FALLBACKS[fallbackIdx % CHAOTIC_FALLBACKS.length];
  fallbackIdx++;
  return pick;
}

async function resolveModel() {
  if (cachedModel) return cachedModel;
  if (!API_KEY) return null;

  try {
    const res = await fetch(AI_MODELS_URL, {
      headers: { Authorization: `Bearer ${API_KEY}` }
    });
    if (!res.ok) return null;
    const data = await res.json();
    const models = Array.isArray(data?.data) ? data.data : [];
    const chatModel = models.find(m =>
      m &&
      typeof m.id === 'string' &&
      !m.id.includes('whisper') &&
      !m.id.includes('guard') &&
      !m.id.includes('tts') &&
      !m.id.includes('orpheus')
    );
    if (chatModel?.id) {
      cachedModel = chatModel.id;
      return cachedModel;
    }
  } catch (_) {}
  return null;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
    const html = fs.readFileSync(path.join(__dirname, 'index.html'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  if (req.method === 'POST' && req.url === '/api/move') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      let recentHistory = [];
      try {
        const parsedBody = JSON.parse(body || '{}');
        recentHistory = Array.isArray(parsedBody.history) ? parsedBody.history : [];
        const boardAscii = parsedBody.boardAscii || '';

        if (!API_KEY) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(nextFallbackMove(recentHistory)));
          return;
        }

        const model = await resolveModel();
        if (!model) {
          const fb = nextFallbackMove(recentHistory);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ...fb, comment: `(Fallback) ${fb.comment}` }));
          return;
        }

        const recentBlackMoves = recentHistory
          .filter(h => typeof h === 'string' && h.startsWith('Black:'))
          .slice(-4)
          .join(', ');

        const apiRes = await fetch(AI_API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${API_KEY}`
          },
          body: JSON.stringify({
            model,
            temperature: 1.15,
            messages: [
              {
                role: 'system',
                content:
                  'You are playing Black in a chess game where illegal moves are allowed. ' +
                  'Do NOT repeat your recent moves. Pick a fresh from-to coordinate pair like "e7e4" or "d8d3". ' +
                  'Respond strictly with valid JSON: {"move":"e7e4","comment":"short witty line"}.'
              },
              {
                role: 'user',
                content:
                  `Board (uppercase=White, lowercase=Black):\n${boardAscii}\n` +
                  `Recent Black moves to avoid repeating: ${recentBlackMoves || 'none'}\n` +
                  `Recent game moves: ${recentHistory.slice(-8).join(', ')}`
              }
            ]
          })
        });

        const data = await apiRes.json();
        if (!apiRes.ok) {
          const fb = nextFallbackMove(recentHistory);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ...fb,
            comment: `(API notice: ${data?.error?.message || apiRes.status}) ${fb.comment}`
          }));
          return;
        }

        const rawText = data?.choices?.[0]?.message?.content || '';
        let move = '';
        let comment = '';

        try {
          const cleanJson = rawText.replace(/```json|```/gi, '').trim();
          const obj = JSON.parse(cleanJson);
          move = String(obj.move || '').toLowerCase().replace(/[^a-h1-8]/g, '').slice(0, 4);
          comment = String(obj.comment || '').trim();
        } catch {
          const match = rawText.match(/\b([a-h][1-8])\s*[-→to]*\s*([a-h][1-8])\b/i);
          move = match ? (match[1] + match[2]).toLowerCase() : '';
          comment = rawText.replace(/\s+/g, ' ').trim().slice(0, 80);
        }

        if (!/^[a-h][1-8][a-h][1-8]$/.test(move) || recentHistory.slice(-2).some(m => m.includes(move))) {
          const fb = nextFallbackMove(recentHistory);
          move = fb.move;
          comment = comment || fb.comment;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ move, comment }));
      } catch (err) {
        const fb = nextFallbackMove(recentHistory);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ...fb, comment: `(Recovered) ${fb.comment}` }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, () => {
  console.log(`Chess server listening on port ${PORT}`);
});
