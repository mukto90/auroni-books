# My Bookshelf

Class One textbooks as 3D books: page peel, hard covers, paper sounds, bookmarks.

The first time a book is opened it asks for the student's name in English and Bangla (default inside the covers: Auroni / অরণি). The shelf says **My Bookshelf** until a name is typed, then shows that name. Change it with the button under the title.

Run `npm run dev`, then open <http://localhost:4322/>

## Controls

| Do | Touch | Mouse / keyboard |
|---|---|---|
| Spin closed book | drag | drag |
| Lift a page corner | – | hover over it |
| Open book | tap it | click it |
| Turn page | drag corner, swipe, or tap page edge | drag, click edge, `←` `→` |
| Zoom | pinch, or double tap middle of page | scroll wheel, `+` `-` |
| Back to shelf | Shelf button | `Esc` |
| Draw | **Draw** button, then one finger draws, two fingers zoom and move | drag to draw, `Ctrl+Z` undo, `Esc` done |

## Commands

```bash
npm install
npm run pages    # PDFs in ./pdf -> page images in ./public/books
npm run dev      # development server
npm run build    # output in ./dist
```

To serve through Apache at <http://localhost/static/naomi-books/dist/>:
`BASE=/static/naomi-books/dist npm run build`

## Files

- `src/data/books.js` – book list (add a book here and in `scripts/render-pages.sh`)
- `src/lib/book3d.js` – the 3D book and page curl
- `src/lib/sound.js` – page and cover sounds (recordings in `public/sounds`, credits inside)
- `src/lib/ink.js` – drawing tools; drawings are saved in the browser, per book
- `src/lib/bunting.js` – the swinging paper flags on the shelf
- `src/lib/student.js` – the student's name
- `src/lib/textures.js` – page loading, wood table, inside covers
