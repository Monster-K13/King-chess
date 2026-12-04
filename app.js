// ==========================================
// 1. NAVIGATION LOGIC
// ==========================================
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', (e) => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    e.target.classList.add('active');
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(e.target.dataset.target).classList.add('active');
  });
});

// ==========================================
// 2. GAME RECAP / ANALYZER LOGIC
// ==========================================
const CFG = { quick: { depth: 8, ms: 150 }, standard: { depth: 10, ms: 300 } };
let state = { user: "", games: [], results: {}, done: 0, total: 0, running: false, sel: 0, cfg: CFG.standard };
const $ = (s) => document.querySelector(s);
const statusBar = $("#statusbar"), statusEl = $("#status"), progressEl = $("#progress");
const recapResults = $("#recap-results"), summaryEl = $("#summary");

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function parseGame(g, user) {
  const me = g.white.username.toLowerCase() === user ? "white" : "black";
  const opp = me === "white" ? "black" : "white";
  const chess = new Chess();
  if (!chess.load_pgn(g.pgn)) return null;
  const moves = chess.history({ verbose: true });
  if (!moves.length) return null;
  const replay = new Chess();
  const fens = [replay.fen()];
  for (const m of moves) { replay.move({ from: m.from, to: m.to, promotion: m.promotion }); fens.push(replay.fen()); }
  return { url: g.url, me, moves, fens, finalFen: fens[fens.length - 1], oppName: g[opp].username, oppRating: g[opp].rating, myRating: g[me].rating, result: g[me].result, mate: g[opp].result === "checkmated" && replay.in_checkmate(), myMoves: Math.ceil(moves.length / 2) };
}
const outcome = (g) => (g.result === "win" ? "win" : DRAWS.has(g.result) ? "draw" : "loss");
const DRAWS = new Set(["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"]);

$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = $("#user").value.trim().toLowerCase();
  if (!user) return;
  
  $("#recap-results").classList.add("hidden");
  statusBar.classList.remove("hidden");
  progressEl.removeAttribute("value");
  setStatus("Fetching your last 25 games from chess.com…");
  
  try {
    const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(user)}/games/archives`);
    if (res.status === 404) throw new Error(`Player "${user}" not found.`);
    const { archives } = await res.json();
    let raw = [];
    for (let i = archives.length - 1; i >= 0 && raw.length < 25; i--) {
      const r = await fetch(archives[i]);
      const { games } = await r.json();
      for (let k = games.length - 1; k >= 0 && raw.length < 25; k--) {
        if (games[k].rules === "chess" && games[k].pgn) raw.push(games[k]);
      }
    }
    
    state.games = raw.map((g) => parseGame(g, user)).filter(Boolean);
    state.total = state.games.length;
    state.done = 0;
    state.results = {};
    recapResults.classList.remove("hidden");
    $("#recap-results").scrollIntoView({ behavior: 'smooth' });
    renderRecap();
    
    setStatus("Starting Stockfish engine...");
    const { engine } = await createEngine();
    state.running = true;
    
    for (const g of state.games) {
      if (!state.running) break;
      setStatus(`Analyzing games: ${state.done} of ${state.total} done.`);
      progressEl.max = state.total; progressEl.value = state.done;
      try {
        const r = await analyzeGame(engine, g, state.cfg, () => state.running);
        state.results[g.url] = r;
      } catch (e) { state.results[g.url] = { failed: true, brilliants: [] }; }
      state.done++;
      renderRecap();
    }
    engine.terminate();
    setStatus("");
    statusBar.classList.add("hidden");
  } catch (err) {
    setStatus(err.message, true);
  }
});

function setStatus(text, isError) {
  statusEl.textContent = text || ""; statusEl.style.color = isError ? "#ff6b6b" : "var(--accent)";
}

function derive() {
  const wins = state.games.filter((g) => outcome(g) === "win");
  const bigWin = [...wins].sort((a, b) => b.oppRating - a.oppRating)[0] || null;
  const fastMate = wins.filter((g) => g.mate).sort((a, b) => a.myMoves - b.myMoves)[0] || null;
  let bestAcc = null;
  for (const g of state.games) {
    const r = state.results[g.url];
    if (r && r.accuracy && (!bestAcc || r.accuracy > bestAcc.acc)) bestAcc = { g, acc: r.accuracy };
  }
  return { bigWin, fastMate, bestAcc };
}

function renderRecap() {
  const d = derive();
  summaryEl.textContent = `@${$("#user").value}: ${state.games.length} games analyzed.`;

  if (d.bigWin) {
    $("#card-rating").innerHTML = `<h2>Highest Rated Win</h2>
      <p class="headline">Beat ${esc(d.bigWin.oppName)} (${d.bigWin.oppRating})</p>
      <p class="muted">You were rated ${d.bigWin.myRating}.</p>`;
  }

  if (d.bestAcc) {
    $("#card-accuracy").innerHTML = `<h2>Most Accurate Game</h2>
      <p class="headline">${d.bestAcc.acc.toFixed(1)}% Accuracy</p>
      <p class="muted">Against ${esc(d.bestAcc.g.oppName)}</p>`;
  }

  const brilliants = [];
  for (const g of state.games) {
    const r = state.results[g.url];
    if (r && r.brilliants) r.brilliants.forEach(b => brilliants.push({ g, b }));
  }
  if (brilliants.length > 0) {
    $("#card-brilliant").innerHTML = `<h2>Brilliant Moves</h2>
      <p class="headline">${brilliants.length} Brilliant Moves Found</p>
      <p class="muted">Like ${brilliants[0].b.moveNo}. ${brilliants[0].b.san} vs ${esc(brilliants[0].g.oppName)}</p>`;
  } else {
    $("#card-brilliant").innerHTML = `<h2>Brilliant Moves</h2><p class="muted">Analyzing...</p>`;
  }

  if (d.fastMate) {
    $("#card-mate").innerHTML = `<h2>Fastest Mate</h2>
      <p class="headline">${d.fastMate.myMoves} Moves</p>
      <p class="muted">Against ${esc(d.fastMate.oppName)}</p>`;
  }
}

// ==========================================
// 3. TRAINER LOGIC (Free Move & Reverse)
// ==========================================
let game = new Chess(), currentOpening = null, currentMoveIndex = 0, mode = 'view', selectedSquare = null;

function renderOpeningsList() {
  $("#openings-list").innerHTML = OPENINGS.map((op, i) => `
    <div class="open-item" onclick="loadOpening(${i})">
      <div><strong>${op.name}</strong><div class="muted">${op.side === 'w' ? 'White' : 'Black'} • ${op.style}</div></div>
      <div>⚪</div>
    </div>`).join('');
}
renderOpeningsList();

window.loadOpening = function(index) {
  currentOpening = OPENINGS[index];
  currentMoveIndex = 0; mode = 'view'; game.reset();
  $("#trainer-title").textContent = currentOpening.name;
  $("#trainer-controls").classList.remove("hidden");
  $("#action-buttons").classList.remove("hidden");
  $("#board-msg").textContent = currentOpening.idea;
  updateBoard(); updateMovesList();
  document.querySelector('.nav-btn[data-target="view-trainer"]').click();
}

function updateBoard() {
  const boardEl = $("#board");
  boardEl.innerHTML = '';
  game.board().forEach((row, r) => {
    row.forEach((piece, c) => {
      const sqName = String.fromCharCode(97 + c) + (8 - r);
      const div = document.createElement('div');
      div.className = `sq ${(r + c) % 2 === 0 ? 'l' : 'd'}`;
      div.dataset.sq = sqName;
      if (selectedSquare === sqName) div.classList.add('selected');
      
      if (piece) {
        const symbols = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
        const span = document.createElement('span');
        span.className = `pc-unicode ${piece.color}`;
        span.textContent = symbols[piece.type];
        div.appendChild(span);
      }
      boardEl.appendChild(div);
    });
  });
}

function updateMovesList() {
  const history = game.history();
  if (!history.length) return $("#moves-list").innerHTML = '<span class="muted">No moves yet</span>';
  let html = '';
  for (let i = 0; i < history.length; i += 2) {
    html += `<span>${Math.floor(i / 2) + 1}.</span> <strong>${history[i]}</strong> `;
    if (history[i + 1]) html += `<strong>${history[i + 1]}</strong> `;
  }
  $("#moves-list").innerHTML = html;
}

$("#trainer-controls").addEventListener('click', (e) => {
  const action = e.target.dataset.action;
  if (!action || !currentOpening) return;
  const moves = currentOpening.lines[0].split(' ');
  if (action === 'next' && currentMoveIndex < moves.length) { game.move(moves[currentMoveIndex]); currentMoveIndex++; }
  else if (action === 'prev' && currentMoveIndex > 0) { game.undo(); currentMoveIndex--; }
  updateBoard(); updateMovesList();
});

$("#action-buttons").addEventListener('click', (e) => {
  if (e.target.dataset.action === 'drill') {
    game.reset(); currentMoveIndex = 0; mode = 'drill'; updateBoard(); updateMovesList();
    $("#board-msg").textContent = "Free Move Mode: Make a move. If it's wrong, it will snap back.";
    if (currentOpening.side === 'b') setTimeout(playBookMove, 500);
  } else if (e.target.dataset.action === 'watch') {
    game.reset(); currentMoveIndex = 0; mode = 'watch'; updateBoard(); updateMovesList();
    const int = setInterval(() => {
      if (currentMoveIndex >= currentOpening.lines[0].split(' ').length) return clearInterval(int);
      playBookMove();
    }, 800);
  }
});

// FREE MOVE LOGIC
$("#board").addEventListener('click', (e) => {
  if (mode !== 'drill') return;
  const sq = e.target.closest('.sq'); if (!sq) return;
  const sqName = sq.dataset.sq, piece = game.get(sqName);
  
  if (!selectedSquare && piece && piece.color === game.turn()) {
    selectedSquare = sqName; updateBoard(); return;
  }
  
  if (selectedSquare) {
    const move = game.move({ from: selectedSquare, to: sqName, promotion: 'q' });
    selectedSquare = null;
    
    if (move) {
      updateBoard(); updateMovesList();
      const bookMoves = currentOpening.lines[0].split(' ');
      const expectedMove = bookMoves[currentMoveIndex];
      
      if (move.san === expectedMove) {
        // CORRECT MOVE
        currentMoveIndex++;
        $("#board-msg").textContent = "Correct!";
        if (currentMoveIndex >= bookMoves.length) {
          mode = 'view';
          $("#board-msg").textContent = "Line Mastered!";
        } else {
          setTimeout(playBookMove, 400);
        }
      } else {
        // WRONG MOVE - LET THEM SEE IT, THEN REVERSE
        $("#board-msg").textContent = "Incorrect move. Reversing...";
        $("#board-msg").style.borderLeftColor = "#ff6b6b";
        setTimeout(() => {
          game.undo();
          updateBoard(); updateMovesList();
          $("#board-msg").textContent = "Try again.";
          $("#board-msg").style.borderLeftColor = "var(--accent)";
        }, 600); // Wait 0.6 seconds before snapping back
      }
    } else {
      updateBoard(); // Invalid move mathematically, just deselect
    }
  }
});

function playBookMove() {
  const moves = currentOpening.lines[0].split(' ');
  if (currentMoveIndex >= moves.length) return;
  game.move(moves[currentMoveIndex]); currentMoveIndex++;
  updateBoard(); updateMovesList();
                                        }
