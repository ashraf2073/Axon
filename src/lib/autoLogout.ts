/**
 * After someone who joined in the shop orders, and the shop has confirmed the payment and the receipt
 * is saved, the phone logs them out, so the next person
 * who picks it up (a shared phone at a shop) cannot open that account. Only the login on this phone
 * ends; the account, the order and everything on other devices stay as they were. The next visit
 * remembers the name and number, so they only type the password.
 *
 * Customers shopping online are on their own phone and stay logged in, so shop replies reach them.
 */
export const autoLogout = { seconds: 60, idleChatSeconds: 180 };

let holds = 0;

/** While the person is in a chat, the countdown waits. Call the returned function to let it go on. */
export function holdAutoLogout(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
  };
}

export const autoLogoutHeld = (): boolean => holds > 0;
