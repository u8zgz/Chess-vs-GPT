const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;

let stockfishFactory = null;
try {
  stockfishFactory = require('stockfish');
} catch (_) {
  stockfishFactory = null;
}

const PIECE_VALUES = {
  p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000,
  P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000
};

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

function gridToBlackFen(grid) {
  const fenRows = [];
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    let rowStr = '';
    for (let c = 0; c < 8; c++) {
      const p = grid[r][c];
      if (!p) {
        empty++;
      } else {
        if (empty > 0) {
          rowStr += String(empty);
          empty = 0;
        }
        rowStr += p;
      }
    }
    if (empty > 0) rowStr += String(empty);
    fenRows.push(rowStr);
  }
  return `${fenRows.join('/')} b - - 0 1`;
}

function isWhitePiece(p) {
  return Boolean(p && p === p.toUpperCase());
}

function isBlackPiece(p) {
  return Boolean(p && p === p.toLowerCase());
}

function rcToCoord(r, c) {
  return 'abcdefgh'[c] + (8 - r);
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
  if (!p || (fr === tr && fc === tc)) return false;
  const dr = tr - fr;
  const dc = tc - fc;
  const absR = Math.abs(dr);
  const absC = Math.abs(dc);
  const lower = p.toLowerCase();

  if (lower === 'p') {
    const dir = isWhitePiece(p) ? -1 : 1;
    return dr === dir && absC === 1;
  }
  if (lower === 'n') return (absR === 2 && absC === 1) || (absR === 1 && absC === 2);
  if (lower === 'b') return absR === absC && pathClearGrid(grid, fr, fc, tr, tc);
  if (lower === 'r') return (dr === 0 || dc === 0) && pathClearGrid(grid, fr, fc, tr, tc);
  if (lower === 'q') return ((absR === absC) || dr === 0 || dc === 0) && pathClearGrid(grid, fr, fc, tr, tc);
  if (lower === 'k') return absR <= 1 && absC <= 1;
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

function pickFallbackBlackMove(grid) {
  const legalMoves = generateLegalBlackMoves(grid);
  if (legalMoves.length === 0) return null;
  legalMoves.sort((a, b) => (PIECE_VALUES[b.target] || 0) - (PIECE_VALUES[a.target] || 0));
  return { move: legalMoves[0].move, comment: 'Engine fallback move.' };
}

function searchWithStockfish(fen, depth = 14, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (!stockfishFactory) {
      resolve(null);
      return;
    }

    let settled = false;
    let engine = null;

    const finish = (move) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (engine && typeof engine.terminate === 'function') {
          engine.terminate();
        }
      } catch (_) {}
      resolve(move || null);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);

    try {
      engine = stockfishFactory('lite-single', (line) => {
        const text = typeof line === 'string' ? line : (line?.data || '');
        const match = text.match(/bestmove\s+([a-h][1-8][a-h][1-8][qrbnQRBN]?)/);
        if (match) {
          finish(match[1].toLowerCase().slice(0, 4));
        }
      });

      const send = (cmd) => {
        if (!engine) return;
        if (typeof engine.processCommand === 'function') engine.processCommand(cmd);
        else if (typeof engine.postMessage === 'function') engine.postMessage(cmd);
      };

      send('uci');
      send(`position fen ${fen}`);
      send(`go depth ${depth}`);
    } catch (_) {
      finish(null);
    }
  });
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
      let grid = Array(8).fill(null).map(() => Array(8).fill(''));
      try {
        const parsedBody = JSON.parse(body || '{}');
        grid = parseAsciiBoard(parsedBody.boardAscii || '');

        const legalMoves = generateLegalBlackMoves(grid);
        if (legalMoves.length === 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ move: '', comment: 'No legal moves for Black.', noLegalMoves: true }));
          return;
        }

        const fen = gridToBlackFen(grid);
        const engineMove = await searchWithStockfish(fen, 14, 4000);
        const matchedLegal = engineMove && legalMoves.find(m => m.move === engineMove);

        if (matchedLegal) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ move: matchedLegal.move, comment: 'Stockfish depth 14' }));
          return;
        }

        const fallback = pickFallbackBlackMove(grid);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(fallback || { move: legalMoves[0].move, comment: 'Legal move' }));
      } catch (_) {
        const fallback = pickFallbackBlackMove(grid);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(fallback || { move: '', comment: 'Fallback' }));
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
