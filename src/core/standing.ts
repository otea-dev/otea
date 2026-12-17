// What a deleted project is, said from the flags the server gives it: ONE function for the terminal's
// list, the agents' refusal, the desk's kept list and the page of a project that was just deleted, so
// no surface promises what another denies. «Kept» (it can come back) is returned only when told so
// (`kept: true`) and no flag says otherwise: it is never a fallback.
//
//   kept       it can come back; its days run
//   finishing  deleted for good, its folder still to go (another program holds it)
//   blocked    kept, but a restore would refuse: `two` folders hold its data, a `live` project has its
//              id, or the folder of the trash is `unreadable` (no manifest Otea can read) or a `link`
//   nothing    nothing is kept: its data folder is gone, or it was deleted for good
export type StandingInput = {
  kept?: boolean | undefined;
  finishing?: boolean | undefined;
  alsoLive?: boolean | undefined;
  unreadable?: boolean | undefined;
  linked?: boolean | undefined;
  conflict?: { home: string; trash: string } | undefined;
  dataMissing?: boolean | undefined;
  // Its folder has not moved into the trash yet: it still counts its days and can come back.
  folderHeld?: boolean | undefined;
};

export type Standing = {
  kind: 'kept' | 'finishing' | 'blocked' | 'nothing';
  why?: 'two' | 'live' | 'unreadable' | 'link';
  // «Recuperar» may be offered: a restore would go through.
  recover: boolean;
  // «Borrar ahora» may be offered.
  purge: boolean;
  // Days are said of it: only a kept project's days run.
  days: boolean;
};

export function standingOf(input: StandingInput): Standing {
  if (input.finishing) return { kind: 'finishing', recover: false, purge: false, days: false };
  if (input.unreadable) {
    return {
      kind: 'blocked',
      why: input.linked ? 'link' : 'unreadable',
      recover: false,
      purge: false,
      days: false,
    };
  }
  if (input.alsoLive)
    return { kind: 'blocked', why: 'live', recover: false, purge: false, days: false };
  if (input.conflict)
    return { kind: 'blocked', why: 'two', recover: false, purge: true, days: false };
  if (input.dataMissing) return { kind: 'nothing', recover: false, purge: true, days: false };
  if (input.kept === true) return { kind: 'kept', recover: true, purge: true, days: true };
  return { kind: 'nothing', recover: false, purge: false, days: false };
}
