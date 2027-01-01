// The options of the otea command that take a value (--as, and those of commands.ts that are no
// flag), for a reader of a running command's words that cannot load the commands: the desktop app
// (desktop/src/cut.ts). value-options.test.ts keeps it exact.
export const VALUE_OPTIONS: ReadonlySet<string> = new Set(
  [
    'as asked attach board branch budget caption change clash collection commit commits constraint',
    'cpu definition description diagram doing drop drop-option effort end-agents evidence field field-file file',
    'from from-message from-note gate harness icon impact item join label lang later-option limit links',
    'log model module motive name new new-topic no-changes note only option option-text orders out',
    'parent part place point port pr prefix project quote ram reason recommend replaces reply reply-to repo',
    'responsive return role run send-back served-by setup shot since size sort state success task',
    'tell template test timeout title to topic topic-name ttl turn type way why withdraw',
  ]
    .join(' ')
    .split(' '),
);
