// Whether a command a harness asks about may run without asking the person: only when the whole of it
// is one plain call of one of the commands the session was given (Otea's own command line). It is
// read by bash or PowerShell, which Otea does not choose, so anything either of them could read as
// more than one call, a redirection, an expression or a value of the environment (which would go out
// without the person seeing it) is refused: a no here only means the person is asked.

// Anywhere, quoted or not: separators, redirections, substitutions, line ends and `%NAME%`. A
// backslash before a quote and curly quotes are read differently by the two shells, so the quoting
// cannot be followed.
const NEVER = /[;&|<>`\r\n\0]|\$\(|\$\{|\\["']|[\u2018-\u201f]|%[^%]+%/;

export function isPlainCall(command: string, allowed: readonly string[]): boolean {
  const line = command.trim();
  if (NEVER.test(line)) return false;
  let quote = '';
  for (const char of line) {
    // Both shells read a name after `$` everywhere but between single quotes.
    if (char === '$' && quote !== "'") return false;
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    // Outside quotes PowerShell runs what is between parentheses, both group with braces, and
    // PowerShell reads `@env:NAME` as the values of that variable.
    else if ('(){}@'.includes(char)) return false;
  }
  if (quote) return false;
  return allowed.some((each) => each !== '' && (line === each || line.startsWith(`${each} `)));
}
