const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;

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

function gridToBlackFen(grid, historyLen = 0) {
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

  let castling = '';
  if (grid[7][4] === 'K' && grid[7][7] === 'R') castling += 'K';
  if (grid[7][4] === 'K' && grid[7][0] === 'R') castling += 'Q';
  if (grid[0][4] === 'k' && grid[0][7] === 'r') castling += 'k';
  if (grid[0][4] === 'k' && grid[0][0] === 'r') castling += 'q';
  if (!castling) castling = '-';

  const fullmove = Math.max(1, Math.floor(historyLen / 2) + 1);
  return `${fenRows.join('/')} b ${castling} - 0 ${fullmove}`;
}

async function askChessApi(fen) {
  const res = await fetch('https://chess-api.com/v1', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fen,
      depth: 18,          // Max depth (approx. 2750 Elo)
      maxThinkingTime: 100
    })
  });
  if (!res.ok) throw new Error(`chess-api HTTP ${res.status}`);
  const data = await res.json();
  const move = String(data?.move || '').toLowerCase().slice(0, 4);
  if (!/^[a-h][1-8][a-h][1-8]$/.test(move)) {
    throw new Error('Invalid move from chess-api');
  }
  return {
    move,
    comment: `Stockfish 19 (Depth ${data.depth || 18}, eval ${data.eval ?? 0})`
  };
}

async function askStockfishOnline(fen) {
  const url = `https://stockfish.online/api/s/v2.php?fen=${encodeURIComponent(fen)}&depth=15`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`stockfish.online HTTP ${res.status}`);
  const data = await res.json();
  // bestmove looks like "bestmove e7e5 ponder ..."
  const match = String(data?.bestmove || '').match(/bestmove\s+([a-h][1-8][a-h][1-8])/i);
  if (!match) throw new Error('Invalid move from stockfish.online');
  return {
    move: match[1].toLowerCase(),
    comment: `Stockfish Online (Depth 15, eval ${data.evaluation ?? 0})`
  };
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/index.html'))) {
    const html = fs.readFileSync(path.join(__dirname, 'index.html'));
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(html);
    return;
  }

  if (req.method === 'POST' && req.url === '/api/move') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      try {
        const parsedBody = JSON.parse(body || '{}');
        const history = Array.isArray(parsedBody.history) ? parsedBody.history : [];
        const grid = parseAsciiBoard(parsedBody.boardAscii || '');
        const fen = gridToBlackFen(grid, history.length);

        try {
          const result = await askChessApi(fen);
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(result));
          return;
        } catch (err) {
          console.error('chess-api failed, trying stockfish.online:', err.message);
        }

        const backupResult = await askStockfishOnline(fen);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(backupResult));
      } catch (err) {
        console.error('All Stockfish APIs failed:', err.message);
        res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ move: '', comment: 'Stockfish API error' }));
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
