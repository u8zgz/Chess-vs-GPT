const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

const server = http.createServer(async (req, res) => {
  // Serve the main HTML page
  if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
    const html = fs.readFileSync(path.join(__dirname, 'index.html'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  // API endpoint for Gemini chess moves
  if (req.method === 'POST' && req.url === '/api/move') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      try {
        const { boardAscii, history } = JSON.parse(body);

        if (!GEMINI_API_KEY) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            move: 'e7e4',
            comment: 'No GEMINI_API_KEY set in Render yet — playing a simulated chaotic move!'
          }));
          return;
        }

        const prompt =
          'You are playing Black in a chaotic game of chess where illegal moves are allowed. ' +
          'Reply strictly with JSON like {"move":"e7e4","comment":"short witty comment"}. ' +
          'The "move" field must be two board squares like "a8e5".\n\n' +
          'Board (uppercase = White, lowercase = Black):\n' +
          boardAscii + '\n\nRecent moves: ' + (history || []).slice(-10).join(', ');

        const apiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 1.0,
                responseMimeType: 'application/json'
              }
            })
          }
        );

        const data = await apiRes.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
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
  console.log(`Chess.gemini running on port ${PORT}`);
});
