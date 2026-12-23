import { cw } from '../words-code.ts';

// What a colour, a sign or a strike says to the eye, said to a screen reader. Never part of what is
// copied or selected.
export function Said({ what }: { what: 'added' | 'removed' | 'before' | 'now' }) {
  return <span className="visually-hidden">{`${cw(`said.${what}`)}: `}</span>;
}
