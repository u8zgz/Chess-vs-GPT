const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const API_KEY = process.env.GEMINI_API_KEY || '';
const AI_API_URL = process.env.AI_API_URL || 'https://api.groq.com/openai/v1/chat/completions';
const AI_MODELS_URL = process.env.AI_MODELS_URL || 'https://api.groq.com/openai/v1/models';
let cachedModel = process.env.AI_MODEL || '';

async function resolveModel() {
  if (cachedModel) return cachedModel;
  if (!API_KEY) return 'llama-3.3-70b-versatile';
  try {
    const res = await fetch(AI_MODELS_URL, {
      headers: { Authorization: `Bearer ${API_KEY}` }
    });
    const data = await res.json();
    const firstId = data?.data?.[0]?.id;
    if (firstId) {
      cachedModel = firstId;
      return cachedModel;
    }
  } catch (_) {}
  return 'llama-3.3-70b-versatile';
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
      try {
        const { boardAscii, history } = JSON.parse(body);

        if (!API_KEY) {
          const fallbackMoves = [
            { move: 'e7e4', comment: 'No API key in GEMINI_API_KEY yet — pawn sprint!' },
            { move: 'e8e2', comment: 'King stepping out early with zero fear.' },
            { move: 'd8d1', comment: 'Queen warping straight down the d-file.' }
          ];
          const pick = fallbackMoves[Math.floor(Math.random() * fallbackMoves.length)];
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(pick));
          return;
        }

        const model = await resolveModel();
        const apiRes = await fetch(AI_API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${API_KEY}`
          },
          body: JSON.stringify({
            model,
            temperature: 1.0,
            messages: [
              {
                role: 'system',
                content: 'You are playing Black in a chess game where illegal moves are allowed. Reply strictly with JSON: {"move":"e7e4","comment":"short witty comment"}. Use two square coordinates like "a8e5".'
              },
              {
                role: 'user',
                content: `Board (uppercase=White, lowercase=Black):\n${boardAscii}\nRecent moves: ${(history || []).slice(-10).join(', ')}`
              }
            ]
          })
        });

        const data = await apiRes.json();
        if (!apiRes.ok) {
          throw new Error(data?.error?.message || `HTTP ${apiRes.status}`);
        }

        const text = data?.choices?.[0]?.message?.content || '';
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch {
          const match = text.match(/([a-h][1-8])\s*[-→to]*\s*([a-h][1-8])/i);
          parsed = { move: match ? match[1] + match[2] : 'e7e5', comment: text.slice(0, 80) };
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(parsed));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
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
