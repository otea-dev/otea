// Stands where the canvas asks Otea's server for something: the site has none, and keeps nothing.
// Here a box's picture comes in the file, so the address of an item's file is never asked for.

export const evidenceFileUrl = (_id: number): string => '';

export const postDiagramStyle = (): Promise<never> =>
  Promise.reject(new Error('there is no Otea here'));
