// Refs that act once, when what they are on is put on the page. A function written in place is a new
// one at each render, and React calls it again: a name being typed was selected again, and the next
// key wiped it.

export const selectOnce = (field: HTMLInputElement | null): void => {
  field?.focus();
  field?.select();
};

export const focusOnce = (control: HTMLElement | null): void => {
  control?.focus({ preventScroll: true });
};
