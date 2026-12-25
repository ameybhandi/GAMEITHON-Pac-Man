/* =========================================================
   BOND PAC: Stamp Trail game logic
   Plain JavaScript. No libraries. Opens straight from index.html.

   HOW IT WORKS (short version):
   1. The maze is text: "#" is a wall, "." is a path.
   2. Bond and each coin are "movers". They step one square at a time.
   3. A loop runs about 60 times a second: move things, check
      collisions, spawn sparks, then draw everything.
   4. Round N places 5 x N coins. Collecting them all ends the round.
   5. Then: "click!" -> that round's stamp -> "Go to next round".
      After round 5 the full trail and the prize appear.
   ========================================================= */


// ---------- 1. SETTINGS (easy to change) ----------

const TILE = 40;                    // size of one maze square, in pixels
const TOTAL_ROUNDS = 5;
const BOND_START = { col: 8, row: 5 };
const BOND_STEP_MS = 120;           // Bond moves one square every 120 ms

// The maze. Every line must be the same length.
const MAZE = [
  "#################",
  "#.......#.......#",
  "#.###.#.#.#.###.#",
  "#.#...#.....#...#",
  "#.#.#####.#####.#",
  "#...............#",
  "###.#.#####.#.###",
  "#...#.......#...#",
  "#.###.#####.###.#",
  "#.......#.......#",
  "#.###.#.#.#.###.#",
  "#.....#.....#...#",
  "#################",
];
const ROWS = MAZE.length;
const COLS = MAZE[0].length;

// The four coin colours, handed out in order: red, blue, yellow, green, red...
const COIN_TYPES = [
  { fill: "#e53935", ink: "#ffffff", symbol: "♥" },
  { fill: "#1e88e5", ink: "#ffffff", symbol: "◆" },
  { fill: "#fdd835", ink: "#3a2e00", symbol: "★" },
  { fill: "#43a047", ink: "#ffffff", symbol: "♣" },
];

// One stamp colour per round
const STAMP_COLOURS = ["#ff5252", "#40c4ff", "#ffd740", "#69f0ae", "#f4efe1"];


// ---------- 2. PAGE ELEMENTS ----------

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

function el(id) {
  return document.getElementById(id);
}

const screens = {
  start: el("start-screen"),
  round: el("round-screen"),
  stamps: el("stamp-screen"),
  prize: el("prize-screen"),
};


// ---------- 3. GAME STATE ----------

const game = {
  mode: "start",        // "start", "playing", "round-done", "stamps" or "prize"
  round: 1,
  earned: [],           // rounds whose stamp has been collected
  bond: null,           // Bond (the player)
  coins: [],            // the tokens for this round
  trail: [],            // fading dots behind Bond
  lastTs: performance.now(),
};

let particles = [];     // sparks when a coin is collected
let shake = 0;          // screen shake strength
let flash = 0;          // white flash strength (0 to 1)
let audioCtx = null;


// ---------- 4. SMALL HELPERS ----------

// Round 1 = 5 tokens, round 2 = 10, ... round 5 = 25
function tokensFor(round) {
  return 5 * round;
}

// Milliseconds between coin moves. Smaller = faster.
// Round 1 = 700, round 2 = 610, round 3 = 520, round 4 = 430, round 5 = 340
function coinStepFor(round) {
  return 700 - (round - 1) * 90;
}

// Makes a moving object (Bond or a coin) standing on a square
function makeMover(col, row, stepMs) {
  return {
    col: col, row: row,             // square it is on now
    fromCol: col, fromRow: row,     // square it came from (for smooth drawing)
    dirX: 0, dirY: 0,               // current direction
    wantX: 0, wantY: 0,             // direction the player asked for (Bond only)
    timer: 0,                       // time since the last step
    stepMs: stepMs,
  };
}

// True if you can stand on this square
function isOpen(col, row) {
  if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return false;
  return MAZE[row][col] !== "#";
}

// Random shuffle (Fisher-Yates)
function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Pixel position for drawing. Blends from the old square to the new one.
function positionOf(mover) {
  const p = Math.min(1, mover.timer / mover.stepMs);
  const col = mover.fromCol + (mover.col - mover.fromCol) * p;
  const row = mover.fromRow + (mover.row - mover.fromRow) * p;
  return { x: col * TILE + TILE / 2, y: row * TILE + TILE / 2 };
}

// Short beep. Browsers allow sound after the Start click.
function beep(freq, seconds) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "square";
    osc.frequency.value = freq;
    gain.gain.value = 0.04;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + seconds);
  } catch (err) {
    // No sound support: the game still works without it.
  }
}

// Spawn a burst of sparks at (x, y)
function burst(x, y, colour) {
  for (let i = 0; i < 16; i++) {
    const angle = (Math.PI * 2 * i) / 16 + Math.random() * 0.3;
    const speed = 1.5 + Math.random() * 2.5;
    particles.push({
      x: x, y: y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 600, max: 600,
      colour: colour,
    });
  }
}

// Big "ROUND 2" flash over the board
function showBanner(html) {
  const b = el("banner");
  b.innerHTML = html;
  b.classList.remove("show");
  void b.offsetWidth;          // restart the CSS animation
  b.classList.add("show");
}

function showScreen(name) {
  // Show the screen with this name and hide the rest. null hides all.
  for (const key in screens) {
    screens[key].classList.toggle("hidden", key !== name);
  }
}

function updateHud() {
  el("round-num").textContent = game.round;
  el("tokens-left").textContent = game.coins.filter((c) => !c.collected).length;
  el("speed").textContent = "\u25AE".repeat(game.round);   // one bar per round
}


// ---------- 5. SETTING UP A ROUND ----------

function startRound() {
  const total = tokensFor(game.round);

  game.bond = makeMover(BOND_START.col, BOND_START.row, BOND_STEP_MS);
  game.trail = [];

  // Every open square at least 5 steps from Bond's start
  const spots = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const distance = Math.abs(c - BOND_START.col) + Math.abs(r - BOND_START.row);
      if (isOpen(c, r) && distance >= 5) spots.push([c, r]);
    }
  }
  shuffle(spots);

  // Put the coins on the first "total" random squares
  game.coins = [];
  for (let i = 0; i < total; i++) {
    const [col, row] = spots[i];
    const coin = makeMover(col, row, coinStepFor(game.round));
    coin.type = COIN_TYPES[i % COIN_TYPES.length];
    coin.collected = false;
    game.coins.push(coin);
  }

  game.mode = "playing";
  showScreen(null);
  showBanner("ROUND " + game.round + "<small>" + total + " tokens &middot; coins are faster</small>");
  updateHud();
}


// ---------- 6. MOVEMENT ----------

// Bond takes one step. He turns to the way you pressed if he can,
// otherwise he keeps going, and stops at walls.
function stepBond() {
  const b = game.bond;
  b.fromCol = b.col;
  b.fromRow = b.row;

  if (b.wantX !== 0 || b.wantY !== 0) {
    if (isOpen(b.col + b.wantX, b.row + b.wantY)) {
      b.dirX = b.wantX;
      b.dirY = b.wantY;
    }
  }

  if (isOpen(b.col + b.dirX, b.row + b.dirY)) {
    game.trail.push({ col: b.col, row: b.row, life: 1 });   // leave a fading dot behind
    if (game.trail.length > 8) game.trail.shift();
    b.col += b.dirX;
    b.row += b.dirY;
  } else {
    b.dirX = 0;
    b.dirY = 0;
  }
}

// A coin takes one step in a random direction.
// It avoids turning straight back when it can, so it runs along corridors.
function stepCoin(coin) {
  coin.fromCol = coin.col;
  coin.fromRow = coin.row;

  const options = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => isOpen(coin.col + dx, coin.row + dy));
  const forward = options.filter(([dx, dy]) => !(dx === -coin.dirX && dy === -coin.dirY));
  const choices = forward.length > 0 ? forward : options;
  if (choices.length === 0) return;

  const [dx, dy] = choices[Math.floor(Math.random() * choices.length)];
  coin.dirX = dx;
  coin.dirY = dy;
  coin.col += dx;
  coin.row += dy;
}


// ---------- 7. UPDATE (every frame while playing) ----------

function update(dt) {
  const b = game.bond;
  b.timer += dt;
  if (b.timer >= b.stepMs) {
    b.timer -= b.stepMs;
    stepBond();
  }

  // Each coin moves on its own timer
  for (const coin of game.coins) {
    if (coin.collected) continue;
    coin.timer += dt;
    if (coin.timer >= coin.stepMs) {
      coin.timer -= coin.stepMs;
      stepCoin(coin);
    }
  }

  checkCollisions();

  if (game.coins.every((c) => c.collected)) {
    roundComplete();
  }
}

// Bond collects a coin when they share a square, or when they swap squares.
function checkCollisions() {
  const b = game.bond;
  for (const coin of game.coins) {
    if (coin.collected) continue;

    const sameSquare = coin.col === b.col && coin.row === b.row;
    const swapped =
      coin.col === b.fromCol && coin.row === b.fromRow &&
      coin.fromCol === b.col && coin.fromRow === b.row;

    if (sameSquare || swapped) {
      coin.collected = true;
      burst(coin.col * TILE + TILE / 2, coin.row * TILE + TILE / 2, coin.type.fill);
      beep(660, 0.06);
    }
  }
  updateHud();
}

function roundComplete() {
  game.mode = "round-done";
  shake = 18;
  flash = 1;
  beep(990, 0.25);
  showBanner("ROUND " + game.round + "<small>CLEARED</small>");

  // Short pause so the flash and banner can play, then the blue button
  setTimeout(() => {
    if (game.mode === "round-done") {
      el("done-round").textContent = game.round;
      showScreen("round");
    }
  }, 900);
}

// Sparks, trail fade, shake and flash all fade out over time
function updateEffects(dt) {
  for (const p of particles) {
    p.x += p.vx * dt / 16;
    p.y += p.vy * dt / 16;
    p.vy += 0.05 * dt / 16;
    p.life -= dt;
  }
  particles = particles.filter((p) => p.life > 0);

  for (const t of game.trail) t.life -= dt / 300;
  game.trail = game.trail.filter((t) => t.life > 0);

  shake = Math.max(0, shake - dt * 0.05);
  flash = Math.max(0, flash - dt * 0.003);
}


// ---------- 8. DRAWING (every frame) ----------

function render() {
  ctx.save();
  if (shake > 0) {
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  }

  ctx.fillStyle = "#06060a";
  ctx.fillRect(-30, -30, canvas.width + 60, canvas.height + 60);

  drawMaze();
  drawTrail();
  drawCoins();
  if (game.bond) drawBond();
  drawParticles();

  ctx.restore();

  if (flash > 0) {
    ctx.fillStyle = "rgba(255, 247, 220, " + flash + ")";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
}

// Walls: gold-edged blocks whose glow pulses slowly
function drawMaze() {
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 500);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "hsl(222, 100%, " + (48 + pulse * 20) + "%)";
  ctx.fillStyle = "#0a0d2c";
  ctx.shadowColor = "#2f5bff";
  ctx.shadowBlur = 10;

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (MAZE[r][c] !== "#") continue;
      const x = c * TILE + 3;
      const y = r * TILE + 3;
      ctx.fillRect(x, y, TILE - 6, TILE - 6);
      ctx.strokeRect(x, y, TILE - 6, TILE - 6);
    }
  }
  ctx.shadowBlur = 0;
}

// Bond's fading gold trail
function drawTrail() {
  for (const t of game.trail) {
    ctx.globalAlpha = Math.max(0, t.life) * 0.5;
    ctx.fillStyle = "#d9b44a";
    ctx.beginPath();
    ctx.arc(t.col * TILE + TILE / 2, t.row * TILE + TILE / 2, 3 + 3 * t.life, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Coins: they spin (squash width over time), glow, and show a symbol
function drawCoins() {
  const spin = performance.now() / 260;

  game.coins.forEach((coin, index) => {
    if (coin.collected) return;

    const { x, y } = positionOf(coin);
    const type = coin.type;
    const squash = Math.max(0.18, Math.abs(Math.cos(spin + index)));

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(squash, 1);

    // Glowing coloured disc
    ctx.shadowColor = type.fill;
    ctx.shadowBlur = 14;
    ctx.fillStyle = type.fill;
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fill();

    // Gold rim
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2.5 / squash;
    ctx.strokeStyle = "#ffd76a";
    ctx.stroke();

    // Inner shine ring
    ctx.lineWidth = 1 / squash;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
    ctx.beginPath();
    ctx.arc(0, 0, 9, 0, Math.PI * 2);
    ctx.stroke();

    // Symbol in the middle
    ctx.fillStyle = type.ink;
    ctx.font = "bold 14px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Helvetica, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(type.symbol, 0, 1);

    ctx.restore();
  });
}

// Bond: a tuxedo, white shirt and red bow tie, with a shadow under him
function drawBond() {
  const b = game.bond;
  const { x, y } = positionOf(b);
  const bob = Math.sin(performance.now() / 110) * 1.5;
  const look = b.dirX * 1.5;               // eyes look the way he is going

  // Shadow on the floor
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  ctx.beginPath();
  ctx.ellipse(x, y + 17, 12, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(x, y + bob);

  // Tuxedo jacket
  ctx.fillStyle = "#15151f";
  ctx.beginPath();
  ctx.moveTo(-14, 17);
  ctx.lineTo(-7, 3);
  ctx.lineTo(7, 3);
  ctx.lineTo(14, 17);
  ctx.closePath();
  ctx.fill();

  // White shirt
  ctx.fillStyle = "#f5f5f5";
  ctx.beginPath();
  ctx.moveTo(-4, 3);
  ctx.lineTo(4, 3);
  ctx.lineTo(0, 11);
  ctx.closePath();
  ctx.fill();

  // Red bow tie
  ctx.fillStyle = "#e11d2e";
  ctx.beginPath();
  ctx.moveTo(0, 5);
  ctx.lineTo(-4, 3);
  ctx.lineTo(-4, 7);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, 5);
  ctx.lineTo(4, 3);
  ctx.lineTo(4, 7);
  ctx.closePath();
  ctx.fill();

  // Head
  ctx.fillStyle = "#f1c6a0";
  ctx.beginPath();
  ctx.arc(0, -6, 9, 0, Math.PI * 2);
  ctx.fill();

  // Slicked-back hair
  ctx.fillStyle = "#1d130a";
  ctx.beginPath();
  ctx.arc(0, -7, 9.5, Math.PI, 2 * Math.PI);
  ctx.fill();

  // Eyes
  ctx.fillStyle = "#111";
  ctx.fillRect(-4 + look, -7, 2, 3);
  ctx.fillRect(2 + look, -7, 2, 3);

  // Smile
  ctx.strokeStyle = "#7a3b2e";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, -3, 3, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  ctx.restore();
}

// Sparks from collected coins
function drawParticles() {
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.colour;
    ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
  }
  ctx.globalAlpha = 1;
}


// ---------- 9. STAMPS ----------

// A rubber-stamp SVG: double ring, text around the edge, big round number.
// "tag" keeps element ids unique when several stamps are on screen.
function stampSVG(n, colour, tag) {
  const ringId = "ring-" + tag + "-" + n;
  const label = "BOND PAC \u00B7 STAMP TRAIL \u00B7 LEVEL " + n + " \u00B7 ";
  return (
    '<svg class="stamp-svg" viewBox="0 0 200 200" filter="url(#ink)" aria-hidden="true">' +
      '<defs><path id="' + ringId + '" d="M100,100 m-70,0 a70,70 0 1,1 140,0 a70,70 0 1,1 -140,0"/></defs>' +
      '<circle cx="100" cy="100" r="97" fill="none" stroke="' + colour + '" stroke-width="5" stroke-dasharray="4 5"/>' +
      '<circle cx="100" cy="100" r="88" fill="none" stroke="' + colour + '" stroke-width="3"/>' +
      '<text font-family="-apple-system, BlinkMacSystemFont, Helvetica Neue, Helvetica, Arial, sans-serif" font-size="13" font-weight="bold" letter-spacing="2" fill="' + colour + '">' +
        '<textPath href="#' + ringId + '">' + label + '</textPath>' +
      '</text>' +
      '<circle cx="100" cy="100" r="56" fill="' + colour + '" fill-opacity="0.14"/>' +
      '<circle cx="100" cy="100" r="56" fill="none" stroke="' + colour + '" stroke-width="3"/>' +
      '<text x="100" y="88" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, Helvetica Neue, Helvetica, Arial, sans-serif" font-size="13" font-weight="bold" letter-spacing="3" fill="' + colour + '">ROUND</text>' +
      '<text x="100" y="136" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, Helvetica Neue, Helvetica, Arial, sans-serif" font-size="58" font-weight="bold" fill="' + colour + '">' + n + '</text>' +
    '</svg>'
  );
}

// The single stamp for the round just cleared, with its glow
function renderStampStage(n) {
  const colour = STAMP_COLOURS[n - 1];
  const stage = el("stamp-stage");
  stage.style.setProperty("--c", colour);
  stage.innerHTML =
    '<div class="rays"></div>' +
    '<div class="halo"></div>' +
    '<div class="stamp-wrap">' + stampSVG(n, colour, "stage") + '</div>' +
    '<div class="shock"></div>';

  el("stamp-title").textContent = "ROUND " + n + " STAMP";
  el("stamp-count").textContent = game.earned.length + " of " + TOTAL_ROUNDS + " stamps collected";
  el("stamp-next").textContent = n < TOTAL_ROUNDS
    ? "Next up: round " + (n + 1) + " with " + tokensFor(n + 1) + " tokens and faster coins."
    : "That was the last round. Claim your prize.";
}

// Full trail of five stamps for the prize screen, dropping in one by one
function renderPrize() {
  const trail = el("prize-trail");
  trail.innerHTML = "";
  for (let n = 1; n <= TOTAL_ROUNDS; n++) {
    const item = document.createElement("div");
    item.className = "trail-item";
    item.style.animationDelay = ((n - 1) * 0.3) + "s";
    item.innerHTML = stampSVG(n, STAMP_COLOURS[n - 1], "prize");
    trail.appendChild(item);
  }

  drawQr(el("qr"), PRIZE_WORDS);
  el("prize-words").textContent = PRIZE_WORDS;
  spawnConfetti(el("prize-screen"));
}

// Falling confetti behind the prize panel
function spawnConfetti(host) {
  host.querySelectorAll(".confetti").forEach((piece) => piece.remove());
  const colours = STAMP_COLOURS.concat(["#d9b44a"]);
  for (let i = 0; i < 34; i++) {
    const piece = document.createElement("span");
    piece.className = "confetti";
    piece.style.left = (Math.random() * 100) + "%";
    piece.style.background = colours[i % colours.length];
    piece.style.animationDelay = (Math.random() * 3) + "s";
    piece.style.animationDuration = (3 + Math.random() * 2.5) + "s";
    host.prepend(piece);
  }
}

// ---------- QR-START ----------
// QR CODE GENERATOR, written in plain JavaScript (no libraries, no links).
// It makes a real QR code (version 3, error level L, byte mode) for short text.
// The steps: 1) turn the text into bytes, 2) add Reed-Solomon error-correction
// codes, 3) draw the finder squares and timing lines, 4) place the bits in a
// zigzag, 5) apply mask 0 so the pattern scans reliably.

const PRIZE_WORDS = "You did it, Bond! Merry Christmas. Keep going!";
const QR_VERSION = 3;
const QR_SIZE = 17 + 4 * QR_VERSION;     // 29 modules across
const QR_DATA_CODEWORDS = 55;            // data bytes this version holds
const QR_EC_CODEWORDS = 15;              // error-correction bytes added

// Multiply two numbers in the QR "GF(256)" maths
function gfMul(x, y) {
  let result = 0;
  while (y > 0) {
    if (y & 1) result ^= x;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
    y >>= 1;
  }
  return result;
}

// The Reed-Solomon generator polynomial of the given degree
function rsGenerator(degree) {
  let poly = [1];
  let root = 1;
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
    root = gfMul(root, 2);
  }
  return poly;
}

// The error-correction bytes for a list of data bytes
function rsRemainder(data, degree) {
  const gen = rsGenerator(degree);
  const rem = new Array(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.shift();
    rem.push(0);
    for (let j = 0; j < degree; j++) rem[j] ^= gfMul(gen[j + 1], factor);
  }
  return rem;
}

// Text -> data bytes: mode (0100 = bytes), length, the text, terminator, padding
function qrDataCodewords(text) {
  const bytes = Array.from(new TextEncoder().encode(text));
  if (bytes.length > 53) throw new Error("QR text too long");

  const bits = [];
  const push = (value, count) => {
    for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);

  const capacity = QR_DATA_CODEWORDS * 8;
  push(0, Math.min(4, capacity - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let k = 0; k < 8; k++) value = value * 2 + bits[i + k];
    codewords.push(value);
  }
  for (let pad = 0xec; codewords.length < QR_DATA_CODEWORDS; pad ^= 0xec ^ 0x11) {
    codewords.push(pad);
  }
  return codewords;
}

// Full grid of true (black) and false (white) squares for the text
function makeQrMatrix(text) {
  const codewords = qrDataCodewords(text);
  const all = codewords.concat(rsRemainder(codewords, QR_EC_CODEWORDS));
  const size = QR_SIZE;

  const modules = [];
  const isFunction = [];
  for (let y = 0; y < size; y++) {
    modules.push(new Array(size).fill(false));
    isFunction.push(new Array(size).fill(false));
  }
  const set = (x, y, dark) => {
    modules[y][x] = dark;
    isFunction[y][x] = true;
  };

  // Three finder squares (the big corner markers)
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, dist !== 2 && dist !== 4);
      }
    }
  }

  // Timing lines (alternating dots between the finders)
  for (let i = 8; i < size - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }

  // One alignment square (version 3 has one in this spot)
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      set(22 + dx, 22 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }

  // Format bits: error level L and mask 0, protected with a BCH code
  const formatData = (0b01 << 3) | 0;
  let rem = formatData;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
  const formatBits = ((formatData << 10) | rem) ^ 0x5412;
  const fbit = (i) => ((formatBits >> i) & 1) !== 0;

  for (let i = 0; i <= 5; i++) set(8, i, fbit(i));
  set(8, 7, fbit(6));
  set(8, 8, fbit(7));
  set(7, 8, fbit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, fbit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, fbit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, fbit(i));
  set(8, size - 8, true);   // always-dark module

  // Place the data bits in a zigzag from the bottom-right corner
  let bitIndex = 0;
  const totalBits = all.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && bitIndex < totalBits) {
          modules[y][x] = ((all[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) !== 0;
          bitIndex++;
        }
      }
    }
  }

  // Mask 0: flip every data square where x + y is even
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!isFunction[y][x] && (x + y) % 2 === 0) modules[y][x] = !modules[y][x];
    }
  }
  return modules;
}

// Draw the QR code on a canvas with a white quiet zone around it
function drawQr(canvasEl, text) {
  const modules = makeQrMatrix(text);
  const quiet = 4;
  const count = modules.length + quiet * 2;
  const scale = Math.floor(canvasEl.width / count);
  const c = canvasEl.getContext("2d");

  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, canvasEl.width, canvasEl.height);
  c.fillStyle = "#000000";
  modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) c.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    });
  });
}
// ---------- QR-END ----------


// ---------- 10. BUTTONS AND KEYBOARD ----------

// Start
el("start-btn").addEventListener("click", () => {
  game.round = 1;
  game.earned = [];
  startRound();
});

// Blue "click!": earn this round's stamp
el("click-btn").addEventListener("click", () => {
  if (!game.earned.includes(game.round)) game.earned.push(game.round);
  game.mode = "stamps";
  renderStampStage(game.round);
  el("next-btn").textContent = game.round === TOTAL_ROUNDS ? "Claim your prize" : "Go to next round";
  showScreen("stamps");
});

// Red "Go to next round" (round 5 opens the prize instead)
el("next-btn").addEventListener("click", () => {
  if (game.round < TOTAL_ROUNDS) {
    game.round += 1;
    startRound();
  } else {
    game.mode = "prize";
    renderPrize();
    showScreen("prize");
  }
});

// Play again
el("again-btn").addEventListener("click", () => {
  game.round = 1;
  game.earned = [];
  game.coins = [];
  game.trail = [];
  game.bond = makeMover(BOND_START.col, BOND_START.row, BOND_STEP_MS);
  game.mode = "start";
  updateHud();
  showScreen("start");
});

// Keyboard: arrows or W A S D
const KEY_DIRECTIONS = {
  ArrowUp: [0, -1], w: [0, -1], W: [0, -1],
  ArrowDown: [0, 1], s: [0, 1], S: [0, 1],
  ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0],
  ArrowRight: [1, 0], d: [1, 0], D: [1, 0],
};

function setWant(x, y) {
  if (game.bond) {
    game.bond.wantX = x;
    game.bond.wantY = y;
  }
}

document.addEventListener("keydown", (event) => {
  const dir = KEY_DIRECTIONS[event.key];
  if (dir) {
    event.preventDefault();   // stop arrow keys scrolling the page
    setWant(dir[0], dir[1]);
  }
});

// On-screen arrows for phones
document.querySelectorAll(".dpad button").forEach((btn) => {
  btn.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    setWant(Number(btn.dataset.x), Number(btn.dataset.y));
  });
});


// ---------- 11. MAIN LOOP ----------

function loop(timestamp) {
  // Time since last frame, capped at 50 ms
  const dt = Math.max(0, Math.min(50, timestamp - game.lastTs));
  game.lastTs = timestamp;

  if (game.mode === "playing") update(dt);
  updateEffects(dt);
  render();

  requestAnimationFrame(loop);
}

// Start-up
game.bond = makeMover(BOND_START.col, BOND_START.row, BOND_STEP_MS);
showScreen("start");
updateHud();
requestAnimationFrame(loop);
