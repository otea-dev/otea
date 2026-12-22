// Disk space, as the server, the command line and the desk read it (app/disk.ts does the work).
// Otea frees nothing on its own unless the person chose a time; what goes is the heavy files of
// items closed that long ago, and the record of each stays.

// The times the person may choose; 'never' is the default.
export const FREE_AFTER_DAYS = [30, 90, 180] as const;
export type FreeAfterDays = (typeof FREE_AFTER_DAYS)[number];
export type FreeAfter = FreeAfterDays | 'never';

export const isFreeAfter = (value: unknown): value is FreeAfter =>
  value === 'never' || (FREE_AFTER_DAYS as readonly unknown[]).includes(value);

// A text file (a log, a diff, a diagram) or a document from this size on is a large file.
export const HEAVY_BYTES = 256 * 1024;

// Captures, videos and sound are heavy at any size; anything else when it is large. What is under
// that is the text the record keeps.
export const isHeavy = (kind: string, size: number): boolean =>
  kind === 'image' || kind === 'video' || kind === 'audio' || size >= HEAVY_BYTES;

// When Otea's data passes this, the person is told once (the guide's `space` moment).
export const NOTICE_BYTES = 1024 ** 3;

export type FreePlan = { items: number; files: number; bytes: number };

// What the desk and `otea space` show of one project. Every size is measured (app/disk-size.ts).
export type DiskView = {
  // False where Otea does not free anything: a project whose data is inside its repository.
  available: boolean;
  // This project's data folder, and the whole Otea home.
  bytes: number;
  total: number;
  after: FreeAfter;
  // What choosing each time would free now.
  plans: Record<FreeAfterDays, FreePlan>;
  // What was freed so far, and when the last file went.
  freed: { files: number; bytes: number; at: string | null };
  // Files recorded to be freed whose delete has not finished.
  finishing: number;
};
