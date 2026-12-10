#!/usr/bin/env python3
"""Make the read-aloud audio and highlight positions from narration/<book>.txt.

Needs: tesseract, ffmpeg, piper-tts. Usage: npm run audio [-- --check] [-- 7 8]
  --check  only find the words on the pages, make no audio
"""
import csv, difflib, io, json, os, re, subprocess, sys, tempfile, wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BOOK = 'english'
VOICE = os.environ.get('PIPER_VOICE', str(Path.home() / '.piper/models/en_US-amy-medium/en_US-amy-medium.onnx'))
PAGES = ROOT / 'public/books' / BOOK
OUT = ROOT / 'public/audio' / BOOK
VIEW_W, VIEW_H = 595, 782  # the units used for areas in the narration file
HEADING = (55, 36, 485, 42)
GAP = 0.45  # seconds of quiet between lines

LETTERS = dict(zip('abcdefghijklmnopqrstuvwxyz', (
    'ay bee see dee ee eff jee aitch eye jay kay ell em en oh pee cue are ess tee you vee '
    'double-you ex why zee').split()))


def parse():
    pages, page = {}, None
    for line in (ROOT / 'narration' / f'{BOOK}.txt').read_text().splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        if line.startswith('@'):
            page = pages.setdefault(int(line[1:]), [])
            continue
        hint = None
        if m := re.match(r'~(\d+),(\d+)\s+(.*)', line):
            hint, line = (int(m[1]) / VIEW_W, int(m[2]) / VIEW_H), m[3]
        if line.startswith('^'):
            page.append({'box': HEADING, 'say': line[1:].strip()})
        elif line.startswith('['):
            box, say = line[1:].split(']', 1)
            page.append({'box': tuple(map(int, box.split(','))), 'say': say.split('::', 1)[1].strip()})
        else:
            printed, _, say = line.partition(' :: ')
            page.append({'find': printed, 'say': say or printed, 'hint': hint})
    return pages


def norm(text):
    return re.sub(r'[^a-z0-9]', '', text.lower())


def ocr(page):
    """Words on a page with their boxes, as shares of the page size.

    Read twice: as printed, and enlarged, which finds small text in speech bubbles.
    """
    words = []
    with tempfile.TemporaryDirectory() as tmp:
        for scale, mode in ((1, 11), (2, 11), (2, 3)):
            png = f'{tmp}/{scale}.png'
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(PAGES / f'{page:03d}.webp'),
                            '-vf', f'scale=iw*{scale}:-1:flags=lanczos,format=gray', png], check=True)
            tsv = subprocess.run(['tesseract', png, 'stdout', '--psm', str(mode), 'tsv'], check=True, capture_output=True,
                                 text=True, env={**os.environ, 'OMP_THREAD_LIMIT': '1'}).stdout
            rows = list(csv.DictReader(io.StringIO(tsv), delimiter='\t', quoting=csv.QUOTE_NONE))
            width, height = int(rows[0]['width']), int(rows[0]['height'])
            for r in rows:
                if r['level'] != '5' or not norm(r['text'] or ''):
                    continue
                x, y, w, h = (int(r[k]) for k in ('left', 'top', 'width', 'height'))
                word = {'t': norm(r['text']), 'x': x / width, 'y': y / height, 'w': w / width, 'h': h / height}
                # skip pictures taken for letters, and words an earlier reading already has
                if word['h'] < 0.05 and not any(covers(old, word) for old in words):
                    words.append(word)
    return words


def covers(a, b):
    cx, cy = b['x'] + b['w'] / 2, b['y'] + b['h'] / 2
    return a['x'] < cx < a['x'] + a['w'] and a['y'] < cy < a['y'] + a['h'] and similar(a['t'], b['t']) > 0.5


def similar(a, b):
    return difflib.SequenceMatcher(None, a, b).ratio()


def find(phrase, words, used, hint):
    """The printed words of `phrase`: follow it word by word across and down the page."""
    tokens = [t for t in map(norm, phrase.split()) if t]
    total = sum(map(len, tokens))
    found = []
    for first in range(min(3, len(tokens))):  # the first word or two may be misread
        for start, word in enumerate(words):
            if start in used or similar(tokens[first], word['t']) < 0.7:
                continue
            chain, score, i, t = [start], len(tokens[first]) * similar(tokens[first], word['t']), first + 1, 0
            while i < len(tokens):
                last = words[chain[-1]]
                line = max(last['h'], 0.012)
                options = []
                for j, w in enumerate(words):
                    if j in used or j in chain:
                        continue
                    dx = w['x'] - (last['x'] + last['w'])
                    dy = (w['y'] + w['h'] / 2) - (last['y'] + last['h'] / 2)
                    same_line = abs(dy) < line * 0.8 and -0.01 < dx < 0.09
                    next_line = line * 0.6 < dy < line * 3.2 and abs(w['x'] - words[chain[0]]['x']) < 0.4
                    if not (same_line or next_line):
                        continue
                    # OCR sometimes joins two words ("lam" for "I am")
                    for take in (1, 2):
                        want = ''.join(tokens[i:i + take])
                        s = similar(want, w['t'])
                        if s >= (0.75 if len(want) < 4 else 0.6):
                            options.append((not same_line, -s, abs(dy), abs(dx), j, take, len(want) * s))
                if options:
                    *_, j, take, gain = min(options)
                    chain.append(j)
                    score += gain
                    i += take
                else:
                    i += 1  # not seen by OCR; carry on with the next word
            found.append((score / total, chain))
    found = [f for f in found if f[0] >= 0.55]
    if not found:
        return None
    best = max(f[0] for f in found)
    good = [f for f in found if f[0] >= best - 0.12]
    if hint:
        def far(f):
            boxes = [words[j] for j in f[1]]
            x = (min(b['x'] for b in boxes) + max(b['x'] + b['w'] for b in boxes)) / 2
            y = min(b['y'] + b['h'] / 2 for b in boxes)
            return (x - hint[0]) ** 2 + 4 * (y - hint[1]) ** 2
        return min(good, key=far)[1]
    return min(good, key=lambda f: (-round(f[0], 1), words[f[1][0]]['y'], words[f[1][0]]['x']))[1]


def rects(boxes):
    """One rectangle for each line of text, with a little room around it."""
    lines = []
    for b in sorted(boxes, key=lambda b: b['y'] + b['h'] / 2):
        mid = b['y'] + b['h'] / 2
        if lines and mid < lines[-1][3]:
            l = lines[-1]
            l[0], l[1] = min(l[0], b['x']), min(l[1], b['y'])
            l[2], l[3] = max(l[2], b['x'] + b['w']), max(l[3], b['y'] + b['h'])
        else:
            lines.append([b['x'], b['y'], b['x'] + b['w'], b['y'] + b['h']])
    return [[round(v, 4) for v in (x0 - 0.008, y0 - 0.004, x1 - x0 + 0.016, y1 - y0 + 0.008)] for x0, y0, x1, y1 in lines]


def locate(page, items):
    words, used, missing = ocr(page), set(), []
    for item in items:
        if 'box' in item:
            x, y, w, h = item['box']
            item['rects'] = [[round(v, 4) for v in (x / VIEW_W, y / VIEW_H, w / VIEW_W, h / VIEW_H)]]
            continue
        chain = find(item['find'], words, used, item['hint'])
        if chain is None:
            missing.append((page, item['find']))
            item['rects'] = []
        else:
            used.update(chain)
            item['rects'] = rects([words[j] for j in chain])
    return missing


def speech(text):
    return re.sub(r'\{([a-z])\}', lambda m: LETTERS[m[1]], text)


def record(voice, config, page, items):
    """One MP3 for the page; returns when each line starts and ends."""
    pcm, lines, rate = bytearray(), [], voice.config.sample_rate
    for item in items:
        start = len(pcm) / 2 / rate
        for chunk in voice.synthesize(speech(item['say']), syn_config=config):
            pcm += chunk.audio_int16_bytes
        lines.append({'start': round(start, 2), 'end': round(len(pcm) / 2 / rate, 2), 'rects': item['rects']})
        pcm += bytes(int(GAP * rate) * 2)
    with tempfile.NamedTemporaryFile(suffix='.wav') as tmp:
        with wave.open(tmp.name, 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(bytes(pcm))
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', tmp.name, '-b:a', '48k',
                        str(OUT / f'{page:03d}.mp3')], check=True)
    return lines


def main():
    check = '--check' in sys.argv
    only = {int(a) for a in sys.argv[1:] if a.isdigit()}
    pages = {p: v for p, v in parse().items() if not only or p in only}
    with ThreadPoolExecutor(os.cpu_count()) as pool:
        missing = [m for found in pool.map(lambda p: locate(*p), pages.items()) for m in found]
    for page, phrase in missing:
        print(f'not found on page {page}: {phrase}')
    print(f'{sum(map(len, pages.values()))} lines on {len(pages)} pages, {len(missing)} not found')
    if check:
        (ROOT / '.astro').mkdir(exist_ok=True)
        (ROOT / '.astro/narration-check.json').write_text(json.dumps(pages))
        return

    from piper import PiperVoice, SynthesisConfig
    voice = PiperVoice.load(VOICE)
    config = SynthesisConfig(length_scale=1.2)  # a little slow, for a new reader
    OUT.mkdir(parents=True, exist_ok=True)
    index = OUT / 'pages.json'
    data = json.loads(index.read_text()) if only and index.exists() else {}
    for page, items in pages.items():
        data[str(page)] = record(voice, config, page, items)
        print(f'page {page}', flush=True)
    index.write_text(json.dumps(data, separators=(',', ':')))


if __name__ == '__main__':
    main()
