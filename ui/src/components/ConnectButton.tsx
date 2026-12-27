import type { MouseEvent } from 'react';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { assistantStarts, type Starter } from '../listening.ts';

// The way to connect an agent where nobody is connected: the «No agent connected» card, and the
// notice of the boards nobody works while it stands for the card. Where the assistant starts them,
// by hand is the second choice.
export function ConnectButton({ starter, onConnect }: { starter: Starter; onConnect: () => void }) {
  const second = assistantStarts(starter);
  return (
    <Button
      variant={second ? 'text' : 'quiet'}
      // Also on a row that opens something: the tap is the button's alone.
      onClick={(event: MouseEvent) => {
        event.stopPropagation();
        onConnect();
      }}
    >
      {second ? null : <Icon name="plus" />}
      {t(second ? 'connect.byHand' : 'toca.connect')}
    </Button>
  );
}
