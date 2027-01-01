// The two tokenizers the candidate models ask for, read from their tokenizer.json (data only, no
// code of theirs is loaded): SentencePiece unigram (e5, MiniLM) and byte-level BPE (granite).

export type Encode = (text: string, most: number) => number[];

type Json = {
  model: {
    type: string;
    vocab: [string, number][] | Record<string, number>;
    unk_id?: number;
    merges?: ([string, string] | string)[];
  };
};

// Viterbi over the vocabulary's scores, word by word. The Precompiled charsmap of the original is
// taken as NFKC, which is what it does to Spanish and English text.
function unigram(json: Json): Encode {
  const vocab = new Map<string, [number, number]>();
  let longest = 1;
  let lowest = 0;
  (json.model.vocab as [string, number][]).forEach(([piece, score], id) => {
    if (id < 4) return; // <s> <pad> </s> <unk>
    vocab.set(piece, [id, score]);
    longest = Math.max(longest, piece.length);
    lowest = Math.min(lowest, score);
  });
  const unk = json.model.unk_id ?? 3;
  const unkScore = lowest - 10;
  const word = (text: string): number[] => {
    const chars = [...text];
    const best: { score: number; from: number; id: number }[] = [{ score: 0, from: 0, id: -1 }];
    for (let end = 1; end <= chars.length; end++) {
      let top = { score: -Infinity, from: end - 1, id: unk };
      for (let from = end - 1; from >= 0 && end - from <= longest; from--) {
        const found = vocab.get(chars.slice(from, end).join(''));
        const prior = best[from]?.score ?? -Infinity;
        if (found && prior + found[1] > top.score)
          top = { score: prior + found[1], from, id: found[0] };
      }
      const alone = (best[end - 1]?.score ?? 0) + unkScore;
      if (alone > top.score) top = { score: alone, from: end - 1, id: unk };
      best.push(top);
    }
    const out: number[] = [];
    for (let at = chars.length; at > 0; at = best[at]?.from ?? 0) {
      const id = best[at]?.id ?? unk;
      if (!(id === unk && out.at(-1) === unk)) out.push(id);
    }
    return out.reverse();
  };
  return (text, most) => {
    const ids = [0];
    for (const each of text.normalize('NFKC').split(/\s+/u)) {
      if (each === '') continue;
      ids.push(...word(`▁${each}`));
      if (ids.length >= most - 1) break;
    }
    return [...ids.slice(0, most - 1), 2];
  };
}

// GPT-2's table: each byte as a printable character.
function byteChars(): string[] {
  const printable = (b: number) =>
    (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || (b >= 174 && b <= 255);
  let extra = 0;
  return Array.from({ length: 256 }, (_, b) =>
    String.fromCodePoint(printable(b) ? b : 256 + extra++),
  );
}

const SPLIT =
  /[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+(?:'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD])?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?:'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD])?|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu;

function bpe(json: Json): Encode {
  const vocab = new Map(Object.entries(json.model.vocab as Record<string, number>));
  const ranks = new Map<string, number>();
  (json.model.merges ?? []).forEach((merge, rank) => {
    ranks.set(typeof merge === 'string' ? merge : merge.join(' '), rank);
  });
  const bytes = byteChars();
  const encoder = new TextEncoder();
  const start = 179934;
  const end = 179938;
  const done = new Map<string, number[]>();
  const piece = (token: string): number[] => {
    const kept = done.get(token);
    if (kept) return kept;
    const whole = vocab.get(token); // ignore_merges: a token in the vocabulary is used as it is.
    let parts = [...token];
    while (whole === undefined && parts.length > 1) {
      let at = -1;
      let lowest = Infinity;
      for (let i = 0; i < parts.length - 1; i++) {
        const rank = ranks.get(`${parts[i]} ${parts[i + 1]}`);
        if (rank !== undefined && rank < lowest) {
          lowest = rank;
          at = i;
        }
      }
      if (at < 0) break;
      parts.splice(at, 2, `${parts[at]}${parts[at + 1]}`);
    }
    if (whole !== undefined) parts = [token];
    const ids = parts.flatMap((part) => vocab.get(part) ?? []);
    done.set(token, ids);
    return ids;
  };
  return (text, most) => {
    const ids = [start];
    for (const [match] of text.matchAll(SPLIT)) {
      ids.push(...piece(Array.from(encoder.encode(match), (b) => bytes[b]).join('')));
      if (ids.length >= most - 1) break;
    }
    return [...ids.slice(0, most - 1), end];
  };
}

export function tokenizer(json: unknown): Encode {
  const read = json as Json;
  if (read.model.type === 'Unigram') return unigram(read);
  if (read.model.type === 'BPE') return bpe(read);
  throw new Error(`unknown tokenizer ${read.model.type}`);
}
