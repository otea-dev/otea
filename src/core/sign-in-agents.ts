// What Otea's own programs say they are when they sign in on this computer's server: the desktop
// app, and an `otea` command.
export const APP_AGENT = 'OteaApp';
export const COMMAND_AGENT = 'OteaCommand';

// What a sign-in link was made for. The list of signed-in browsers takes the kind from here, never
// from what the caller says of itself: a browser's link, a command's, or the desktop app's, with
// which build of it (`instance`).
export type SignInUse = { as: 'browser' } | { as: 'command' } | { as: 'app'; instance: string };
