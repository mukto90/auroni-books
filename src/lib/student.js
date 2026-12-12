// The student's name, in English and in Bangla, kept in the browser.

const KEY = 'auroni.name';
const FALLBACK = { en: 'Auroni', bn: 'অরণী' };

let memory = null; // used when the browser will not store anything

function saved() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? memory;
  } catch {
    return memory;
  }
}

export const hasName = () => !!saved();

/** What was typed, each possibly empty. */
export const typedName = () => ({ en: '', bn: '', ...saved() });

export function saveName(en, bn) {
  const clean = (text) => text.trim().replace(/\s+/g, ' ');
  memory = { en: clean(en), bn: clean(bn) };
  try {
    localStorage.setItem(KEY, JSON.stringify(memory));
  } catch {
    // remembered until the page is closed
  }
}

/** The name to show in one language. A name typed in only the other language beats the fallback. */
export function studentName(lang) {
  const name = typedName();
  return name[lang] || name[lang === 'bn' ? 'en' : 'bn'] || FALLBACK[lang];
}
