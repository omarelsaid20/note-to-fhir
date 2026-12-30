import type { NotSaved } from '@/lib/fhir/drafts';
import { splitNote } from '@/lib/review/highlight';
import type { ReviewItem } from '@/lib/review/state';

interface Props {
  note: string;
  items: ReviewItem[];
  notSaved: NotSaved[];
  activeId: string | undefined;
}

/** The note, with each quote linked to its card. */
export function NotePanel({ note, items, notSaved, activeId }: Props) {
  const pieces = splitNote(note, items.map(({ draft: { id, source } }) => ({ id, start: source.start, end: source.end })));
  return (
    <section className="note" aria-label="Note">
      <h2>Note</h2>
      <p className="note-text">
        {pieces.map(({ text, ids }, i) =>
          ids[0] ? (
            <a key={i} href={`#${ids[0]}`} data-active={(activeId && ids.includes(activeId)) || undefined}>
              {text}
            </a>
          ) : (
            text
          ),
        )}
      </p>
      {notSaved.length > 0 && (
        <>
          <h2>Noticed but not used</h2>
          <ul>
            {notSaved.map(({ name, reason, source }, i) => (
              <li key={i}>
                <strong>{name}</strong>
                {source && <q>{source.text}</q>}
                <span>{reason}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
