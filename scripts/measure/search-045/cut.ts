// Cuts e5-small's vocabulary to what Spanish and English text uses: the rows of its word embedding
// table and the entries of its tokenizer.json, with the token ids renumbered alike. Only data is
// read and written; no code of the model's is loaded.
//   node cut.ts --from <models>/e5-small --to <models>/e5-small-es-en [--keep n]
// Kept: the 4 special tokens, every single character of Latin text, digits, punctuation and
// symbols (so no Spanish or English word is ever unknown), and every longer piece written with the
// letters of Spanish and English (--keep: only the n best scored ones).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    from: { type: 'string' },
    to: { type: 'string' },
    keep: { type: 'string', default: 'Infinity' },
  },
});
const from = values.from ?? '';
const to = values.to ?? '';
const keep = Number(values.keep);

const source = JSON.parse(readFileSync(join(from, 'tokenizer.json'), 'utf8'));
const vocab = source.model.vocab as [string, number][];

const SPECIAL = 4;
const OURS = /^▁?[A-Za-z0-9áéíóúüñÁÉÍÓÚÜÑ\p{P}\p{S}\p{N}]*$/u;
const SINGLE = /^▁?[\p{Script=Latin}\p{P}\p{S}\p{N}]?$/u;

const kept = new Set<number>();
for (let id = 0; id < SPECIAL; id++) kept.add(id);
const longer: number[] = [];
vocab.forEach(([piece], id) => {
  if (id < SPECIAL) return;
  if (SINGLE.test(piece)) kept.add(id);
  else if (OURS.test(piece)) longer.push(id);
});
const singles = kept.size - SPECIAL;
longer.sort((a, b) => (vocab[b]?.[1] ?? 0) - (vocab[a]?.[1] ?? 0) || a - b);
for (const id of longer.slice(0, keep)) kept.add(id);
// The old ids, in order: the new id of each is its place.
const ids = [...kept].sort((a, b) => a - b);

// The protobuf fields of a message, as they stand.
type Field = { no: number; wire: number; value: bigint; bytes: Buffer };

function read(buffer: Buffer): Field[] {
  let at = 0;
  const varint = (): bigint => {
    let value = 0n;
    for (let shift = 0n; ; shift += 7n) {
      const byte = buffer[at++] as number;
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) return value;
    }
  };
  const fields: Field[] = [];
  while (at < buffer.length) {
    const tag = Number(varint());
    const field: Field = { no: tag >> 3, wire: tag & 7, value: 0n, bytes: Buffer.alloc(0) };
    if (field.wire === 0) field.value = varint();
    else {
      const length = field.wire === 2 ? Number(varint()) : field.wire === 5 ? 4 : 8;
      field.bytes = buffer.subarray(at, at + length);
      at += length;
    }
    fields.push(field);
  }
  return fields;
}

const number = (value: bigint) => {
  const out: number[] = [];
  let left = value;
  do {
    const byte = Number(left & 127n);
    left >>= 7n;
    out.push(left > 0n ? byte | 128 : byte);
  } while (left > 0n);
  return Buffer.from(out);
};

const write = (fields: Field[]) =>
  Buffer.concat(
    fields.flatMap((f) => {
      const tag = number(BigInt((f.no << 3) | f.wire));
      if (f.wire === 0) return [tag, number(f.value)];
      if (f.wire === 2) return [tag, number(BigInt(f.bytes.length)), f.bytes];
      return [tag, f.bytes];
    }),
  );

// GraphProto is field 7 of the model, an initializer is field 5 of the graph; of a TensorProto,
// 1 is dims, 8 the name and 9 raw_data.
let tables = 0;
function cutTensor(tensor: Buffer): Buffer {
  const fields = read(tensor);
  const dimFields = fields.filter((f) => f.no === 1);
  const dims = dimFields.flatMap((f) => {
    if (f.wire === 0) return [Number(f.value)];
    // Packed: varints one after the other.
    const out: number[] = [];
    let value = 0;
    let scale = 1;
    for (const byte of f.bytes) {
      value += (byte & 127) * scale;
      if (byte < 128) {
        out.push(value);
        value = 0;
        scale = 1;
      } else scale *= 128;
    }
    return out;
  });
  // The table has a row per token of the vocabulary, and a few past it (the mask).
  const name = fields.find((f) => f.no === 8)?.bytes.toString();
  if (!name?.includes('word_embeddings')) return tensor;
  if ((dims[0] ?? 0) < vocab.length) return tensor;
  const raw = fields.find((f) => f.no === 9);
  if (!raw) throw new Error('the embedding table has no raw data');
  const row = raw.bytes.length / (dims[0] as number);
  if (!Number.isInteger(row)) throw new Error(`rows of ${row} bytes`);
  tables++;
  const cut = Buffer.concat(ids.map((id) => raw.bytes.subarray(id * row, (id + 1) * row)));
  const shape: Field[] = [ids.length, ...dims.slice(1)].map((d) => ({
    no: 1,
    wire: 0,
    value: BigInt(d),
    bytes: Buffer.alloc(0),
  }));
  raw.bytes = cut;
  return write([...shape, ...fields.filter((f) => f.no !== 1)]);
}

// The weights go to a file of their own, which the runtime reads straight into place: inside the
// model they are held two more times while the session is built. Of a TensorProto, 13 is
// external_data (pairs of 1 key and 2 value) and 14 data_location (1: external).
const DATA = 'model.data';
const weights: Buffer[] = [];
let offset = 0;
const text = (no: number, value: string): Field => ({
  no,
  wire: 2,
  value: 0n,
  bytes: Buffer.from(value),
});
function outside(tensor: Buffer): Buffer {
  const fields = read(tensor);
  const raw = fields.find((f) => f.no === 9);
  if (!raw || raw.bytes.length < 1024) return tensor;
  const where = { location: DATA, offset: String(offset), length: String(raw.bytes.length) };
  const pairs = Object.entries(where).map(
    ([key, value]): Field => ({
      no: 13,
      wire: 2,
      value: 0n,
      bytes: write([text(1, key), text(2, value)]),
    }),
  );
  // Each tensor starts on a boundary of 64 bytes.
  const padding = (64 - (raw.bytes.length % 64)) % 64;
  weights.push(raw.bytes, Buffer.alloc(padding));
  offset += raw.bytes.length + padding;
  return write([
    ...fields.filter((f) => f.no !== 9),
    ...pairs,
    { no: 14, wire: 0, value: 1n, bytes: Buffer.alloc(0) },
  ]);
}

const model = read(readFileSync(join(from, 'model.onnx')));
for (const field of model)
  if (field.no === 7) {
    const graph = read(field.bytes);
    for (const inner of graph) if (inner.no === 5) inner.bytes = outside(cutTensor(inner.bytes));
    field.bytes = write(graph);
  }
if (tables !== 1) throw new Error(`${tables} tables of ${vocab.length} rows`);

mkdirSync(to, { recursive: true });
const files = {
  'model.onnx': write(model),
  [DATA]: Buffer.concat(weights),
  'tokenizer.json': Buffer.from(
    JSON.stringify({
      model: { type: 'Unigram', unk_id: 3, vocab: ids.map((id) => vocab[id]) },
    }),
  ),
};
for (const [name, bytes] of Object.entries(files)) {
  writeFileSync(join(to, name), bytes);
  console.log(name, bytes.length, createHash('sha256').update(bytes).digest('hex'));
}
console.log(`${ids.length} tokens of ${vocab.length} (${singles} single characters)`);
