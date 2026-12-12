// The paper flags on the string. Each one swings and flips like a light thing hung by its
// top edge, and the string carries the bounce along to its neighbours.

const STEP = 1 / 120;
const HALF = 20; // half a flag's width and its length, in viewBox units
const DROP = 36;
const clamp = (v, max) => Math.max(-max, Math.min(max, v));

export function hangBunting(svg, surface) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const string = svg.querySelector('.string');
  const flags = [...svg.querySelectorAll('.flag')].map((path, i) => ({
    path,
    i,
    x: Number(path.dataset.x),
    y: Number(path.dataset.y), // where the string rests
    rgb: path.getAttribute('fill').match(/\w\w/g).map((h) => parseInt(h, 16)),
    dy: 0, dv: 0, // bounce of the string here
    swing: 0, swingV: 0, // side to side
    flip: 0, flipV: 0, // towards and away from the reader
    bend: 0, bendV: 0, // the paper trailing behind its own movement
    under: false, // the pointer is on it
  }));

  // screen pixels per viewBox unit; the drawing is stretched differently each way
  let sx = 1;
  let sy = 1;
  let time = 0;

  function step() {
    time += STEP;
    // pulls are worked out first, so that each flag sees its neighbours at the same moment
    const pulls = flags.map((f, i) => (flags[i - 1]?.dy ?? 0) + (flags[i + 1]?.dy ?? 0) - 2 * f.dy);
    flags.forEach((f, i) => {
      const lift = 260 * pulls[i] - 45 * f.dy - 2.6 * f.dv;
      f.dv += lift * STEP;
      f.dy += f.dv * STEP;

      // a light breeze that travels along the string
      const breeze = 0.07 * Math.sin(time * 1.4 - f.i * 0.55) + 0.035 * Math.sin(time * 3.1 + f.i * 1.9);
      f.swingV += (-70 * Math.sin(f.swing - breeze) - 1.5 * f.swingV) * STEP;
      f.swing = clamp(f.swing + f.swingV * STEP, 1.3);

      f.flipV += (-95 * Math.sin(f.flip - breeze * 1.5) - 1.9 * f.flipV - lift * 0.012) * STEP;
      f.flip = clamp(f.flip + f.flipV * STEP, 1.35);

      f.bendV += (-260 * (f.bend + f.swingV * 0.045) - 11 * f.bendV) * STEP;
      f.bend = clamp(f.bend + f.bendV * STEP, 0.45);
    });
  }

  function draw() {
    let line = 'M0 4';
    flags.forEach((f, i) => {
      const before = flags[i - 1] ?? { x: 0, y: 4, dy: 0 };
      const after = flags[i + 1] ?? { x: 1000, y: 4, dy: 0 };
      const y = f.y + f.dy;
      line += ` L${f.x} ${y.toFixed(2)}`;

      // the top edge stays on the string; the rest is worked out in screen pixels, so it turns without skewing
      const tilt = (after.y + after.dy - before.y - before.dy) / (after.x - before.x);
      const left = [f.x - HALF, y - 2 - tilt * HALF];
      const right = [f.x + HALF, y - 2 + tilt * HALF];
      const length = DROP * sy * Math.cos(f.flip);
      const tip = [f.x + (Math.sin(f.swing) * length) / sx, y - 2 + (Math.cos(f.swing) * length) / sy];
      // both long edges bow the same way
      const bow = f.bend * DROP * sy * 0.5;
      const bx = (Math.cos(f.swing) * bow) / sx;
      const by = (-Math.sin(f.swing) * bow) / sy;
      const mid = (a) => `${((a[0] + tip[0]) / 2 + bx).toFixed(2)} ${((a[1] + tip[1]) / 2 + by).toFixed(2)}`;
      const at = (p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
      f.path.setAttribute('d', `M${at(left)}L${at(right)}Q${mid(right)} ${at(tip)}Q${mid(left)} ${at(left)}Z`);

      // turned one way it catches the light, the other way it falls into shade
      const light = Math.sin(f.flip) * 0.32 + f.bend * 0.2;
      const shade = f.rgb.map((c) => Math.round(light > 0 ? c + (255 - c) * light : c * (1 + light)));
      f.path.setAttribute('fill', `rgb(${shade})`);
    });
    string.setAttribute('d', `${line} L1000 4`);
  }

  let then = performance.now();
  let owed = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const passed = Math.min((now - then) / 1000, 0.05);
    then = now;
    const width = svg.clientWidth;
    if (!width) return; // the shelf is not on screen
    sx = width / 1000;
    sy = svg.clientHeight / 80;
    for (owed += passed; owed >= STEP; owed -= STEP) step();
    draw();
  }
  requestAnimationFrame(frame);

  /* ---------- the hand ---------- */

  let last = null; // where the pointer was: { x, y, t }, in pixels within the drawing

  function touch(e) {
    const box = svg.getBoundingClientRect();
    const now = { x: e.clientX - box.left, y: e.clientY - box.top, t: e.timeStamp };
    const from = e.type === 'pointermove' && last ? last : now;
    last = now;
    const dx = now.x - from.x;
    const dy = now.y - from.y;
    const far = Math.hypot(dx, dy);
    // a quick swipe hits harder than a slow stroke
    const force = 0.6 + Math.min((far / Math.max(now.t - from.t, 8)) * 1.2, 2);
    // look all along the way travelled, so that a fast swipe misses no flag
    const samples = Math.max(1, Math.ceil(far / 6));
    for (const f of flags) {
      const x = f.x * sx;
      const top = (f.y + f.dy - 2) * sy;
      const half = Math.max(HALF * sx, 11);
      let inside = 0;
      for (let n = 1; n <= samples; n++) {
        const px = from.x + (dx * n) / samples;
        const py = from.y + (dy * n) / samples;
        if (Math.abs(px - x) < half && py > top - 6 && py < top + DROP * sy + 8) inside++;
      }
      if (!inside) {
        f.under = false;
        continue;
      }
      const share = inside / samples;
      f.swingV = clamp(f.swingV + ((dx * share) / (DROP * sy)) * 4 * force, 9);
      f.flipV = clamp(f.flipV - ((dy * share) / (DROP * sy)) * 4 * force, 10);
      f.dv = clamp(f.dv + (dy / sy) * share * 2.5, 160);
      // first contact always gives a visible flick, however gently it comes
      if (!f.under || e.type === 'pointerdown') {
        const side = now.x < x ? 1 : -1;
        f.swingV += side * 1.8;
        f.flipV += 4.5;
        f.dv += 45;
      }
      f.under = true;
    }
  }

  const leave = () => {
    last = null;
    for (const f of flags) f.under = false;
  };
  // the drawing itself takes no events, so it never gets in the way of anything under it
  surface.addEventListener('pointermove', touch);
  surface.addEventListener('pointerdown', touch);
  surface.addEventListener('pointerleave', leave);
  surface.addEventListener('pointercancel', leave);
}
