// Reads the pages aloud and highlights each line as it is spoken.
// The audio and highlight positions are made by scripts/make-audio.py.

const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
const loaded = new Map(); // book id -> { face: lines }

function load(id) {
  if (!loaded.has(id)) {
    loaded.set(
      id,
      fetch(`${base}audio/${id}/pages.json`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
        .catch(() => {
          loaded.delete(id); // try again next time
          return {};
        }),
    );
  }
  return loaded.get(id);
}

export class Narrator {
  constructor(button) {
    this.button = button;
    this.label = button.querySelector('span');
    this.audio = new Audio();
    this.on = false; // reading each new page as it is turned to
    this.playing = false;
    this.book = null;
    this.view = null;
    this.pages = {};
    this.faces = []; // pages in sight that can be read
    this.queue = [];
    button.addEventListener('click', () => (this.playing ? this.stop() : this.start()));
    this.audio.addEventListener('ended', () => this.nextPage());
    this.follow = this.follow.bind(this);
  }

  /** Call whenever the pages in sight change. */
  async show(book, view) {
    if (!book.audio) return this.close();
    this.book = book;
    this.view = view;
    this.button.hidden = false;
    const pages = await load(book.id);
    if (this.view !== view) return; // the book was shut in the meantime
    this.pages = pages;
    const faces = view.visibleFaces().filter((f) => pages[f]);
    const same = String(faces) === String(this.faces);
    this.faces = faces;
    if (!same) {
      this.silence();
      if (this.on) this.read();
    }
    this.paint();
  }

  start() {
    this.on = true;
    this.read();
  }

  stop() {
    this.on = false;
    this.silence();
    this.paint();
  }

  /** The book has been put away. */
  close() {
    this.stop();
    this.view = null;
    this.faces = [];
    this.button.hidden = true;
  }

  read() {
    this.queue = [...this.faces];
    this.nextPage();
  }

  nextPage() {
    const face = this.queue.shift();
    if (face === undefined) {
      this.silence();
      this.paint();
      return;
    }
    this.face = face;
    this.playing = true;
    this.audio.src = `${base}audio/${this.book.id}/${String(face).padStart(3, '0')}.mp3`;
    this.audio.play().catch((error) => {
      if (error.name !== 'AbortError') this.stop(); // moving to another page aborts; anything else is a real failure
    });
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.follow);
    this.paint();
  }

  /** Move the highlight along with the voice. */
  follow() {
    if (!this.playing) return;
    const time = this.audio.currentTime;
    const line = this.pages[this.face]?.findLast((l) => time >= l.start && time < l.end + 0.3);
    this.view?.highlight(this.face, line?.rects);
    this.raf = requestAnimationFrame(this.follow);
  }

  silence() {
    this.playing = false;
    this.queue = [];
    cancelAnimationFrame(this.raf);
    this.audio.pause();
    this.view?.highlight(null);
  }

  paint() {
    this.button.disabled = !this.faces.length;
    this.button.classList.toggle('playing', this.playing);
    const text = this.playing ? 'Stop' : 'Read to me';
    this.label.textContent = text;
    this.button.setAttribute('aria-label', text);
  }
}
