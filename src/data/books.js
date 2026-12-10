// pages        = pages in the PDF
// numberOffset = PDF page minus the number printed on that page
// contents     = PDF page that holds the table of contents
// audio        = can be read aloud (see scripts/make-audio.py)
export const books = [
  {
    id: 'bangla',
    title: 'আমার বাংলা বই',
    subtitle: 'Bangla',
    pages: 90,
    numberOffset: 9,
    contents: 9,
    aspect: 684 / 520.44,
    color: '#d9a900',
    spine: '#e8b800',
  },
  {
    id: 'english',
    title: 'English for Today',
    subtitle: 'English',
    pages: 98,
    numberOffset: 5,
    contents: 5,
    audio: true,
    aspect: 691.2 / 526.267,
    color: '#1d7c47',
    spine: '#1f8a4e',
  },
  {
    id: 'math-bn',
    title: 'প্রাথমিক গণিত',
    subtitle: 'গণিত',
    pages: 122,
    numberOffset: 7,
    contents: 6,
    aspect: 684 / 522,
    color: '#2f6ea8',
    spine: '#3b82c4',
  },
  {
    id: 'math-en',
    title: 'Elementary Mathematics',
    subtitle: 'Math',
    pages: 122,
    numberOffset: 7,
    contents: 6,
    aspect: 684 / 522,
    color: '#6b3f9e',
    spine: '#7a4ab3',
  },
];
