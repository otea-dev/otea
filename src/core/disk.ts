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

// When a project's own data passes this, the person is told once for that project (the guide's
// `space` moment).
export const NOTICE_BYTES = 1024 ** 3;

// A freed file waits in the project's trash this many days, counted as lived, before it is really
// deleted: it can be brought back meanwhile.
export const TRASH_DAYS = 7;

// The days of use a file in the trash has left, by the time it has lived there. Never a date: the
// days only count while Otea looks, so any date could pass with the file still there.
export const trashDaysLeft = (lived: number): number =>
  Math.max(0, Math.ceil((TRASH_DAYS * 86_400_000 - lived) / 86_400_000));

export const moreDays = (days: number): string => `${days} more day${days === 1 ? '' : 's'} of use`;

// What a time would do now: the files that would go to the trash (their items and size), and the
// size of what would go at once, the previews and the copies made to read the files (`previews`;
// both are made again when needed).
export type FreePlan = { items: number; files: number; bytes: number; previews: number };

// What waits in the trash for one item, and the days of use the first of it has left.
export type TrashedItem = {
  id: string;
  title: string;
  files: number;
  bytes: number;
  daysLeft: number;
};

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
  // What has really left the disk so far: the files deleted, and the bytes of those, of previews
  // and of copies; when the last went.
  freed: { files: number; bytes: number; at: string | null };
  // What waits in the trash, still on the disk.
  trash: { files: number; bytes: number; items: TrashedItem[] };
  // Files recorded to be freed that have not reached the trash.
  finishing: number;
};
