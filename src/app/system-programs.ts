// The system's own programs that tell what runs: asked by name today, through the caller's PATH.
export const powershellProgram = (): string => 'powershell.exe';
export const psProgram = (): string | undefined => 'ps';
