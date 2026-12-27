/**
 * After someone who joined in the shop submits an order, the phone logs them out, so the next person
 * who picks it up (a shared phone at a shop) cannot open that account. Only the login on this phone
 * ends; the account, the order and everything on other devices stay as they were. The next visit
 * remembers the name and number, so they only type the password.
 *
 * Customers shopping online are on their own phone and stay logged in, so shop replies reach them.
 */
export const autoLogout = { seconds: 12, idleChatSeconds: 180 };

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

let cash = false;

/** A customer paying cash in the shop stays logged in until the shop confirms the money. */
export const setCashWaiting = (on: boolean): void => {
  cash = on;
};
export const cashWaiting = (): boolean => cash;
