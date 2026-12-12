import { books } from '../data/books.js';
import { Book3D } from './book3d.js';
import { sound } from './sound.js';
import { TOOLS, SIZES } from './ink.js';
import { hangBunting } from './bunting.js';
import { hasName, typedName, saveName } from './student.js';

const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
const BOOKMARKS = 'auroni.bookmarks';
const LAST = 'auroni.last';
const PEN = 'auroni.pen';
const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const shelf = $('shelf');
const reader = $('reader');
const slider = $('slider');
const label = $('label');
const hint = $('hint');
const preview = $('preview');
const resume = $('resume');
const palette = $('palette');
const clearButton = $('clear');
const namebox = $('namebox');

let current = null; // { book, view }
let flight = null; // the animation of a book leaving the shelf
let hintTimer;
let clearTimer;
let drawing = false;
const pen = loadPen();

function bookmarks() {
  try {
    return JSON.parse(localStorage.getItem(BOOKMARKS)) ?? {};
  } catch {
    return {};
  }
}

/** Saving must never stop the book working, even when browser storage is full. */
function store(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // not saved; the drawing tools say when there is no room
  }
}

function saveBookmark(id, face) {
  store(BOOKMARKS, JSON.stringify({ ...bookmarks(), [id]: face }));
}

const pageUrl = (book, page) => `${base}books/${book.id}/${String(page).padStart(3, '0')}.webp`;

/** Name of one face, using the page number printed in the book. */
function faceName(book, face) {
  const faces = book.pages + 2;
  if (face <= 0) return 'Cover';
  if (face >= faces - 1) return 'Back cover';
  if (face === 1 || face === faces - 2) return 'Inside cover';
  const n = face - book.numberOffset;
  return n >= 1 ? `Page ${n}` : 'First pages';
}

function spreadName(book, { face, turned, leaves, portrait }) {
  if (portrait || turned === 0 || turned === leaves) {
    return face === book.contents ? 'Contents' : faceName(book, face);
  }
  if (book.contents === turned * 2 - 1 || book.contents === turned * 2) return 'Contents';
  const [a, b] = [turned * 2 - 1, turned * 2].map((f) => faceName(book, f));
  if (a.startsWith('Page') && b.startsWith('Page')) return `Pages ${a.slice(5)}–${b.slice(5)}`;
  return b.startsWith('Page') ? b : a;
}

/* ---------- drawing ---------- */

function loadPen() {
  const fallback = { tool: 'crayon', color: '#ec407a', size: 1 };
  try {
    const saved = { ...fallback, ...JSON.parse(localStorage.getItem(PEN)) };
    return TOOLS[saved.tool] && SIZES[saved.size] ? saved : fallback;
  } catch {
    return fallback;
  }
}

function showPen() {
  palette.style.setProperty('--pen', pen.color);
  for (const b of palette.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', b.dataset.tool === pen.tool);
  for (const b of palette.querySelectorAll('[data-size]')) b.setAttribute('aria-pressed', Number(b.dataset.size) === pen.size);
  let listed = false;
  for (const b of palette.querySelectorAll('[data-color]')) {
    const on = b.dataset.color === pen.color;
    listed ||= on;
    b.setAttribute('aria-pressed', on);
  }
  palette.querySelector('.any').classList.toggle('on', !listed);
  if (!listed) $('anyColor').value = pen.color;
}

function changePen(change) {
  Object.assign(pen, change);
  store(PEN, JSON.stringify(pen));
  showPen();
  if (drawing) current?.view.setPen(pen);
}

/** Picking a colour while rubbing out means she wants to draw again. */
function useColor(color) {
  changePen({ color, ...(pen.tool === 'eraser' && { tool: 'crayon' }) });
}

function setDrawing(on) {
  drawing = on && !!current;
  reader.classList.toggle('drawing', drawing);
  palette.hidden = !drawing;
  resetClear();
  current?.view.setPen(drawing ? pen : null);
  current?.view.refreshInsets();
}

function showUndo() {
  $('undo').disabled = !current?.view.canUndo;
}

function resetClear() {
  clearTimeout(clearTimer);
  clearButton.classList.remove('sure');
  clearButton.querySelector('span').textContent = 'Clear page';
}

/* ---------- name ---------- */

/** Opens the name box. Resolves once it is shut; shutting it any way keeps what was typed. */
function askName() {
  const { en, bn } = typedName();
  $('nameEn').value = en;
  $('nameBn').value = bn;
  namebox.showModal();
  return new Promise((resolve) => {
    namebox.addEventListener(
      'close',
      () => {
        saveName($('nameEn').value, $('nameBn').value);
        showName();
        resolve();
      },
      { once: true },
    );
  });
}

function showName() {
  // the shelf is "My Bookshelf" until a name has been typed
  const { en, bn } = typedName();
  const name = en || bn;
  const hour = new Date().getHours();
  $('greeting').textContent = `Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}${name && `, ${name}`}!`;
  $('owner').textContent = name ? `${name}'s` : 'My';
  document.title = `${$('owner').textContent} Bookshelf`;
  $('rename').textContent = name ? '✏️ Change name' : '✏️ Add your name';
}

/* ---------- shelf ---------- */

function showShelf() {
  setDrawing(false);
  current?.view.destroy();
  current = null;
  flight?.cancel();
  flight = null;
  $('confetti').replaceChildren();
  preview.hidden = true;
  reader.hidden = true;
  shelf.hidden = false;
  shelf.classList.remove('leaving');
  document.querySelectorAll('.picked, .opening').forEach((el) => el.classList.remove('picked', 'opening'));

  showName();

  const marks = bookmarks();
  for (const book of books) {
    const face = marks[book.id];
    document.querySelector(`[data-progress="${book.id}"]`).textContent = face ? `🔖 ${faceName(book, face)}` : '✨ New';
    document.querySelector(`[data-meter="${book.id}"]`).style.width = `${(100 * (face ?? 0)) / (book.pages + 1)}%`;
  }

  // offer to carry on with the last book, unless it has not been started or is finished
  const last = books.find((b) => b.id === localStorage.getItem(LAST));
  const face = last && marks[last.id];
  resume.hidden = !(face > 0 && face < last.pages + 1);
  if (!resume.hidden) {
    resume.dataset.id = last.id;
    resume.querySelector('img').src = `${base}books/${last.id}/cover.webp`;
    resume.querySelector('b').textContent = last.title;
    resume.querySelector('em').textContent = faceName(last, face);
  }
}

/** The chosen book spins off the shelf into the middle of the screen. */
function pickUp(link) {
  if (document.querySelector('.opening') || namebox.open) return;
  sound.unlock();
  // the name goes inside the covers, so it is needed before the first book opens
  if (!hasName()) return askName().then(() => pickUp(link));
  sound.pop();
  link.classList.add('opening');
  const open = () => (location.hash = link.dataset.book);
  if (calm) return open();

  const book = link.querySelector('.book');
  book.scrollIntoView({ block: 'nearest' });
  const box = book.getBoundingClientRect();
  const dx = innerWidth / 2 - (box.left + box.width / 2);
  const dy = innerHeight / 2 - (box.top + box.height / 2);
  const grow = Math.min((innerHeight * 0.62) / book.offsetHeight, (innerWidth * 0.74) / book.offsetWidth);
  link.closest('li').classList.add('picked');
  shelf.classList.add('leaving');
  flight = book.animate(
    [
      { transform: 'translate(0px, 0px) scale(1) rotateY(-27deg)' },
      { transform: `translate(${dx * 0.35}px, ${dy * 0.35 - 50}px) scale(${1 + (grow - 1) * 0.45}) rotateY(170deg)`, offset: 0.4 },
      { transform: `translate(${dx}px, ${dy}px) scale(${grow}) rotateY(360deg)` },
    ],
    { duration: 850, easing: 'cubic-bezier(.45, .05, .25, 1)', fill: 'forwards' },
  );
  sound.whoosh();
  flight.finished.then(open).catch(() => {});
}

/* ---------- reader ---------- */

function paintSlider() {
  slider.style.setProperty('--fill', `${(100 * slider.value) / slider.max}%`);
}

function openBook(book) {
  setDrawing(false);
  current?.view.destroy();
  current = null;
  $('undo').disabled = true;
  const arrived = !!flight;
  shelf.hidden = true;
  reader.hidden = false;
  $('title').textContent = book.title;
  slider.max = book.pages + 1;
  hint.classList.remove('gone');
  let first = true;
  let shown = '';
  const mark = bookmarks()[book.id] ?? 0;
  try {
    const view = new Book3D($('stage'), {
      book,
      pageUrl: (page) => pageUrl(book, page),
      // a finished book starts again from the cover
      startFace: mark >= book.pages + 1 ? 0 : mark,
      arrived,
      // room taken by the buttons floating over the table
      insets: () => ({ top: 68, bottom: (drawing ? palette : reader.querySelector('.dock')).offsetHeight + 22 }),
      onInk: ({ full }) => {
        showUndo();
        if (full) {
          clearTimeout(hintTimer);
          hint.textContent = 'No room to save more drawings. Clear some pages.';
          hint.classList.add('alert');
          hint.classList.remove('gone');
        } else if (hint.classList.contains('alert')) {
          hint.classList.remove('alert');
          hint.classList.add('gone');
        }
      },
      onFinish: celebrate,
      onChange: (state) => {
        slider.value = state.face;
        paintSlider();
        const name = spreadName(book, state);
        label.textContent = name;
        if (shown && shown !== name) {
          label.classList.remove('bump');
          void label.offsetWidth; // restart the animation
          label.classList.add('bump');
        }
        shown = name;
        $('prev').disabled = state.face <= 0;
        $('next').disabled = state.turned >= state.leaves;
        saveBookmark(book.id, state.face);
        resetClear();
        showUndo();
        hint.classList.remove('alert');
        // only a book she is part way through counts as the one to carry on with
        if (state.face > 0 && state.face < state.faces - 1) store(LAST, book.id);
        const shut = state.turned === 0 || state.turned === state.leaves;
        hint.textContent = shut ? '👆 Tap to open · drag to spin' : '👆 Drag a page corner to turn it';
        hint.classList.toggle('gone', !shut && !first);
        // over an open book it must not stay in the way of reading
        clearTimeout(hintTimer);
        if (!shut) hintTimer = setTimeout(() => hint.classList.add('gone'), 4500);
      },
    });
    first = false;
    current = { book, view };
    sound.thump();
  } catch (error) {
    console.error(error);
    hint.textContent = 'This browser cannot show 3D books. Please try Chrome.';
  }
}

/** Confetti for reaching the end of a book. */
function celebrate() {
  if (calm) return;
  const colors = ['#ff7aa2', '#ffc53d', '#5cc8e8', '#8ed16f', '#b49cf0', '#fff'];
  const box = $('confetti');
  box.replaceChildren();
  for (let i = 0; i < 120; i++) {
    const bit = document.createElement('i');
    bit.style.left = `${Math.random() * 100}%`;
    bit.style.background = colors[i % colors.length];
    box.append(bit);
    const drift = (Math.random() - 0.5) * 260;
    bit.animate(
      [
        { transform: 'translate(0, 0) rotate(0deg) rotateX(0deg)' },
        { transform: `translate(${drift}px, ${innerHeight + 60}px) rotate(${Math.random() * 900 - 450}deg) rotateX(${Math.random() * 1440}deg)` },
      ],
      { duration: 2000 + Math.random() * 1800, delay: 500 + Math.random() * 700, easing: 'cubic-bezier(.3, .4, .7, 1)', fill: 'backwards' },
    ).onfinish = () => bit.remove();
  }
}

/** Little picture of the page under the slider while it is being dragged. */
function showPreview() {
  if (!current) return;
  const { book } = current;
  const face = Number(slider.value);
  const faces = book.pages + 2;
  const inside = face === 1 || face === faces - 2;
  const img = preview.querySelector('img');
  img.classList.toggle('none', inside);
  if (!inside) img.src = pageUrl(book, face === 0 ? 1 : face === faces - 1 ? book.pages : face);
  preview.querySelector('b').textContent = faceName(book, face);
  preview.style.left = `${15 + (slider.offsetWidth - 30) * (face / slider.max)}px`;
  preview.hidden = false;
}

const hidePreview = () => (preview.hidden = true);

function route() {
  if (namebox.open) namebox.close();
  const book = books.find((b) => `#${b.id}` === location.hash);
  if (!book) return showShelf();
  if (hasName()) return openBook(book);
  // came straight to a book by its address: ask first, over the shelf
  showShelf();
  askName().then(() => {
    if (location.hash === `#${book.id}`) openBook(book);
  });
}

document.querySelectorAll('[data-book]').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    pickUp(link);
  });
});
$('rename').addEventListener('click', () => {
  sound.unlock();
  sound.pop();
  askName();
});
resume.addEventListener('click', () => pickUp(document.querySelector(`[data-book="${resume.dataset.id}"]`)));

$('home').addEventListener('click', () => {
  sound.pop();
  location.hash = '';
});
$('next').addEventListener('click', () => current?.view.next());
$('prev').addEventListener('click', () => current?.view.prev());
$('zoomIn').addEventListener('click', () => current?.view.zoomBy(1.4));
$('zoomOut').addEventListener('click', () => current?.view.zoomBy(1 / 1.4));
$('contents').addEventListener('click', () => current?.view.goTo(current.book.contents));

$('draw').addEventListener('click', () => {
  sound.pop();
  setDrawing(true);
});
$('done').addEventListener('click', () => {
  sound.pop();
  setDrawing(false);
});
$('undo').addEventListener('click', () => current?.view.undoDrawing());
// wiping a page takes two taps, so one stray tap cannot lose a picture
clearButton.addEventListener('click', () => {
  if (!current) return;
  const { view } = current;
  if (!view.ink.has(view.visibleFaces())) return;
  if (!clearButton.classList.contains('sure')) {
    clearButton.classList.add('sure');
    clearButton.querySelector('span').textContent = 'Tap again';
    clearTimer = setTimeout(resetClear, 3000);
    return;
  }
  resetClear();
  sound.grab();
  view.clearDrawing();
});
palette.addEventListener('click', (e) => {
  const button = e.target.closest('[data-tool], [data-size], [data-color]');
  if (!button) return;
  sound.pop();
  const { tool, size, color } = button.dataset;
  if (tool) changePen({ tool });
  else if (size) changePen({ size: Number(size) });
  else useColor(color);
});
// tapping the rainbow again goes back to the colour chosen there last
for (const type of ['click', 'input']) $('anyColor').addEventListener(type, (e) => useColor(e.target.value));
showPen();

slider.addEventListener('input', () => {
  paintSlider();
  showPreview();
});
slider.addEventListener('change', () => {
  hidePreview();
  current?.view.goTo(Number(slider.value));
  slider.blur();
});
slider.addEventListener('blur', hidePreview);
slider.addEventListener('pointerup', hidePreview);
slider.addEventListener('pointercancel', hidePreview);

const showMute = () => $('mute').classList.toggle('muted', sound.muted);
$('mute').addEventListener('click', () => {
  sound.toggle();
  showMute();
});
showMute();

$('full').addEventListener('click', () => {
  document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
});

window.addEventListener('keydown', (e) => {
  if (drawing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    current.view.undoDrawing();
    return;
  }
  // leave browser shortcuts such as Ctrl + and Alt ← alone
  if (!current || e.target === slider || e.ctrlKey || e.metaKey || e.altKey) return;
  const { view } = current;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') view.next();
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') view.prev();
  else if (e.key === '+' || e.key === '=') view.zoomBy(1.4);
  else if (e.key === '-') view.zoomBy(1 / 1.4);
  else if (e.key === 'Escape') drawing ? setDrawing(false) : (location.hash = '');
});

hangBunting(document.querySelector('.bunting'), shelf);

window.addEventListener('hashchange', route);
route();
