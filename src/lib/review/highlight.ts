export interface Span {
  id: string;
  start: number;
  end: number;
}

/** Cuts the note into pieces, each with the ids of the drafts that quote it. */
export function splitNote(note: string, spans: Span[]): { text: string; ids: string[] }[] {
  const cuts = [...new Set([0, note.length, ...spans.flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b);
  return cuts.slice(0, -1).map((start, i) => {
    const end = cuts[i + 1]!;
    return { text: note.slice(start, end), ids: spans.filter((s) => s.start <= start && s.end >= end).map((s) => s.id) };
  });
}
