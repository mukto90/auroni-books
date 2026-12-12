import * as THREE from 'three';
import { studentName } from './student.js';

const ENDPAPER = {
  en: { belongs: 'This book belongs to', grade: 'Class One', end: 'The End', praise: (name) => `Well done, ${name}!` },
  bn: { belongs: 'এই বইটি যার', grade: 'প্রথম শ্রেণি', end: 'শেষ', praise: (name) => `সাবাশ, ${name}!` },
};

function canvas(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  return c;
}

// Page shaders write texel values straight to the screen, so no colour space conversion.
function canvasTexture(w, h, draw) {
  const t = new THREE.CanvasTexture(canvas(w, h, draw));
  t.anisotropy = 8;
  return t;
}

export function paperTexture() {
  return canvasTexture(8, 8, (g) => {
    g.fillStyle = '#fbf8f0';
    g.fillRect(0, 0, 8, 8);
  });
}

function star(g, x, y, r, color) {
  g.fillStyle = color;
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI * i) / 5 - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
  g.fill();
}

/** The inside of the front or back cover. */
export function endpaperTexture(which, { aspect, color, lang }) {
  const words = ENDPAPER[lang];
  const name = studentName(lang);
  const w = 900;
  const h = Math.round(w * aspect);
  const draw = (g) => {
    g.fillStyle = '#fdf3dc';
    g.fillRect(0, 0, w, h);
    const colors = ['#f4a7b9', '#9fd3e8', '#ffd166', '#a8d8a0', '#c9b1f0'];
    let n = 0;
    for (let y = 70; y < h; y += 130) {
      for (let x = 60 + ((y / 130) % 2) * 65; x < w; x += 130) {
        star(g, x, y, 13, colors[n++ % colors.length]);
      }
    }
    const bh = 460;
    const by = (h - bh) / 2;
    g.fillStyle = '#fffdf7';
    g.strokeStyle = color;
    g.lineWidth = 10;
    g.beginPath();
    g.roundRect(110, by, w - 220, bh, 36);
    g.fill();
    g.stroke();
    g.textAlign = 'center';
    g.fillStyle = '#5a4632';
    const font = (size, weight = 700) => `${weight} ${size}px "Baloo Da 2", cursive`;
    const room = w - 290; // width inside the name card
    /** Picks the largest size up to `size` at which a long name still fits. */
    const fit = (text, size, weight) => {
      g.font = font(size, weight);
      const wide = g.measureText(text).width;
      if (wide > room) g.font = font(Math.floor((size * room) / wide), weight);
    };
    if (which === 'front') {
      g.font = font(48, 500);
      g.fillText(words.belongs, w / 2, by + 110);
      fit(name, 150, 800);
      g.fillStyle = '#e0457b';
      g.fillText(name, w / 2, by + 275, room);
      g.font = font(44, 500);
      g.fillStyle = '#5a4632';
      g.fillText(words.grade, w / 2, by + 385);
    } else {
      g.font = font(80, 800);
      g.fillText(words.end, w / 2, by + 140);
      fit(words.praise(name), 60);
      g.fillStyle = '#e0457b';
      g.fillText(words.praise(name), w / 2, by + 270, room);
      [-130, 0, 130].forEach((dx) => star(g, w / 2 + dx, by + 370, 44, '#ffbe0b'));
    }
  };
  const texture = canvasTexture(w, h, draw);
  // redraw once the web font has arrived; the text tells it which alphabets are needed
  const text = Object.values(words).map((v) => (typeof v === 'function' ? v(name) : v)).join(' ') + name;
  Promise.all([500, 700, 800].map((weight) => document.fonts.load(`${weight} 48px "Baloo Da 2"`, text))).then(() => {
    draw(texture.image.getContext('2d'));
    texture.needsUpdate = true;
  });
  return texture;
}

/** The spine of a shut book, with its title running down it. */
export function spineTexture(book) {
  const draw = (g) => {
    const { width: w, height: h } = g.canvas;
    g.fillStyle = book.spine;
    g.fillRect(0, 0, w, h);
    const round = g.createLinearGradient(0, 0, w, 0);
    round.addColorStop(0, 'rgba(0,0,0,.3)');
    round.addColorStop(0.5, 'rgba(255,255,255,.18)');
    round.addColorStop(1, 'rgba(0,0,0,.3)');
    g.fillStyle = round;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,.75)';
    for (const y of [60, 84, h - 90, h - 66]) g.fillRect(0, y, w, 6);
    g.save();
    g.translate(w / 2, h / 2);
    g.rotate(Math.PI / 2);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '800 70px "Baloo Da 2", cursive';
    g.fillText(book.title, 0, 4, h - 240);
    g.restore();
  };
  const texture = canvasTexture(128, 1152, draw);
  document.fonts.load('800 70px "Baloo Da 2"', book.title).then(() => {
    draw(texture.image.getContext('2d'));
    texture.needsUpdate = true;
  });
  return texture;
}

/** Thin lines that make the side of a page stack look like many sheets. */
export function edgeTexture() {
  const t = canvasTexture(4, 128, (g) => {
    for (let y = 0; y < 128; y++) {
      const v = y % 4 === 0 ? 185 + Math.random() * 20 : 236 + Math.random() * 14;
      g.fillStyle = `rgb(${v},${v - 6},${v - 20})`;
      g.fillRect(0, y, 4, 1);
    }
  });
  return t;
}

export function woodTexture() {
  const t = canvasTexture(1024, 1024, (g, w, h) => {
    const plank = 256;
    for (let i = 0; i < h / plank; i++) {
      const light = 30 + Math.random() * 5;
      g.fillStyle = `hsl(25 45% ${light}%)`;
      g.fillRect(0, i * plank, w, plank);
      for (let n = 0; n < 90; n++) {
        const y = i * plank + Math.random() * plank;
        const phase = Math.random() * 6;
        const amp = Math.random() * 7;
        g.strokeStyle = `hsla(22, 50%, ${Math.random() > 0.5 ? 18 : 44}%, ${0.08 + Math.random() * 0.22})`;
        g.lineWidth = 0.5 + Math.random() * 2.5;
        g.beginPath();
        for (let x = 0; x <= w; x += 16) {
          // whole number of waves so the texture tiles sideways
          const yy = y + Math.sin((x / w) * Math.PI * 4 + phase) * amp;
          x ? g.lineTo(x, yy) : g.moveTo(x, yy);
        }
        g.stroke();
      }
      g.fillStyle = 'rgba(0,0,0,.4)';
      g.fillRect(0, i * plank, w, 3);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Soft blurred rectangle used as the shadow of the book on the table. */
export function shadowTexture() {
  return canvasTexture(256, 256, (g) => {
    g.shadowColor = 'rgba(0,0,0,.75)';
    g.shadowBlur = 34;
    g.shadowOffsetX = 1000;
    g.fillStyle = '#000';
    g.fillRect(-1000 + 40, 40, 176, 176);
  });
}

/** Loads page images on demand and drops the ones not used recently. */
export class PageCache {
  constructor(urlFor, limit = 14) {
    this.urlFor = urlFor;
    this.limit = limit;
    this.map = new Map();
    this.loader = new THREE.TextureLoader();
    this.blank = paperTexture();
  }

  /** Returns the texture if ready, else plain paper while it loads. */
  get(page) {
    let entry = this.map.get(page);
    if (entry) {
      this.map.delete(page);
      this.map.set(page, entry);
    } else {
      entry = { texture: null };
      this.map.set(page, entry);
      this.load(page, entry);
      this.trim();
    }
    return entry.texture ?? this.blank;
  }

  /** The texture only if it has already arrived; does not start loading it. */
  peek(page) {
    return this.map.get(page)?.texture ?? null;
  }

  load(page, entry) {
    this.loader
      .loadAsync(this.urlFor(page))
      .then((texture) => {
        if (this.map.get(page) !== entry) return texture.dispose();
        texture.anisotropy = 8;
        entry.texture = texture;
      })
      .catch(() => {
        // forget it so the next visit tries again
        if (this.map.get(page) === entry) setTimeout(() => this.map.delete(page), 2000);
      });
  }

  trim() {
    while (this.map.size > this.limit) {
      const [key, entry] = this.map.entries().next().value;
      this.map.delete(key);
      entry.texture?.dispose();
    }
  }

  dispose() {
    this.map.forEach((e) => e.texture?.dispose());
    this.map.clear();
    this.blank.dispose();
  }
}
