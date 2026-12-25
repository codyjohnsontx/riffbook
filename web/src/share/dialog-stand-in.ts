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

const refused = new WeakSet<HTMLElement>();

/**
 * Escape on an open dialog, as Chromium does it. With closedby="none" nothing
 * happens. Otherwise the browser asks with a cancel event, and closes the dialog
 * unless that is refused. It can be refused once: the next Escape closes the
 * dialog whatever the page says.
 */
export function pressEscape(dialog: HTMLElement) {
  if (dialog.getAttribute('closedby') === 'none') {
    return;
  }
  if (dialog.dispatchEvent(new Event('cancel', { cancelable: !refused.has(dialog) }))) {
    (dialog as HTMLDialogElement).close();
  } else {
    refused.add(dialog);
  }
}
