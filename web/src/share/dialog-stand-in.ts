// For tests. jsdom has the dialog element but not the methods that open and
// close it, so these stand in for the parts of a browser the Share dialog
// relies on: opening puts the focus on the first key, closing puts it back
// where it was, and Escape asks before it closes.
let focusBefore: Element | null = null;

export function standInForDialogs() {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    focusBefore = document.activeElement;
    this.setAttribute('open', '');
    this.querySelector('button')?.focus();
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    if (focusBefore instanceof HTMLElement) {
      focusBefore.focus();
    }
    this.dispatchEvent(new Event('close'));
  };
}

/** Escape on an open dialog: the browser asks with a cancel event, and closes the dialog unless that is refused. */
export function pressEscape(dialog: HTMLElement) {
  if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) {
    (dialog as HTMLDialogElement).close();
  }
}
