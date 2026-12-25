// The two pictures: the price with every open position at the price where it ends, and the line above the
// slider.
const PICTURE_FONT = '"Avenir Next Condensed","Bahnschrift","Roboto Condensed","Arial Narrow",'
  + 'system-ui,sans-serif';
const FULL_CIRCLE = 2 * Math.PI;
const AXIS_WIDTH = 44;
const GRID_STEPS = [5_000, 10_000, 20_000, 50_000, 100_000, 200_000]; // cents
const LAST_MAKER = 6; // market makers hold positions too, but they are not customers

let colours = {};
function readColours() {
  const style = getComputedStyle(document.documentElement);
  const names = ['bg', 'ink', 'dim', 'rule', 'up', 'down', 'fund', 'win'];
  colours = Object.fromEntries(names.map((name) => [name, style.getPropertyValue('--' + name).trim()]));
}

// The canvas at the sharpness of the screen, empty. Returns the pen and the size in page pixels.
function cleared(canvas) {
  const sharpness = devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const realWidth = Math.round(width * sharpness);
  const realHeight = Math.round(height * sharpness);
  if (canvas.width !== realWidth || canvas.height !== realHeight) {
    canvas.width = realWidth;
    canvas.height = realHeight;
  }
  const pen = canvas.getContext('2d');
  pen.setTransform(sharpness, 0, 0, sharpness, 0, 0);
  pen.clearRect(0, 0, width, height);
  return { pen, width, height };
}

function strokeLine(pen, points) {
  pen.beginPath();
  points.forEach(([x, y], index) => (index ? pen.lineTo(x, y) : pen.moveTo(x, y)));
  pen.stroke();
}

function strokeCircle(pen, x, y, radius) {
  pen.beginPath();
  pen.arc(x, y, radius, 0, FULL_CIRCLE);
  pen.stroke();
}

// ---- the big picture ----
const chart = {
  low: 0,
  high: 0, // the price range in view; it follows softly
  lastSeq: -1,
  dots: [], // what the pointer can find: { x, y, radius, customer, limit }

  draw(frame, windowSize, isCalm) {
    const { pen, width, height } = cleared($('chart'));
    this.follow(frame, isCalm);
    // Left of here is the past, right of it stand the customers.
    const now = width - Math.max(150, width * 0.5);
    const yOf = (px) => height - (px - this.low) / (this.high - this.low) * height;
    const xOf = (seq) => AXIS_WIDTH + (seq - frame.seq + windowSize) / windowSize * (now - AXIS_WIDTH);
    const place = { pen, width, height, now, xOf, yOf };

    pen.font = `600 13px ${PICTURE_FONT}`;
    pen.textBaseline = 'middle';
    this.drawGrid(place);
    this.drawActs(place, frame, frame.seq - windowSize);
    this.drawPrice(place, frame);
    this.drawCustomers(place, frame, isCalm);
    this.drawTag(place, frame);
  },

  follow(frame, isCalm) {
    let lowest = frame.markPx;
    let highest = frame.markPx;
    for (const { px } of frame.chartLine) {
      lowest = Math.min(lowest, px);
      highest = Math.max(highest, px);
    }
    const low = Math.max(0, Math.min(lowest * 0.93, frame.markPx * 0.80));
    const high = Math.max(highest * 1.05, frame.markPx * 1.22);
    const isJump = !this.high || Math.abs(frame.seq - this.lastSeq) > 20_000;
    const pace = isCalm || isJump ? 1 : 0.09;
    this.low += (low - this.low) * pace;
    this.high += (high - this.high) * pace;
    this.lastSeq = frame.seq;
  },

  drawGrid({ pen, width, yOf }) {
    const range = this.high - this.low;
    const step = GRID_STEPS.find((size) => range / size < 9) ?? GRID_STEPS.at(-1);
    pen.lineWidth = 1;
    pen.strokeStyle = colours.rule;
    pen.fillStyle = colours.dim;
    for (let px = Math.ceil(this.low / step) * step; px < this.high; px += step) {
      const y = Math.round(yOf(px)) + 0.5;
      strokeLine(pen, [[AXIS_WIDTH, y], [width, y]]);
      pen.fillText(plain.count(px / 100), 0, yOf(px));
    }
  },

  drawActs({ pen, height, xOf }, frame, from) {
    pen.setLineDash([2, 3]);
    for (const { at, kind } of frame.acts) {
      if (at <= from || at >= frame.seq) continue;
      pen.strokeStyle = kind === 'bug' ? colours.down : colours.dim;
      strokeLine(pen, [[xOf(at), 0], [xOf(at), height]]);
    }
    pen.setLineDash([]);
  },

  drawPrice({ pen, width, now, xOf, yOf }, frame) {
    const past = frame.chartLine.map(({ seq, px }) => [xOf(seq), yOf(px)]);
    pen.strokeStyle = colours.ink;
    pen.lineWidth = 2;
    pen.lineJoin = 'round';
    strokeLine(pen, [...past, [now, yOf(frame.markPx)], [width, yOf(frame.markPx)]]);
  },

  drawCustomers(place, frame, isCalm) {
    this.dots = [];
    const isRushing = frame.direction !== 0 && frame.speed !== 'watch';
    // How many commands an event stays in the picture.
    const memory = Math.max(1600, isRushing ? frame.perSecond * 1.2 : 0);
    const room = place.width - place.now;
    for (let customer = 0; customer < CUSTOMERS; customer++) {
      const x = place.now + 16 + columnOf(customer) * (room - 34);
      if (frame.sizes[customer] !== 0) this.drawPosition(place, frame, customer, x, memory);
      const age = frame.seq - frame.closedAt[customer];
      const wasClosed = frame.closedAt[customer] > 0 && age >= 0 && age < memory;
      if (wasClosed) this.drawClosed(place, frame.closedPx[customer], x, age / memory, isCalm);
    }
  },

  // A dot at the price where the exchange will close this position. Larger margin, larger dot.
  drawPosition({ pen, height, yOf }, frame, customer, x, memory) {
    const limit = frame.limits[customer];
    const y = yOf(limit);
    const isVisitor = customer === 0;
    const isInView = customer > LAST_MAKER && y > -20 && y < height + 20;
    if (!isInView && !isVisitor) return;

    const radius = Math.max(2.2, Math.min(15, Math.sqrt(frame.margins[customer] / MONEY_UNITS) / 5.5));
    pen.globalAlpha = 0.72;
    pen.fillStyle = frame.sizes[customer] > 0 ? colours.up : colours.down;
    pen.beginPath();
    pen.arc(x, y, radius, 0, FULL_CIRCLE);
    pen.fill();
    pen.globalAlpha = 1;
    this.dots.push({ x, y, radius, customer, limit });

    if (isVisitor) {
      pen.strokeStyle = colours.ink;
      pen.lineWidth = 2;
      strokeCircle(pen, x, y, radius + 3);
      pen.fillStyle = colours.ink;
      pen.fillText(W.marks.you, x + radius + 7, y);
    }
    const cutAt = frame.cutAt[customer];
    if (cutAt > 0 && frame.seq - cutAt < memory) { // this winner had to give something up a moment ago
      pen.strokeStyle = colours.win;
      pen.lineWidth = 2.5;
      strokeCircle(pen, x, y, radius + 4);
    }
  },

  // Closed out a moment ago: a cross where the dot was, and a ring that fades.
  drawClosed({ pen, yOf }, closedPx, x, age, isCalm) {
    const y = yOf(closedPx);
    pen.globalAlpha = (1 - age) * 0.95;
    pen.strokeStyle = colours.down;
    pen.lineWidth = 2.5;
    strokeCircle(pen, x, y, 5 + (isCalm ? 6 : age * 26));
    for (const [right, down] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      strokeLine(pen, [[x + right * 1.4, y + down * 1.4], [x + right * 4.2, y + down * 4.2]]);
    }
    pen.globalAlpha = 1;
  },

  drawTag({ pen, now, yOf }, frame) {
    const label = plain.price(frame.markPx);
    const y = yOf(frame.markPx);
    pen.font = `600 17px ${PICTURE_FONT}`;
    const width = pen.measureText(label).width + 14;
    pen.fillStyle = colours.ink;
    pen.fillRect(now - width, y - 13, width, 26);
    pen.fillStyle = colours.bg;
    pen.fillText(label, now - width + 7, y + 1);
  },

  // The dot under the pointer or close to it.
  dotNear(x, y) {
    let nearest = null;
    let shortest = 22;
    for (const dot of this.dots) {
      const distance = Math.hypot(dot.x - x, dot.y - y) - dot.radius;
      if (distance >= shortest) continue;
      shortest = distance;
      nearest = dot;
    }
    return nearest;
  },
};

// Each customer always stands in the same column, spread out by a multiplication that mixes the bits.
const columnOf = (customer) => (((customer + 1) * 2654435761) >>> 0) / 2 ** 32;

// ---- the whole story above the slider: the price, and a bar wherever positions were closed ----
function drawLine(line, frame) {
  const { pen, width, height } = cleared($('line'));
  if (!line || line.length === 0) return;
  const xOf = (seq) => 7 + seq / Math.max(1, frame.head) * (width - 14);
  const lowest = Math.min(...line.map(({ px }) => px));
  const highest = Math.max(...line.map(({ px }) => px));
  const mostClosed = Math.max(1, ...line.map(({ closed }) => closed));
  const yOf = (px) => 5 + (1 - (px - lowest) / Math.max(1, highest - lowest)) * (height - 16);

  pen.fillStyle = colours.down;
  for (const { seq, closed } of line) {
    if (closed === 0) continue;
    const bar = 3 + closed / mostClosed * height * 0.6;
    pen.fillRect(xOf(seq) - 1, height - bar, 2, bar);
  }

  const points = line.map(({ seq, px }) => [xOf(seq), yOf(px)]);
  pen.lineWidth = 1.5;
  pen.strokeStyle = colours.rule;
  strokeLine(pen, points);
  pen.save();
  pen.beginPath();
  pen.rect(0, 0, xOf(frame.seq), height); // what lies behind the visitor is darker
  pen.clip();
  pen.strokeStyle = colours.ink;
  strokeLine(pen, points);
  pen.restore();

  pen.font = `600 12px ${PICTURE_FONT}`;
  pen.textBaseline = 'top';
  let taken = -99;
  for (const { at, kind } of frame.acts) {
    const x = xOf(at);
    const mark = W.marks[kind];
    const markWidth = pen.measureText(mark).width;
    pen.fillStyle = kind === 'bug' ? colours.down : colours.dim;
    pen.fillRect(x, 0, 1, height);
    if (x > taken + 4 && x + markWidth + 3 < width) {
      pen.fillText(mark, x + 3, 0);
      taken = x + markWidth;
    }
  }
}
