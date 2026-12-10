import * as THREE from 'three';
import { sound } from './sound.js';
import { PageCache, endpaperTexture, edgeTexture, woodTexture, shadowTexture } from './textures.js';
import { closedBook, bookLights } from './closedBook.js';
import { Ink } from './ink.js';

/*
 * A book lying on a table. The spine is the line x = 0, one page is 1 unit wide.
 *
 * Faces are every side of every sheet, in reading order:
 *   0 = front cover, 1 = inside front cover, 2.. = textbook pages,
 *   F-2 = inside back cover, F-1 = back cover.
 * Sheet ("leaf") i carries face 2i on its front and 2i+1 on its back.
 * `turned` is how many sheets are lying on the left.
 */

const W = 1;
const FOV = 28;
const STACK = 0.11; // thickness of all pages together
const SHUT = STACK + 0.033; // thickness of the closed book
const CURL = 0.12; // radius of the page curl
const MAX_ZOOM = 4;
const MARKS = 8; // most lines of text highlighted at once

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, k) => a + (b - a) * k;
const gutter = (x) => 1 - Math.exp(-Math.abs(x) * 22);

const vertexShader = /* glsl */ `
  #define HALF_TURN 3.14159265
  uniform int uKind; // 0 turning sheet, 1 left page, 2 right page
  uniform float uHard, uAngle, uFold, uR, uHL, uHR;
  uniform float uAir; // 1 while the sheet is held up, 0 once it has settled
  uniform vec2 uP, uN;
  varying vec2 vUv;
  varying vec2 vPos;
  varying vec3 vNormal3;
  varying float vD;
  varying float vLift; // 0 lying on the pile, 1 in the air

  void main() {
    vUv = uv;
    vec3 p = position;
    vec3 n = vec3(0.0, 0.0, 1.0);
    vD = -1.0;
    if (uKind == 0) {
      if (uHard > 0.5) {
        // a cover swings stiffly around the spine
        p = vec3(position.x * cos(uAngle), position.y, position.x * sin(uAngle));
        n = vec3(-sin(uAngle), 0.0, cos(uAngle));
      } else if (uFold > 0.5) {
        // paper past the fold line wraps around a cylinder and comes back over
        float d = dot(position.xy - uP, uN);
        vD = d;
        if (d > 0.0) {
          float r = max(uR, 0.0005);
          if (d < HALF_TURN * r) {
            float a = d / r;
            p.xy += uN * (r * sin(a) - d);
            p.z = r * (1.0 - cos(a));
            n = vec3(-uN * sin(a), cos(a));
          } else {
            p.xy -= uN * (2.0 * d - HALF_TURN * r);
            p.z = 2.0 * r;
            n = vec3(0.0, 0.0, -1.0);
          }
        }
      }
    }
    // Paper lying down dips into the gutter. A cover that is swinging, or the part
    // of a page that has been peeled back, passes straight over it.
    vLift = 0.0;
    if (uKind == 0) {
      if (uHard > 0.5) vLift = uAir;
      else if (vD > 0.0) vLift = uAir * smoothstep(0.0, HALF_TURN * max(uR, 0.0005), vD);
    }
    float lying = (p.x > 0.0 ? uHR : uHL) * (1.0 - exp(-abs(p.x) * 22.0));
    float flying = max(uHL, uHR);
    p.z += mix(lying, flying, vLift) + (uKind == 0 ? 0.004 : 0.002);
    vNormal3 = n;
    vPos = p.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  #define HALF_TURN 3.14159265
  uniform vec4 uMarks[${MARKS}]; // highlighted areas: left, bottom, width, height
  uniform int uKind;
  uniform sampler2D map, backMap, ink, backInk;
  uniform float uHard, uAngle, uFold, uR, uShade, uHalfH;
  uniform vec2 uP, uN;
  varying vec2 vUv;
  varying vec2 vPos;
  varying vec3 vNormal3;
  varying float vD;
  varying float vLift;

  void main() {
    bool front = gl_FrontFacing;
    vec3 front3 = texture2D(map, vUv).rgb;
    vec3 back3 = texture2D(backMap, vec2(1.0 - vUv.x, vUv.y)).rgb;
    vec3 col = front ? front3 : back3;
    vec4 mark = texture2D(ink, vUv);
    vec4 backMark = texture2D(backInk, vec2(1.0 - vUv.x, vUv.y));
    vec4 drawn = front ? mark : backMark; // premultiplied alpha
    col *= 1.0 - drawn.a + drawn.rgb;
    for (int i = 0; i < ${MARKS}; i++) {
      vec4 m = uMarks[i];
      vec2 q = vUv - m.xy;
      // a yellow highlighter: the paper turns yellow and the print stays dark
      if (m.z > 0.0 && q.x >= 0.0 && q.y >= 0.0 && q.x <= m.z && q.y <= m.w) col *= vec3(1.0, 0.88, 0.3);
    }

    vec3 n = normalize(front ? vNormal3 : -vNormal3);
    vec3 light = normalize(vec3(-0.35, 0.45, 0.82));
    float shade = clamp(0.5 + 0.5 * dot(n, light) / light.z, 0.55, 1.06);
    float g = abs(vPos.x);
    shade *= 1.0 - (1.0 - vLift) * (0.26 * exp(-g * 28.0) + 0.07 * exp(-g * 7.0));

    float shadow = 0.0;
    if (uHard < 0.5 && uFold > 0.5) {
      float d = dot(vPos - uP, uN);
      // under the curl, on the page being uncovered
      if (uKind == 2) shadow = 0.38 * smoothstep(-0.02, 0.02, d) * (1.0 - smoothstep(uR, uR + 0.2, d));
      // cast by the flap that is hanging over
      if ((uKind != 0 || vD <= 0.0) && d < uR) {
        vec2 q = vPos + uN * (HALF_TURN * uR - 2.0 * d);
        vec2 e = abs(q - vec2(0.5, 0.0)) - vec2(0.5, uHalfH);
        float sd = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0);
        shadow = max(shadow, 0.28 * (1.0 - smoothstep(-0.04, 0.09, sd)));
      }
    } else if (uHard > 0.5 && uKind != 0) {
      float c = cos(uAngle) * (uKind == 2 ? 1.0 : -1.0);
      if (c > 0.0) shadow = 0.4 * (1.0 - smoothstep(c, c + 0.3, g));
    }
    gl_FragColor = vec4(col * shade * (1.0 - shadow * uShade), 1.0);
  }
`;

/** A see-through sheet over a cover of the shut book that carries its drawings. */
function inkSheet(height, texture) {
  return new THREE.Mesh(
    new THREE.PlaneGeometry(W, height),
    new THREE.ShaderMaterial({
      uniforms: { map: { value: texture } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main() { gl_FragColor = texture2D(map, vUv); }',
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    }),
  );
}

export class Book3D {
  constructor(container, { book, pageUrl, startFace = 0, arrived = false, insets, onChange, onFinish, onInk }) {
    this.book = book;
    this.onChange = onChange;
    this.onFinish = onFinish;
    this.insets = insets ?? (() => ({ top: 0, bottom: 0 }));
    this.inset = { top: 0, bottom: 0 };
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // little movements the book makes by itself
    this.idle = 0;
    this.float = { yaw: 0, pitch: 0, z: 0 };
    this.hover = null; // page corner under the mouse
    this.peeked = null;
    this.lastInput = performance.now();
    this.teased = false;
    this.teaseUntil = 0;
    this.flurry = null; // pages still to riffle through
    this.standIn = null; // pictures shown on pages that fly past too fast to load
    this.H = W * book.aspect;
    this.faces = book.pages + 2;
    this.leaves = this.faces / 2;
    this.turned = 0;
    this.side = 'right';
    this.turn = null;
    this.zoom = 1;
    this.pan = new THREE.Vector2();
    // how the shut book is being held: angles away from lying flat, and spin speed
    this.pose = { yaw: 0, pitch: 0 };
    this.poseGoal = null;
    this.spin = { yaw: 0, pitch: 0 };
    this.opening = null;
    this.tiltMouse = new THREE.Vector2();
    this.pointers = new Map();
    this.portrait = false;
    this.abort = new AbortController();

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.canvas = this.renderer.domElement;
    container.appendChild(this.canvas);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
    this.cache = new PageCache(pageUrl);
    this.ink = new Ink(book.id, book.aspect, onInk);
    this.pen = null; // set while drawing: { tool, color, size }
    this.marked = null; // text being read aloud: { face, rects }
    this.endFront = endpaperTexture('front', book.aspect, book.color);
    this.endBack = endpaperTexture('back', book.aspect, book.color);

    this.buildTable();
    this.buildBook();
    this.model = closedBook({
      book,
      width: W,
      height: this.H,
      thickness: SHUT,
      frontUrl: pageUrl(1),
      backUrl: pageUrl(book.pages),
    });
    this.coverInk = [inkSheet(this.H, this.ink.blank), inkSheet(this.H, this.ink.blank)];
    this.coverInk[0].position.z = SHUT / 2 + 0.003;
    this.coverInk[1].position.z = -SHUT / 2 - 0.003;
    this.coverInk[1].rotation.y = Math.PI;
    this.model.add(...this.coverInk);
    this.scene.add(this.model, ...bookLights());
    this.listen();

    this.observer = new ResizeObserver(() => this.resize(container));
    this.observer.observe(container);
    this.container = container;
    this.resize(container);
    this.setFace(startFace);

    if (arrived && this.isShut) {
      // carry on from the flight off the shelf: start face-on, then tip over
      this.pose = { yaw: 0, pitch: 0 };
      this.poseGoal = this.restPose();
    }
    this.view = this.desiredView();
    this.view.dist *= arrived && this.isShut ? 0.94 : 1.7; // else the book swoops in
    this.last = performance.now();
    this.frame = this.frame.bind(this);
    this.raf = requestAnimationFrame(this.frame);
  }

  /* ---------- scene ---------- */

  buildTable() {
    const wood = woodTexture();
    wood.colorSpace = THREE.SRGBColorSpace;
    wood.repeat.set(5, 5);
    const table = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshBasicMaterial({ map: wood, depthWrite: false }));
    table.renderOrder = -2;
    table.position.z = -0.034;
    this.scene.add(table);

    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      // blended but drawn with the solid things, so it stays underneath the book
      new THREE.MeshBasicMaterial({ map: shadowTexture(), blending: THREE.CustomBlending, depthWrite: false }),
    );
    this.shadow.renderOrder = -1;
    this.shadow.position.z = -0.032;
    this.scene.add(this.shadow);
  }

  buildBook() {
    const H = this.H;
    this.shared = {
      uHard: { value: 0 },
      uAngle: { value: 0 },
      uFold: { value: 0 },
      uP: { value: new THREE.Vector2() },
      uN: { value: new THREE.Vector2(1, 0) },
      uR: { value: 0 },
      uHL: { value: 0 },
      uHR: { value: 0 },
      uShade: { value: 1 },
      uAir: { value: 0 },
      uHalfH: { value: H / 2 },
    };
    const page = (kind, offsetX, segX, segY) => {
      const material = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        side: THREE.DoubleSide,
        uniforms: {
          ...this.shared,
          uKind: { value: kind },
          map: { value: this.cache.blank },
          backMap: { value: this.cache.blank },
          ink: { value: this.ink.blank },
          backInk: { value: this.ink.blank },
          uMarks: { value: Array.from({ length: MARKS }, () => new THREE.Vector4()) },
        },
      });
      const geometry = new THREE.PlaneGeometry(W, H, segX, segY).translate(offsetX, 0, 0);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      return mesh;
    };
    this.leftPage = page(1, -W / 2, 60, 2);
    this.rightPage = page(2, W / 2, 60, 2);
    this.sheet = page(0, W / 2, 110, 140);

    const edges = edgeTexture();
    edges.colorSpace = THREE.SRGBColorSpace;
    const edgeMaterial = new THREE.MeshBasicMaterial({ map: edges, side: THREE.DoubleSide });
    const color = new THREE.Color(this.book.color);
    const shades = [0.7, 0.7, 0.8, 0.55, 1, 0.5].map(
      (k) => new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(k) }),
    );
    this.stacks = {};
    this.boards = {};
    for (const [name, s] of [['left', -1], ['right', 1]]) {
      this.stacks[name] = new THREE.Mesh(this.stackSides(s), edgeMaterial);
      const board = new THREE.Mesh(new THREE.BoxGeometry(W + 0.025, H + 0.05, 0.03), shades);
      board.position.set((s * (W + 0.025)) / 2, 0, -0.016);
      this.boards[name] = board;
      this.scene.add(this.stacks[name], board);
    }
  }

  /** The three visible edges of one pile of pages, 1 unit tall; scaled to size later. */
  stackSides(s) {
    const H = this.H;
    const pos = [];
    const uv = [];
    const index = [];
    const strip = (count, point) => {
      const base = pos.length / 3;
      for (let i = 0; i <= count; i++) {
        const [x, y, z] = point(i / count);
        pos.push(x, y, 0, x, y, z);
        uv.push(i / count, 0, i / count, z);
        if (i < count) {
          const a = base + i * 2;
          index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
    };
    for (const y of [-H / 2, H / 2]) strip(40, (k) => [s * k * W, y, gutter(k * W)]);
    strip(1, (k) => [s * W, -H / 2 + k * H, gutter(W)]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    return g;
  }

  faceTexture(face) {
    if (face < 0 || face >= this.faces) return this.cache.blank;
    if (face === 1) return this.endFront;
    if (face === this.faces - 2) return this.endBack;
    return this.cache.get(this.pdfPage(face));
  }

  pdfPage(face) {
    if (face === 0) return 1;
    if (face === this.faces - 1) return this.book.pages;
    return face;
  }

  /** Like faceTexture, but never leaves a blank page in the middle of a riffle. */
  shownTexture(face) {
    if (!this.standIn || face === 1 || face === this.faces - 2) return this.faceTexture(face);
    return this.cache.peek(this.pdfPage(face)) ?? this.standIn[Math.abs(face) % 2];
  }

  preload() {
    if (this.flurry) return; // pages in the middle of a riffle are not worth fetching
    for (let f = this.turned * 2 - 3; f <= this.turned * 2 + 4; f++) this.faceTexture(f);
  }

  /* ---------- navigation ---------- */

  get face() {
    const left = this.turned * 2 - 1;
    if (this.turned === 0) return 0;
    if (this.turned === this.leaves) return left;
    if (this.portrait) return this.side === 'left' ? left : left + 1;
    return left + 1;
  }

  setFace(face) {
    face = clamp(Math.round(face), 0, this.faces - 1);
    this.turned = Math.ceil(face / 2);
    this.side = face % 2 ? 'left' : 'right';
    this.pose = this.restPose();
    this.poseGoal = null;
    this.changed();
  }

  /* ---------- the shut book ---------- */

  get isShut() {
    return !this.turn && (this.turned === 0 || this.turned === this.leaves);
  }

  /** Shown tilted to the right so its thickness can be seen. */
  restPose() {
    return { yaw: -0.5, pitch: -0.12 };
  }

  /** Before opening, lay the book flat. Returns true if `then` has to wait for that. */
  flatten(then) {
    if (!this.isShut) return false;
    if (this.opening) {
      // already on its way: asking again must not start it over
      this.opening.then = then;
      return true;
    }
    this.stopFloating();
    const { yaw, pitch } = this.pose;
    const flat = Math.round(yaw / (2 * Math.PI)) * 2 * Math.PI;
    if (Math.abs(yaw - flat) < 0.01 && Math.abs(pitch) < 0.01) return false;
    this.opening = {
      from: { yaw, pitch },
      to: flat,
      start: performance.now(),
      duration: 220 + 240 * Math.min(1, Math.abs(yaw - flat) / Math.PI),
      then,
    };
    this.poseGoal = null;
    this.spin = { yaw: 0, pitch: 0 };
    return true;
  }

  stepPose(now, dt) {
    if (!this.isShut) {
      this.opening = null;
      return;
    }
    const o = this.opening;
    if (o) {
      const k = clamp((now - o.start) / o.duration, 0, 1);
      const e = k * k * (3 - 2 * k);
      this.pose = { yaw: lerp(o.from.yaw, o.to, e), pitch: lerp(o.from.pitch, 0, e) };
      if (k >= 1) {
        this.opening = null;
        this.pose = { yaw: 0, pitch: 0 };
        o.then();
      }
      return;
    }
    if (this.gesture?.mode === 'spin') return;
    // zooming in on a cover needs it flat; otherwise drift to wherever it is headed
    const flat = Math.round(this.pose.yaw / (2 * Math.PI)) * 2 * Math.PI;
    const goal = this.zoom > 1.05 || this.pen ? { yaw: flat, pitch: 0 } : this.poseGoal;
    if (goal) {
      const k = 1 - Math.exp(-dt * 6);
      this.pose.yaw = lerp(this.pose.yaw, goal.yaw, k);
      this.pose.pitch = lerp(this.pose.pitch, goal.pitch, k);
      if (goal === this.poseGoal && Math.abs(goal.yaw - this.pose.yaw) + Math.abs(goal.pitch - this.pose.pitch) < 0.005) {
        this.poseGoal = null;
      }
    } else {
      this.turnPose(this.spin.yaw * dt, this.spin.pitch * dt);
      const slow = Math.exp(-dt * 3);
      this.spin.yaw *= slow;
      this.spin.pitch *= slow;
    }
  }

  /** A shut book left alone drifts gently, as if held in the air. */
  stepFloat(now, dt) {
    const alone =
      this.isShut && !this.calm && !this.pen && !this.opening && !this.gesture && !this.poseGoal && this.zoom <= 1.05 &&
      Math.abs(this.spin.yaw) < 0.05 && now - this.lastInput > 900;
    this.idle = lerp(this.idle, alone ? 1 : 0, 1 - Math.exp(-dt * (alone ? 1.2 : 9)));
    this.float.yaw = Math.sin(now / 1150) * 0.09 * this.idle;
    this.float.pitch = Math.sin(now / 1700) * 0.04 * this.idle;
    this.float.z = (Math.sin(now / 750) * 0.014 + 0.02) * this.idle;
  }

  /** Keep the angle it has drifted to, so grabbing it does not make it jump. */
  stopFloating() {
    this.pose.yaw += this.float.yaw;
    this.pose.pitch += this.float.pitch;
    this.float = { yaw: 0, pitch: 0, z: 0 };
    this.idle = 0;
  }

  turnPose(yaw, pitch) {
    this.pose.yaw += yaw;
    this.pose.pitch = clamp(this.pose.pitch + pitch, -1.25, 1.25);
  }

  changed() {
    this.preload();
    this.onChange?.({ face: this.face, turned: this.turned, leaves: this.leaves, faces: this.faces, portrait: this.portrait });
  }

  next() {
    this.endStroke();
    this.lastInput = performance.now();
    this.finishTurn();
    this.resetZoom();
    if (this.turned < this.leaves && this.flatten(() => this.next())) return;
    if (this.portrait && this.side === 'left' && this.turned > 0 && this.turned < this.leaves) {
      this.side = 'right';
      sound.grab();
      this.changed();
    } else if (this.turned < this.leaves) {
      this.autoTurn(1);
    }
  }

  prev() {
    this.endStroke();
    this.lastInput = performance.now();
    this.finishTurn();
    this.resetZoom();
    if (this.turned > 0 && this.flatten(() => this.prev())) return;
    if (this.portrait && this.side === 'right' && this.turned > 0 && this.turned < this.leaves) {
      this.side = 'left';
      sound.grab();
      this.changed();
    } else if (this.turned > 0) {
      this.autoTurn(-1);
    }
  }

  goTo(face) {
    this.endStroke();
    this.lastInput = performance.now();
    this.finishTurn();
    this.resetZoom();
    face = clamp(Math.round(face), 0, this.faces - 1);
    const target = Math.ceil(face / 2);
    const side = face % 2 ? 'left' : 'right';
    if (target !== this.turned && this.flatten(() => this.goTo(face))) return;
    if (target === this.turned) {
      this.side = side;
      this.changed();
      return;
    }
    const dir = Math.sign(target - this.turned);
    const distance = Math.abs(target - this.turned);
    if (distance === 1) {
      this.autoTurn(dir);
      this.turn.landSide = side;
      return;
    }
    // far away: flick through a handful of pages on the way
    sound.riffle();
    const from = this.turned;
    // right-hand (even) and left-hand (odd) pages to borrow while flicking
    this.standIn = [this.faceTexture(Math.min(from * 2, this.faces - 1)), this.faceTexture(Math.max(from * 2 - 1, 1))];
    // fetch where we are heading before anything else
    for (let f = target * 2 - 2; f <= target * 2 + 1; f++) this.faceTexture(f);
    const count = this.calm ? 1 : Math.min(distance, 5);
    const stops = Array.from({ length: count }, (_, i) => from + dir * Math.round((distance * (i + 1)) / count));
    this.flurry = { stops, dir, side };
    this.riffleOn();
  }

  riffleOn() {
    const { stops, dir, side } = this.flurry;
    const stop = stops.shift();
    const last = stops.length === 0;
    this.turned = stop - dir;
    this.beginTurn(dir, -this.H / 2);
    this.release(true, 0.2, last ? { duration: 560 } : { duration: 150, quiet: true });
    if (last) {
      this.turn.landSide = side;
      this.flurry = null;
    }
  }

  /** Highlight areas of one page, as [left, top, width, height] shares of it. */
  highlight(face, rects) {
    this.marked = rects ? { face, rects } : null;
  }

  /* ---------- drawing ---------- */

  /** Pass a pen to start drawing, or null to go back to reading. */
  setPen(pen) {
    const was = this.pen;
    this.endStroke();
    this.pen = pen ? { ...pen } : null;
    this.canvas.classList.toggle('drawing', !!pen);
    this.canvas.classList.remove('corner');
    this.hover = null;
    if (pen && !was) {
      this.finishTurn();
      this.opening = null;
      this.stopFloating();
    } else if (!pen && was) {
      // zoomed in, a swipe only slides the view; zoom out so it turns pages again
      this.resetZoom();
      if (this.isShut) this.poseGoal = this.restPose();
    }
  }

  /** Both pages lying open, or the one cover showing. */
  spread() {
    if (this.turned === 0) return [0];
    if (this.turned === this.leaves) return [this.faces - 1];
    return [this.turned * 2 - 1, this.turned * 2];
  }

  /** The faces the reader can see right now: a narrow screen shows one page. */
  visibleFaces() {
    const open = this.turned > 0 && this.turned < this.leaves;
    return this.portrait && open ? [this.face] : this.spread();
  }

  get canUndo() {
    return this.ink.lastChange(this.spread()) >= 0;
  }

  clearDrawing() {
    this.finishTurn();
    this.ink.clear(this.visibleFaces());
  }

  undoDrawing() {
    this.ink.undo(this.spread());
  }

  /**
   * Which page is under the pointer, and where on it (u across, v up, 0..1).
   * With `lock`, only that face counts, and the point may run off its edge.
   */
  paperAt(e, lock) {
    if (this.isShut) {
      if (lock === undefined) {
        const hit = this.raycast(e).intersectObject(this.model, true)[0];
        const which = this.coverInk.indexOf(hit?.object);
        return which < 0 ? null : { face: which === 0 ? 0 : this.faces - 1, u: hit.uv.x, v: hit.uv.y };
      }
      const sheet = this.coverInk[lock === 0 ? 0 : 1];
      const ray = this.raycast(e).ray.applyMatrix4(sheet.matrixWorld.clone().invert());
      const p = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
      return p && { face: lock, u: p.x / W + 0.5, v: p.y / this.H + 0.5 };
    }
    if (this.turn) return null;
    const { ray } = this.raycast(e);
    const onPlane = (z) => ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), new THREE.Vector3());
    // even faces are on the right, odd ones on the left
    const right = lock === undefined ? onPlane(0).x > 0 : lock % 2 === 0;
    const pile = right ? this.leaves - this.turned : this.turned;
    const face = right ? this.turned * 2 : this.turned * 2 - 1;
    if (!pile || (lock !== undefined && lock !== face)) return null;
    const p = onPlane((STACK * pile) / this.leaves + 0.002);
    const u = right ? p.x / W : 1 + p.x / W;
    const v = p.y / this.H + 0.5;
    if (lock === undefined && (u < 0 || u > 1 || v < 0 || v > 1)) return null;
    return { face, u, v };
  }

  startStroke(e) {
    this.finishTurn();
    const hit = this.paperAt(e);
    if (!hit) return null;
    this.ink.begin(hit.face, this.pen, hit.u, hit.v);
    return { mode: 'draw', face: hit.face, time: e.timeStamp };
  }

  endStroke() {
    if (this.gesture?.mode !== 'draw') return;
    this.ink.end();
    this.gesture = null;
  }

  /* ---------- turning ---------- */

  beginTurn(dir, cornerY) {
    const leaf = dir > 0 ? this.turned : this.turned - 1;
    this.turn = {
      dir,
      leaf,
      cy: cornerY,
      hard: leaf === 0 || leaf === this.leaves - 1,
      x: dir * W, // where the grabbed corner is now
      y: cornerY,
      anim: null,
    };
    if (!this.flurry) {
      this.faceTexture(leaf * 2 - 1);
      this.faceTexture(leaf * 2 + 2);
    }
  }

  autoTurn(dir) {
    this.beginTurn(dir, -this.H / 2);
    this.pickUpPeek();
    // no two flips take quite the same path
    this.release(true, 0.17 + Math.random() * 0.15);
  }

  /** If the corner was already lifted, carry on from there. */
  pickUpPeek() {
    const p = this.peeked;
    const t = this.turn;
    this.peeked = null;
    if (p && p.dir === t.dir && p.leaf === t.leaf) Object.assign(t, { x: p.x, y: p.y, cy: p.cy });
  }

  /** Which corner should be lifting on its own right now, if any. */
  wantedPeek(now) {
    if (this.calm || this.pen || this.zoom > 1.05 || this.turned <= 0 || this.turned >= this.leaves) return null;
    let want = this.hover;
    if (!want) {
      // once per book, show that the corner can be pulled
      const visible = !this.portrait || this.side === 'right';
      if (!this.teased && !this.turn && visible && now - this.lastInput > 3000) {
        this.teased = true;
        this.teaseUntil = now + 1500;
      }
      if (now < this.teaseUntil && now - this.lastInput > 3000) want = { dir: 1, cy: -this.H / 2 };
    }
    if (!want) return null;
    const leaf = want.dir > 0 ? this.turned : this.turned - 1;
    return leaf > 0 && leaf < this.leaves - 1 ? want : null; // covers are stiff
  }

  stepPeek(now, dt) {
    if (this.pointers.size) return;
    const want = this.wantedPeek(now);
    if (!this.turn) {
      if (!want) return;
      this.beginTurn(want.dir, want.cy);
      this.turn.peek = 0;
    }
    const t = this.turn;
    if (t.peek === undefined || t.anim) return;
    const same = want && want.dir === t.dir && want.cy === t.cy;
    t.peek = lerp(t.peek, same ? 1 : 0, 1 - Math.exp(-dt * 8));
    if (!same && t.peek < 0.03) {
      this.turn = null;
      return;
    }
    const up = t.cy < 0 ? 1 : -1;
    [t.x, t.y] = this.constrain(t.dir * (W - 0.2 * t.peek), t.cy + up * 0.13 * t.peek, t.cy);
  }

  /** Let go of the page: it either finishes going over or falls back. */
  release(complete, lift = 0, { duration: forced, quiet = false } = {}) {
    const t = this.turn;
    if (!t) return;
    const toX = (complete ? -t.dir : t.dir) * W;
    const from = Math.acos(clamp(t.x / W, -1, 1));
    const to = Math.acos(clamp(toX / W, -1, 1));
    const share = Math.abs(to - from) / Math.PI;
    const duration = forced ?? 160 + share * (t.hard ? 700 : 750);
    t.anim = {
      from,
      to,
      fromY: t.y,
      lift: lift * (t.cy < 0 ? 1 : -1),
      start: performance.now(),
      duration,
      complete,
    };
    if (!complete || quiet) return;
    // leaf 0 closes the book going back, the last leaf closes it going forward
    if (t.hard) sound.cover(duration / 1000, (t.leaf === 0) === (t.dir < 0));
    else sound.flip(duration / 1000);
  }

  /** Bring any movement to its end right now, because something else was asked for. */
  finishTurn() {
    const flurry = this.flurry;
    this.flurry = null;
    this.completeTurn();
    if (flurry) {
      this.turned = flurry.stops.at(-1);
      this.side = flurry.side;
      this.settle();
    }
    this.standIn = null;
  }

  completeTurn() {
    const t = this.turn;
    if (!t) return;
    this.turn = null;
    if (t.peek !== undefined && !t.anim) this.peeked = t;
    if (!t.anim?.complete) return;
    this.turned = t.dir > 0 ? t.leaf + 1 : t.leaf;
    this.side = t.landSide ?? (t.dir > 0 ? 'left' : 'right');
    if (this.turned === 0) this.side = 'right';
    if (this.turned === this.leaves) {
      this.side = 'left';
      sound.cheer();
      this.onFinish?.();
    }
    this.settle();
  }

  settle() {
    if (this.isShut) {
      // just closed: it lies flat for a moment, then tips up to show its shape
      this.pose = { yaw: 0, pitch: 0 };
      this.poseGoal = this.restPose();
      this.spin = { yaw: 0, pitch: 0 };
    }
    this.changed();
  }

  stepTurn(now) {
    const t = this.turn;
    const a = t?.anim;
    if (!a) return;
    const k = clamp((now - a.start) / a.duration, 0, 1);
    const e = 0.5 - Math.cos(Math.PI * k) / 2;
    t.x = W * Math.cos(lerp(a.from, a.to, e));
    t.y = lerp(a.fromY, t.cy, e) + a.lift * Math.sin(Math.PI * e);
    if (k >= 1) {
      if (!a.complete && !t.hard) sound.land();
      this.completeTurn();
      if (this.flurry) this.riffleOn();
      else this.standIn = null;
    }
  }

  /** Paper cannot stretch: the corner stays within reach of both ends of the spine. */
  constrain(x, y, cy) {
    const reach = (sx, sy, max) => {
      const d = Math.hypot(x - sx, y - sy);
      if (d > max) {
        x = sx + ((x - sx) * max) / d;
        y = sy + ((y - sy) * max) / d;
      }
    };
    reach(0, -cy, Math.hypot(W, this.H));
    reach(0, cy, W);
    return [x, y];
  }

  /* ---------- rendering ---------- */

  updateBook() {
    const t = this.turn;
    const u = this.shared;
    const leftLeaves = t ? t.leaf : this.turned;
    const rightLeaves = t ? this.leaves - t.leaf - 1 : this.leaves - this.turned;
    const leftFace = leftLeaves * 2 - 1;
    const rightFace = t ? t.leaf * 2 + 2 : this.turned * 2;

    const set = (mesh, visible, front, back) => {
      mesh.visible = visible;
      if (!visible) return;
      mesh.material.uniforms.map.value = this.shownTexture(front);
      mesh.material.uniforms.backMap.value = this.shownTexture(back ?? front);
      mesh.material.uniforms.ink.value = this.ink.texture(front);
      mesh.material.uniforms.backInk.value = this.ink.texture(back ?? front);
    };
    for (const [mesh, face] of [[this.leftPage, leftFace], [this.rightPage, rightFace]]) {
      const rects = this.marked?.face === face ? this.marked.rects : [];
      mesh.material.uniforms.uMarks.value.forEach((mark, i) => {
        const [x, y, w, h] = rects[i] ?? [0, 0, 0, 0];
        mark.set(x, 1 - y - h, w, h); // rects are measured from the top of the page
      });
    }
    set(this.leftPage, leftLeaves > 0, leftFace);
    set(this.rightPage, rightLeaves > 0, rightFace);
    set(this.sheet, !!t, t && t.leaf * 2, t && t.leaf * 2 + 1);

    u.uHL.value = (STACK * leftLeaves) / this.leaves;
    u.uHR.value = (STACK * rightLeaves) / this.leaves;
    for (const [name, count, h] of [['left', leftLeaves, u.uHL.value], ['right', rightLeaves, u.uHR.value]]) {
      this.stacks[name].visible = count > 0;
      this.stacks[name].scale.z = Math.max(h, 0.001);
      this.boards[name].visible = count > 0;
    }

    u.uFold.value = 0;
    u.uHard.value = t?.hard ? 1 : 0;
    if (t) {
      const progress = clamp((W - t.x) / (2 * W), 0, 1);
      u.uShade.value = clamp(Math.sin(Math.PI * progress) * 2.5, 0, 1);
      if (t.hard) {
        u.uAngle.value = Math.acos(clamp(t.x / W, -1, 1));
        u.uAir.value = THREE.MathUtils.smoothstep(Math.sin(u.uAngle.value), 0, 0.3);
      } else {
        // how far the held corner is from lying flat on the other side
        u.uAir.value = THREE.MathUtils.smoothstep(Math.hypot(t.x + W, t.y - t.cy), 0.015, 0.14);
        const dx = W - t.x;
        const dy = t.cy - t.y;
        const len = Math.hypot(dx, dy);
        if (len > 0.002) {
          const nx = dx / len;
          const ny = dy / len;
          const r = Math.min(CURL * Math.sin(Math.PI * progress) + 0.004, len / Math.PI);
          const back = (len + Math.PI * r) / 2;
          let px = W - nx * back;
          let py = t.cy - ny * back;
          // never let the fold lift the paper off the spine
          const over = Math.max(0, ...[-this.H / 2, this.H / 2].map((sy) => -px * nx + (sy - py) * ny));
          px += nx * over;
          py += ny * over;
          u.uFold.value = 1;
          u.uP.value.set(px, py);
          u.uN.value.set(nx, ny);
          u.uR.value = r;
        }
      }
    }

    // a shut book is drawn as one solid object in place of the flat pages
    const shut = this.isShut;
    this.model.visible = shut;
    if (shut) {
      this.coverInk[0].material.uniforms.map.value = this.ink.texture(0);
      this.coverInk[1].material.uniforms.map.value = this.ink.texture(this.faces - 1);
      for (const mesh of [this.leftPage, this.rightPage, this.sheet, ...Object.values(this.stacks), ...Object.values(this.boards)]) {
        mesh.visible = false;
      }
      const front = this.turned === 0;
      const x = front ? W / 2 : -W / 2;
      const yaw = this.pose.yaw + this.float.yaw;
      const pitch = this.pose.pitch + this.float.pitch;
      const tipped = Math.min(1, Math.abs(Math.sin(yaw / 2)) * 3 + Math.abs(pitch) * 2);
      this.model.position.set(x, 0, (STACK - 0.031) / 2 + 0.07 * tipped + this.float.z);
      this.model.rotation.set(pitch, (front ? 0 : Math.PI) + yaw, 0);
      const wide = Math.abs(Math.cos(yaw)) * W + Math.abs(Math.sin(yaw)) * SHUT;
      const tall = Math.abs(Math.cos(pitch)) * this.H + Math.abs(Math.sin(pitch)) * SHUT;
      this.shadow.scale.set(wide * 1.4 + 0.08, tall * 1.4, 1);
      this.shadow.position.set(x + 0.04 + 0.05 * tipped, -0.05 - 0.05 * tipped, this.shadow.position.z);
      return;
    }

    // shadow on the table follows the width of the book
    let from = leftLeaves > 0 ? -W : 0;
    let to = rightLeaves > 0 ? W : 0;
    if (t) {
      from = Math.min(from, t.x, 0);
      to = Math.max(to, t.x, 0);
    }
    this.shadow.scale.set((to - from) * 1.38 + 0.04, this.H * 1.4, 1);
    this.shadow.position.set((from + to) / 2 + 0.04, -0.05, this.shadow.position.z);
  }

  /** Where the camera looks and how much it has to fit, for a book resting at `turned`. */
  framing(turned, side) {
    if (turned === 0) return { x: W / 2, width: W + (this.portrait ? 0.24 : 0.4) };
    if (turned === this.leaves) return { x: -W / 2, width: W + (this.portrait ? 0.24 : 0.4) };
    if (this.portrait) return { x: side === 'left' ? -W / 2 : W / 2, width: W + 0.1 };
    return { x: 0, width: 2 * W + 0.18 };
  }

  desiredView() {
    let frame = this.framing(this.turned, this.side);
    const t = this.turn;
    if (t) {
      const a = this.framing(t.leaf, 'right');
      const b = this.framing(t.leaf + 1, 'left');
      const k = clamp((W - t.x) / (2 * W), 0, 1);
      frame = { x: lerp(a.x, b.x, k), width: lerp(a.width, b.width, k) };
    }
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const height = this.canvas.clientHeight || 1;
    const { top, bottom } = this.inset;
    const usable = Math.max(0.5, 1 - (top + bottom) / height);
    const fit = Math.max((this.H + 0.12) / (2 * tan * usable), frame.width / (2 * tan * this.camera.aspect));
    // a shut book is held at an angle and needs more room around it
    const room = this.isShut && !this.pen && this.zoom <= 1.05 ? 1.16 : 1;
    // step back a little while a cover is swinging up towards the camera
    const dist = ((fit * room) / this.zoom) * (t?.hard ? 1 + 0.14 * Math.sin(Math.acos(clamp(t.x / W, -1, 1))) : 1);
    // the bottom bar is taller than the top one, so nudge the book upwards
    const nudge = this.zoom > 1.05 ? 0 : ((bottom - top) / height) * dist * tan;
    return {
      x: frame.x + this.pan.x,
      y: this.pan.y - nudge,
      dist,
      tilt: this.zoom > 1.05 || this.pen ? 0 : this.portrait ? 0.12 : 0.27,
    };
  }

  frame(now) {
    const dt = Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    this.stepTurn(now);
    this.stepPeek(now, dt);
    this.stepPose(now, dt);
    this.stepFloat(now, dt);
    this.ink.update();
    this.updateBook();

    const goal = this.desiredView();
    const k = 1 - Math.exp(-dt * 7);
    for (const key of ['x', 'y', 'dist', 'tilt']) this.view[key] = lerp(this.view[key], goal[key], k);
    const { x, y, dist, tilt } = this.view;
    const lean = this.zoom > 1.05 || this.pen ? 0 : 1;
    const ax = this.tiltMouse.x * 0.07 * lean;
    const ay = tilt - this.tiltMouse.y * 0.05 * lean;
    this.camera.position.set(x + Math.sin(ax) * dist, y - Math.sin(ay) * dist, Math.cos(ay) * Math.cos(ax) * dist);
    this.camera.lookAt(x, y, 0.04);
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Call when the buttons over the table change size. */
  refreshInsets() {
    this.inset = this.insets();
  }

  resize(container) {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.inset = this.insets();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const portrait = w / h < 1;
    if (portrait !== this.portrait) {
      this.portrait = portrait;
      this.changed();
    }
  }

  /* ---------- zoom ---------- */

  setZoom(zoom, at) {
    const before = this.zoom;
    const wanted = clamp(zoom, 1, MAX_ZOOM);
    if (wanted < 1.05) return this.resetZoom();
    this.zoom = wanted;
    if (at) {
      // keep the spot under the finger where it is
      const centre = this.framing(this.turned, this.side).x;
      const k = 1 - before / this.zoom;
      this.pan.x += (at.x - centre - this.pan.x) * k;
      this.pan.y += (at.y - this.pan.y) * k;
      this.clampPan();
    }
  }

  zoomBy(factor) {
    this.finishTurn();
    this.setZoom(this.zoom * factor);
  }

  resetZoom() {
    // zooming laid a shut book flat; tip it back up
    if (this.zoom > 1.05 && this.isShut) this.poseGoal = this.restPose();
    this.zoom = 1;
    this.pan.set(0, 0);
  }

  clampPan() {
    this.pan.x = clamp(this.pan.x, -W, W);
    this.pan.y = clamp(this.pan.y, -this.H / 2, this.H / 2);
  }

  /* ---------- input ---------- */

  raycast(e) {
    const box = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - box.left) / box.width) * 2 - 1,
      -((e.clientY - box.top) / box.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    return ray;
  }

  /** Point on the open pages under the pointer. */
  toWorld(e) {
    return this.raycast(e).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -STACK / 2), new THREE.Vector3());
  }

  /** Screen pixels per world unit. */
  get scale() {
    return this.canvas.clientHeight / (2 * this.view.dist * Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
  }

  listen() {
    const opts = { signal: this.abort.signal };
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e), opts);
    c.addEventListener('pointermove', (e) => this.move(e), opts);
    c.addEventListener('pointerup', (e) => this.up(e), opts);
    c.addEventListener('pointercancel', (e) => this.up(e, true), opts);
    c.addEventListener('contextmenu', (e) => e.preventDefault(), opts);
    c.addEventListener('pointerleave', () => (this.hover = null), opts);
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.lastInput = performance.now();
        this.finishTurn();
        this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.0016), this.toWorld(e));
      },
      { ...opts, passive: false },
    );
  }

  down(e) {
    if (e.button > 0 || this.pointers.size >= 2) return;
    sound.unlock();
    this.lastInput = performance.now();
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.spin = { yaw: 0, pitch: 0 };
    if (this.pointers.size === 2) {
      if (this.gesture?.mode === 'turn') this.release(false);
      if (this.gesture?.mode === 'draw') {
        // a line only just begun, or going nowhere, was really the first finger of a pinch
        e.timeStamp - this.gesture.time < 250 || this.ink.dab ? this.ink.cancel() : this.ink.end();
      }
      this.gesture = null;
      const [a, b] = [...this.pointers.values()];
      this.pinch = { gap: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: this.zoom, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return;
    }
    if (this.pen) {
      this.gesture = this.startStroke(e);
      return;
    }
    this.gesture = {
      sx: e.clientX,
      sy: e.clientY,
      x: e.clientX,
      y: e.clientY,
      time: performance.now(),
      speed: 0,
      mode: null,
      world: this.toWorld(e),
    };
  }

  move(e) {
    if (e.pointerType === 'mouse') {
      this.tiltMouse.set((e.offsetX / this.canvas.clientWidth) * 2 - 1, -((e.offsetY / this.canvas.clientHeight) * 2 - 1));
      if (!this.pointers.size) {
        this.hover = this.cornerAt(e);
        this.canvas.classList.toggle('corner', !!this.hover);
      }
    }
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.setZoom((this.pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / this.pinch.gap);
      // two fingers also slide the page around, since one finger may be busy drawing
      const x = (a.x + b.x) / 2;
      const y = (a.y + b.y) / 2;
      if (this.zoom > 1.05) {
        this.pan.x -= (x - this.pinch.x) / this.scale;
        this.pan.y += (y - this.pinch.y) / this.scale;
        this.clampPan();
      }
      Object.assign(this.pinch, { x, y });
      return;
    }
    const g = this.gesture;
    if (!g) return;
    if (g.mode === 'draw') {
      const fine = e.getCoalescedEvents?.();
      for (const event of fine?.length ? fine : [e]) {
        const hit = this.paperAt(event, g.face);
        if (hit) this.ink.add(hit.u, hit.v);
      }
      return;
    }
    const now = performance.now();
    const stepX = e.clientX - g.x;
    const stepY = e.clientY - g.y;
    const elapsed = Math.max(now - (g.moved ?? g.time), 8);
    g.speed = stepX / elapsed;
    g.speedY = stepY / elapsed;
    g.moved = now;
    g.x = e.clientX;
    g.y = e.clientY;
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;

    if (!g.mode) {
      if (Math.hypot(dx, dy) < 8) return;
      g.mode = this.startDrag(g, dx, dy);
    }
    if (g.mode === 'spin') {
      this.turnPose(stepX * 0.012, stepY * 0.008);
    } else if (g.mode === 'pan') {
      this.pan.x -= stepX / this.scale;
      this.pan.y += stepY / this.scale;
      this.clampPan();
    } else if (g.mode === 'turn' && this.turn) {
      const t = this.turn;
      [t.x, t.y] = this.constrain(g.from.x + (dx / g.scale) * 1.7, g.from.y - dy / g.scale, t.cy);
      sound.rustle(Math.min(1, Math.hypot(stepX, stepY) / 30));
    }
  }

  cornerAt(e) {
    if (this.pen || this.zoom > 1.05 || this.portrait || this.turned <= 0 || this.turned >= this.leaves) return null;
    const at = this.toWorld(e);
    for (const dir of [1, -1]) {
      for (const cy of [-this.H / 2, this.H / 2]) {
        if (at && Math.hypot(at.x - dir * W, at.y - cy) < 0.27) return { dir, cy };
      }
    }
    return null;
  }

  startDrag(g, dx, dy) {
    if (this.zoom > 1.05) return 'pan';
    const dir = dx < 0 ? 1 : -1;
    this.finishTurn();
    if (this.isShut) {
      this.stopFloating();
      this.opening = null;
      this.poseGoal = null;
      return 'spin';
    }
    const open = this.turned > 0 && this.turned < this.leaves;
    // on a narrow screen the first swipe slides across to the facing page
    if (this.portrait && open && this.side === (dir > 0 ? 'left' : 'right')) return 'swipe';
    const possible = dir > 0 ? this.turned < this.leaves : this.turned > 0;
    if (!possible || Math.abs(dx) < Math.abs(dy) * 0.4) return 'none';
    g.scale = this.scale;
    this.beginTurn(dir, g.world.y > 0 ? this.H / 2 : -this.H / 2);
    this.pickUpPeek();
    g.from = { x: this.turn.x, y: this.turn.y };
    sound.grab();
    return 'turn';
  }

  up(e, cancelled = false) {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      return;
    }
    const g = this.gesture;
    this.gesture = null;
    if (!g) return;
    if (g.mode === 'draw') return this.ink.end();
    if (g.mode === 'turn' && this.turn && !this.turn.anim) {
      const t = this.turn;
      const fresh = performance.now() - g.moved < 90;
      const flung = fresh && -g.speed * t.dir > 0.4;
      const pulled = t.x * t.dir < W * 0.35;
      this.release(!cancelled && (flung || pulled));
    } else if (g.mode === 'spin') {
      // keep spinning if it was flicked
      if (!cancelled && performance.now() - g.moved < 90) {
        this.spin = { yaw: clamp(g.speed * 12, -12, 12), pitch: clamp(g.speedY * 8, -6, 6) };
      }
    } else if (g.mode === 'swipe' && !cancelled) {
      g.x < g.sx ? this.next() : this.prev();
    } else if (!g.mode && !cancelled) {
      this.tap(e);
    }
  }

  tap(e) {
    const now = e.timeStamp;
    const double = this.lastTap && now - this.lastTap.time < 320 && Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 40;
    this.lastTap = { time: now, x: e.clientX, y: e.clientY };
    if (this.zoom > 1.05) {
      if (double) this.resetZoom();
      return;
    }
    if (this.isShut) {
      // tap anywhere on the book, however it is turned, to open it
      if (this.raycast(e).intersectObject(this.model, true).length) {
        this.turned === 0 ? this.next() : this.prev();
      }
      return;
    }
    const at = this.toWorld(e);
    if (!at || Math.abs(at.y) > this.H / 2 + 0.08 || Math.abs(at.x) > W + 0.1) return;
    if (this.turned === 0) {
      if (at.x > -0.05 && at.x < W + 0.08) this.next();
      return;
    }
    if (this.turned === this.leaves) {
      if (at.x < 0.05 && at.x > -W - 0.08) this.prev();
      return;
    }
    const box = this.canvas.getBoundingClientRect();
    const across = (e.clientX - box.left) / box.width;
    const forward = this.portrait ? across > 0.72 : at.x > W * 0.6;
    const backward = this.portrait ? across < 0.28 : at.x < -W * 0.6;
    if (forward) this.next();
    else if (backward) this.prev();
    else if (double) {
      this.finishTurn();
      this.setZoom(2.2, at);
    }
  }

  destroy() {
    this.ink.end();
    this.ink.dispose();
    cancelAnimationFrame(this.raf);
    this.abort.abort();
    this.observer.disconnect();
    this.cache.dispose();
    this.scene.traverse((o) => {
      o.geometry?.dispose();
      [o.material].flat().forEach((m) => {
        m?.map?.dispose();
        m?.dispose();
      });
    });
    this.endFront.dispose();
    this.endBack.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
