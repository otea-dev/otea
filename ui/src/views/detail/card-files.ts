import { createContext } from 'react';

// Whether the files of this round are in the Responsive card (a Width Lens report of this round, whose
// captures are the card's and not the item's own list): where it is true, the phone's page does not say
// that the round has no files. Provided by the phone's item page.
export const CardFiles = createContext(false);
