import type { BookCollection, BookGroupMode, Stream } from './types';
import { toNum } from './format';
import { asStream, compareBookNumbersNatural, SPECIAL, STREET } from './records';

/** One line of the dashboard's book breakdown. */
export interface CollectionGroup {
  key: string;
  bookLabel: string;
  date: string;
  responsible: string;
  remarks: string;
  streetNames: string;
  items: BookCollection[];
  amount: number;
}

export interface StreamGroups {
  stream: Stream;
  bookCount: number;
  amount: number;
  groups: CollectionGroup[];
}

/** Adds a note to a list of notes unless it is already there. */
const joinNote = (notes: string, note: string) => (!note || notes.includes(note) ? notes : notes ? `${notes}; ${note}` : note);

/**
 * Groups books by stream, then by member ("type_resp") or by book number and
 * member ("type_book_resp"). Streams without books are left out.
 */
export function groupCollections(books: BookCollection[], mode: BookGroupMode): StreamGroups[] {
  const byMember = mode === 'type_resp';
  return [STREET, SPECIAL].flatMap(stream => {
    const items = books.filter(b => asStream(b.stream) === stream);
    if (!items.length) return [];
    const map = new Map<string, CollectionGroup>();
    for (const item of items) {
      const member = String(item.responsible || '').trim();
      const bookLabel = String(item.bookLabel || '').trim() || 'Book';
      const key = byMember ? member : `${bookLabel.toLowerCase()}||${member.toLowerCase()}`;
      const g = map.get(key) ?? { key, bookLabel, date: '', responsible: member, remarks: '', streetNames: '', items: [], amount: 0 };
      map.set(key, {
        ...g,
        date: g.date || item.date || '',
        remarks: joinNote(g.remarks, item.remarks),
        streetNames: joinNote(g.streetNames, item.streetNames),
        items: [...g.items, item],
        amount: g.amount + toNum(item.amount)
      });
    }
    const memberName = (g: CollectionGroup) => g.responsible || (byMember ? 'Unassigned' : '');
    const groups = Array.from(map.values()).sort((a, b) =>
      (byMember ? 0 : compareBookNumbersNatural(a.bookLabel, b.bookLabel)) || memberName(a).localeCompare(memberName(b)));
    if (byMember) groups.forEach(g => g.items.sort((a, b) => compareBookNumbersNatural(a.bookLabel, b.bookLabel)));
    return [{ stream, bookCount: items.length, amount: items.reduce((s, b) => s + toNum(b.amount), 0), groups }];
  });
}
