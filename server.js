const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const API_KEY = process.env.GEMINI_API_KEY || '';
const AI_API_URL = process.env.AI_API_URL || 'https://api.groq.com/openai/v1/chat/completions';
const AI_MODELS_URL = process.env.AI_MODELS_URL || 'https://api.groq.com/openai/v1/models';

let cachedModel = process.env.AI_MODEL || '';

const STRONG_BLACK_CANDIDATES = [
  { move: 'e7e5', comment: 'Contesting the center right away.' },
  { move: 'c7c5', comment: 'Fighting for central control.' },
  { move: 'g8f6', comment: 'Developing the knight toward active squares.' },
  { move: 'd7d5', comment: 'Challenging White in the center.' },
  { move: 'b8c6', comment: 'Developing a piece and eyeing central squares.' },
  { move: 'e7e6', comment: 'Solid central structure.' },
  { move: 'f8c5', comment: 'Activating the bishop toward f2.' },
  { move: 'd8f6', comment: 'Centralizing pressure.' }
];

function parseAsciiBoard(boardAscii) {
  const rows = Array(8).fill(null).map(() => Array(8).fill(''));
  if (!boardAscii) return rows;
  const lines = String(boardAscii).split('\n');
  for (const line of lines) {
    const match = line.match(/^\s*([1-8])\s*\|\s*(.+)$/);
    if (!match) continue;
    const rank = parseInt(match[1], 10);
    const r = 8 - rank;
    const cells = match[2].trim().split(/\s+/);
    for (let c = 0; c < 8 && c < cells.length; c++) {
      const ch = cells[c];
      rows[r][c] = ch === '.' ? '' : ch;
    }
  }
  return rows;
}

const PIECE_VALUES = {
  p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000,
  P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000
};

function isWhitePiece(p) {
  return Boolean(p && p === p.toUpperCase());
}

function isBlackPiece(p) {
  return Boolean(p && p === p.toLowerCase());
}

function rcToCoord(r, c) {
  return 'abcdefgh'[c] + (8 - r);
}

function coordToRC(str) {
  if (!str || str.length < 2) return null;
  const c = 'abcdefgh'.indexOf(str[0].toLowerCase());
  const r = 8 - parseInt(str[1], 10);
  if (c < 0 || c > 7 || isNaN(r) || r < 0 || r > 7) return null;
  return { r, c };
}

function pathClearGrid(grid, fr, fc, tr, tc) {
  const dr = Math.sign(tr - fr);
  const dc = Math.sign(tc - fc);
  let r = fr + dr;
  let c = fc + dc;
  while (r !== tr || c !== tc) {
    if (grid[r][c] !== '') return false;
    r += dr;
    c += dc;
  }
  return true;
}

function canPieceAttackSquare(grid, fr, fc, tr, tc) {
  const p = grid[fr][fc];
  if (!p) return false;
  if (fr === tr && fc === tc) return false;
  const dr = tr - fr;
  const dc = tc - fc;
  const absR = Math.abs(dr);
  const absC = Math.abs(dc);
  const lower = p.toLowerCase();

  if (lower === 'p') {
    const dir = isWhitePiece(p) ? -1 : 1;
    return dr === dir && absC === 1;
  }
  if (lower === 'n') {
    return (absR === 2 && absC === 1) || (absR === 1 && absC === 2);
  }
  if (lower === 'b') {
    return absR === absC && pathClearGrid(grid, fr, fc, tr, tc);
  }
  if (lower === 'r') {
    return (dr === 0 || dc === 0) && pathClearGrid(grid, fr, fc, tr, tc);
  }
  if (lower === 'q') {
    return ((absR === absC) || dr === 0 || dc === 0) && pathClearGrid(grid, fr, fc, tr, tc);
  }
  if (lower === 'k') {
    return absR <= 1 && absC <= 1;
  }
  return false;
}

function isKingInCheckGrid(grid, whiteKing) {
  const kingChar = whiteKing ? 'K' : 'k';
  let kr = -1, kc = -1;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (grid[r][c] === kingChar) {
        kr = r;
        kc = c;
        break;
      }
    }
  }
  if (kr === -1) return false;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const attacker = grid[r][c];
      if (!attacker) continue;
      if (whiteKing && isBlackPiece(attacker) && canPieceAttackSquare(grid, r, c, kr, kc)) {
        return true;
      }
      if (!whiteKing && isWhitePiece(attacker) && canPieceAttackSquare(grid, r, c, kr, kc)) {
        return true;
      }
    }
  }
  return false;
}

function generateLegalBlackMoves(grid) {
  const moves = [];
  for (let fr = 0; fr < 8; fr++) {
    for (let fc = 0; fc < 8; fc++) {
      const p = grid[fr][fc];
      if (!isBlackPiece(p)) continue;

      for (let tr = 0; tr < 8; tr++) {
        for (let tc = 0; tc < 8; tc++) {
          if (fr === tr && fc === tc) continue;
          const target = grid[tr][tc];
          if (isBlackPiece(target)) continue;

          const dr = tr - fr;
          const dc = tc - fc;
          const absR = Math.abs(dr);
          const absC = Math.abs(dc);
          let validShape = false;

          if (p === 'p') {
            if (dc === 0 && dr === 1 && !target) validShape = true;
            else if (dc === 0 && fr === 1 && dr === 2 && !target && !grid[2][fc]) validShape = true;
            else if (absC === 1 && dr === 1 && target && isWhitePiece(target)) validShape = true;
          } else if (p === 'n') {
            validShape = (absR === 2 && absC === 1) || (absR === 1 && absC === 2);
          } else if (p === 'b') {
            validShape = absR === absC && pathClearGrid(grid, fr, fc, tr, tc);
          } else if (p === 'r') {
            validShape = (dr === 0 || dc === 0) && pathClearGrid(grid, fr, fc, tr, tc);
          } else if (p === 'q') {
            validShape = ((absR === absC) || dr === 0 || dc === 0) && pathClearGrid(grid, fr, fc, tr, tc);
          } else if (p === 'k') {
            validShape = absR <= 1 && absC <= 1;
          }

          if (!validShape) continue;

          const next = grid.map(row => [...row]);
          next[tr][tc] = p === 'p' && tr === 7 ? 'q' : p;
          next[fr][fc] = '';

          if (!isKingInCheckGrid(next, false)) {
            moves.push({ fr, fc, tr, tc, move: rcToCoord(fr, fc) + rcToCoord(tr, tc), next, target });
          }
        }
      }
    }
  }
  return moves;
}

function evaluateBoardForBlack(grid) {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = grid[r][c];
      if (!p) continue;
      const val = PIECE_VALUES[p] || 0;
      const centerBonus = (r >= 2 && r <= 5 && c >= 2 && c <= 5) ? 20 : 0;
      if (isBlackPiece(p)) {
        score += val + centerBonus;
      } else {
        score -= val + centerBonus;
      }
    }
  }
  if (isKingInCheckGrid(grid, true)) score += 45;
  return score;
}

function pickBestLocalBlackMove(grid, recentHistory = []) {
  const legalMoves = generateLegalBlackMoves(grid);
  if (legalMoves.length === 0) return null;

  let best = null;
  let bestScore = -Infinity;

  for (const m of legalMoves) {
    let s = evaluateBoardForBlack(m.next);
    if (m.target && isWhitePiece(m.target)) {
      s += (PIECE_VALUES[m.target] || 0) * 0.4;
    }
    if (recentHistory.slice(-3).some(h => h.includes(m.move))) {
      s -= 35;
    }
    if (s > bestScore) {
      bestScore = s;
      best = m;
    }
  }

  return best ? { move: best.move, comment: 'Playing the strongest available move.' } : null;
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
      let grid = Array(8).fill(null).map(() => Array(8).fill(''));
      try {
        const parsedBody = JSON.parse(body || '{}');
        recentHistory = Array.isArray(parsedBody.history) ? parsedBody.history : [];
        const boardAscii = parsedBody.boardAscii || '';
        grid = parseAsciiBoard(boardAscii);

        const legalMoves = generateLegalBlackMoves(grid);
        if (legalMoves.length === 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ move: '', comment: 'No legal moves for Black.', noLegalMoves: true }));
          return;
        }

        const localBest = pickBestLocalBlackMove(grid, recentHistory);

        if (!API_KEY) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(localBest || STRONG_BLACK_CANDIDATES[0]));
          return;
        }

        const model = await resolveModel();
        if (!model) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(localBest || STRONG_BLACK_CANDIDATES[0]));
          return;
        }

        const legalMoveList = legalMoves.slice(0, 35).map(m => m.move).join(', ');
        const apiRes = await fetch(AI_API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${API_KEY}`
          },
          body: JSON.stringify({
            model,
            temperature: 0.25,
            messages: [
              {
                role: 'system',
                content:
                  'You are playing Black in chess and must always choose the strongest, most accurate move. ' +
                  'Prefer capturing high-value pieces, controlling the center, defending attacked pieces, and delivering check or checkmate. ' +
                  'Do not repeat recent moves unless clearly best. ' +
                  'Reply strictly with JSON: {"move":"e7e5","comment":"short reason"}.'
              },
              {
                role: 'user',
                content:
                  `Board (uppercase=White, lowercase=Black):\n${boardAscii}\n` +
                  `Legal Black moves: ${legalMoveList}\n` +
                  `Recent moves: ${recentHistory.slice(-8).join(', ')}`
              }
            ]
          })
        });

        const data = await apiRes.json();
        if (!apiRes.ok) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(localBest || STRONG_BLACK_CANDIDATES[0]));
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

        const matchedLegal = legalMoves.find(m => m.move === move);
        if (!matchedLegal || (recentHistory.slice(-2).some(h => h.includes(move)) && legalMoves.length > 1)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(localBest || { move: legalMoves[0].move, comment: 'Strong continuation.' }));
          return;
        }

        const fromRC = coordToRC(move.slice(0, 2));
        const toRC = coordToRC(move.slice(2, 4));
        if (fromRC && toRC && grid[fromRC.r][fromRC.c] === '' && localBest) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(localBest));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ move, comment: comment || 'Strongest move selected.' }));
      } catch (err) {
        const fallback = pickBestLocalBlackMove(grid, recentHistory) || STRONG_BLACK_CANDIDATES[0];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(fallback));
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
