// An id for a made-up process of a test's table, where it stands beside real ones (the test's own, a
// child it started, one that ended): no system hands it out, being above Linux's largest pid_max
// (4194304) and macOS's 99998, and within the 32 bits of Windows.
export const madeUpPid = (id: number): number => 2_000_000_000 + id;
