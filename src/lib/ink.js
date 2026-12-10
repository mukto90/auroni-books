// Drawings on the pages. Each stroke is saved as a list of points, in page
// coordinates (0..1 across and up), and painted onto a see-through canvas that
// the book lays over the printed page.
import * as THREE from 'three';

const WIDTH = 900; // canvas pixels across one page
const KEEP = 8; // painted pages held in memory
const STEPS = 10000; // coordinates are stored as whole numbers 0..STEPS

export const TOOLS = {
  pencil: { scale: 0.6, alpha: 0.9, grain: 0.4 },
  pen: { scale: 1, alpha: 1 },
  crayon: { scale: 2.3, alpha: 1, grain: 0.3 },
  marker: { scale: 3.6, alpha: 0.45 },
  eraser: { scale: 4, alpha: 1, erase: true },
};

// line widths as a share of the page width
export const SIZES = [0.004, 0.007, 0.013, 0.024];

const grains = new Map();

/** A speckled fill that makes crayon and pencil look like they skip over paper. */
function grain(color, holes) {
  const key = `${color}/${holes}`;
  if (!grains.has(key)) {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d');
    g.fillStyle = color;
    g.fillRect(0, 0, 96, 96);
    g.globalCompositeOperation = 'destination-out';
    for (let y = 0; y < 96; y += 2) {
      for (let x = 0; x < 96; x += 2) {
        if (Math.random() < holes) {
          g.fillStyle = `rgba(0,0,0,${0.35 + Math.random() * 0.65})`;
          g.fillRect(x, y, 2, 2);
        }
      }
    }
    grains.set(key, c);
  }
  return grains.get(key);
}

function paintStroke(g, { t, c, s, p }) {
  const tool = TOOLS[t];
  if (!tool) return;
  const { width: w, height: h } = g.canvas;
  const x = (i) => (p[i] / STEPS) * w;
  const y = (i) => (1 - p[i + 1] / STEPS) * h;
  g.save();
  g.lineCap = g.lineJoin = 'round';
  g.lineWidth = s * tool.scale * w;
  g.globalAlpha = tool.alpha;
  if (tool.erase) g.globalCompositeOperation = 'destination-out';
  const paint = tool.erase ? '#000' : tool.grain ? g.createPattern(grain(c, tool.grain), 'repeat') : c;
  g.strokeStyle = g.fillStyle = paint;
  g.beginPath();
  if (p.length === 2) {
    g.arc(x(0), y(0), g.lineWidth / 2, 0, Math.PI * 2);
    g.fill();
  } else {
    g.moveTo(x(0), y(0));
    // curve through the midpoints so quick strokes do not look jagged
    for (let i = 2; i < p.length - 2; i += 2) {
      g.quadraticCurveTo(x(i), y(i), (x(i) + x(i + 2)) / 2, (y(i) + y(i + 2)) / 2);
    }
    g.lineTo(x(p.length - 2), y(p.length - 2));
    g.stroke();
  }
  g.restore();
}

function inkTexture(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.premultiplyAlpha = true;
  t.anisotropy = 8;
  return t;
}

export class Ink {
  constructor(bookId, aspect, onChange) {
    this.key = `auroni.drawings.${bookId}`;
    this.height = Math.round(WIDTH * aspect);
    this.onChange = onChange;
    this.layers = new Map(); // face -> { canvas, texture }
    this.history = []; // what can be undone
    this.live = null; // the stroke being drawn
    this.full = false;
    try {
      this.pages = JSON.parse(localStorage.getItem(this.key)) ?? {};
    } catch {
      this.pages = {};
    }
    const empty = document.createElement('canvas');
    empty.width = empty.height = 2;
    this.blank = inkTexture(empty);
  }

  /** Where in the history the newest change to any of these faces is, or -1. */
  lastChange(faces) {
    return this.history.findLastIndex((h) =>
      (h.wiped ? Object.keys(h.wiped).map(Number) : [h.face]).some((face) => faces.includes(face)),
    );
  }

  has(faces) {
    return faces.some((f) => this.pages[f]?.length);
  }

  texture(face) {
    if (!this.pages[face]?.length && this.live?.face !== face) return this.blank;
    return this.layer(face).texture;
  }

  layer(face) {
    let layer = this.layers.get(face);
    if (layer) {
      this.layers.delete(face);
      this.layers.set(face, layer);
      return layer;
    }
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = this.height;
    layer = { canvas, texture: inkTexture(canvas) };
    this.layers.set(face, layer);
    this.repaint(face);
    for (const [key, old] of this.layers) {
      if (this.layers.size <= KEEP) break;
      if (key === face || key === this.live?.face) continue;
      old.texture.dispose();
      this.layers.delete(key);
    }
    return layer;
  }

  repaint(face) {
    const layer = this.layers.get(face);
    if (!layer) return;
    const g = layer.canvas.getContext('2d');
    g.clearRect(0, 0, WIDTH, this.height);
    for (const stroke of this.pages[face] ?? []) paintStroke(g, stroke);
    layer.texture.needsUpdate = true;
  }

  begin(face, { tool, color, size }, u, v) {
    this.end();
    const { canvas } = this.layer(face);
    // a copy of the page as it was, so the live stroke can be repainted over it
    const before = document.createElement('canvas');
    before.width = canvas.width;
    before.height = canvas.height;
    before.getContext('2d').drawImage(canvas, 0, 0);
    this.live = {
      face,
      before,
      dirty: true,
      stroke: { t: tool, c: color, s: SIZES[size], p: [Math.round(u * STEPS), Math.round(v * STEPS)] },
    };
  }

  add(u, v) {
    if (!this.live) return;
    const { p } = this.live.stroke;
    const x = Math.round(u * STEPS);
    const y = Math.round(v * STEPS);
    if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) < 18) return;
    p.push(x, y);
    this.live.dirty = true;
  }

  /** True while the live stroke is still no more than a dab. */
  get dab() {
    const p = this.live?.stroke.p;
    if (!p) return false;
    for (let i = 2; i < p.length; i += 2) {
      if (Math.hypot(p[i] - p[0], p[i + 1] - p[1]) > STEPS * 0.025) return false;
    }
    return true;
  }

  /** Called once a frame, so many pointer events cost only one repaint. */
  update() {
    const live = this.live;
    if (!live?.dirty) return;
    live.dirty = false;
    const layer = this.layer(live.face);
    const g = layer.canvas.getContext('2d');
    g.clearRect(0, 0, WIDTH, this.height);
    g.drawImage(live.before, 0, 0);
    paintStroke(g, live.stroke);
    layer.texture.needsUpdate = true;
  }

  end() {
    const live = this.live;
    if (!live) return;
    live.dirty = true;
    this.update();
    this.live = null;
    (this.pages[live.face] ??= []).push(live.stroke);
    this.history.push({ face: live.face });
    this.save();
  }

  /** Throw away the live stroke, e.g. when it turns out to be the start of a pinch. */
  cancel() {
    const live = this.live;
    if (!live) return;
    this.live = null;
    this.repaint(live.face);
  }

  /** Wipe the drawings from these faces. Undo brings them back. */
  clear(faces) {
    this.end();
    const wiped = {};
    for (const face of faces) {
      if (!this.pages[face]?.length) continue;
      wiped[face] = this.pages[face];
      delete this.pages[face];
      this.repaint(face);
    }
    if (!Object.keys(wiped).length) return;
    this.history.push({ wiped });
    this.save();
  }

  /** Take back the newest change on these faces, never one on a page out of sight. */
  undo(faces) {
    this.end();
    const at = this.lastChange(faces);
    if (at < 0) return;
    const [last] = this.history.splice(at, 1);
    if (last.wiped) {
      for (const [face, strokes] of Object.entries(last.wiped)) {
        this.pages[face] = strokes;
        this.repaint(Number(face));
      }
    } else {
      this.pages[last.face]?.pop();
      if (!this.pages[last.face]?.length) delete this.pages[last.face];
      this.repaint(last.face);
    }
    this.save();
  }

  save() {
    try {
      localStorage.setItem(this.key, JSON.stringify(this.pages));
      this.full = false;
    } catch {
      this.full = true; // browser storage has no room left
    }
    this.onChange?.({ full: this.full });
  }

  dispose() {
    this.layers.forEach((l) => l.texture.dispose());
    this.layers.clear();
    this.blank.dispose();
  }
}
