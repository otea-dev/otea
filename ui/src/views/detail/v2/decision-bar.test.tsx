// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../../i18n/i18n.ts';
import { mount, press } from '../../../test-dom.tsx';
import type { ReviewNotice } from '../review-notices.ts';
import { ApproveButton, BarStatus } from './DecisionBar.tsx';

afterEach(() => {
  setLanguage('en');
  document.body.innerHTML = '';
});

const advice: ReviewNotice = {
  key: 'advice',
  id: 'a1',
  kind: 'doubt',
  text: 'Your assistant has a doubt: the glossary still says PSE.',
  detail: [],
};

describe('the decision bar’s status', () => {
  it('says in a short line what is left and counts the notices, which open over the bar', async () => {
    setLanguage('es');
    const { root } = mount(
      <BarStatus
        item="CAM-3"
        unseen={{ n: 5, total: 5 }}
        notes={1}
        notices={[advice, { ...advice, id: 'a2', key: 'carried', text: 'Two more commits enter.' }]}
      />,
    );
    expect(root.querySelector('.iv2-b-text')?.textContent).toBe('5 de 5 sin ver · 1 nota');
    // The whole of it, plainly, on hover and for a screen reader.
    expect(root.querySelector('.iv2-b-line')?.getAttribute('title')).toBe(
      '5 de 5 archivos sin ver, 1 nota sin enviar, 2 avisos',
    );
    const count = root.querySelector<HTMLButtonElement>('.iv2-b-count');
    expect(count?.textContent).toBe('2 avisos');
    expect(root.querySelector('.iv2-b-pop')).toBeNull();
    await press(count);
    expect(root.querySelector('.iv2-b-pop')?.textContent).toContain('the glossary still says PSE');
    expect(count?.getAttribute('aria-expanded')).toBe('true');
    await press(count);
    expect(root.querySelector('.iv2-b-pop')).toBeNull();
  });

  it('says why Aprobar is off, short, and in full for a screen reader', () => {
    const blocked = mount(
      <BarStatus
        item="CAM-3"
        reason="waits for CAM-9, which holds it back"
        unseen={{ n: 3, total: 5 }}
        notices={[]}
      />,
    );
    expect(blocked.root.querySelector('.iv2-b-line')?.getAttribute('data-kind')).toBe('block');
    expect(blocked.root.querySelector('.iv2-b-text')?.textContent).toBe('Waits for CAM-9');
    expect(blocked.root.querySelector('[aria-live]')?.textContent).toBe(
      'waits for CAM-9, which holds it back',
    );
    // What was not seen is no block: nothing of it stands beside the reason.
    expect(blocked.root.querySelector('.iv2-b-segs')).toBeNull();
  });

  it('keeps the sentence of a second press for hover and screen readers, not as a paragraph', () => {
    const said = 'You did not review 3 of 5 files. Press Approve again to approve anyway.';
    const { root } = mount(
      <BarStatus item="CAM-3" unseen={{ n: 3, total: 5 }} said={said} notices={[]} />,
    );
    expect(root.querySelector('.iv2-b-text')?.textContent).toBe('3 of 5 unseen');
    expect(root.querySelector('.iv2-b-line')?.getAttribute('title')).toBe(said);
    expect(root.querySelector('[aria-live]')?.textContent).toBe(said);
  });
});

describe('Aprobar’s question', () => {
  it('carries its question in its own label and is off only when asked to be', () => {
    const asking = mount(<ApproveButton label="Approve without seeing 3?" asking />);
    const button = asking.root.querySelector('button');
    expect(button?.textContent).toBe('Approve without seeing 3?');
    expect(button?.hasAttribute('data-asking')).toBe(true);
    expect(button?.disabled).toBe(false);
    asking.unmount();
    const held = mount(<ApproveButton label="Approve" asking={false} disabled />);
    expect(held.root.querySelector('button')?.disabled).toBe(true);
  });
});

describe('why Aprobar is off, in full', () => {
  it('says every item that holds it, cutting only the clause that explains it', () => {
    const { root } = mount(
      <BarStatus
        item="CRI-1"
        reason="waits for CRI-9, CRI-10 and CRI-11, which hold it back"
        notices={[]}
      />,
    );
    expect(root.querySelector('.iv2-b-text')?.textContent).toBe(
      'Waits for CRI-9, CRI-10 and CRI-11',
    );
    // The whole sentence stays for the hover and a screen reader.
    expect(root.querySelector('[aria-live]')?.textContent).toBe(
      'waits for CRI-9, CRI-10 and CRI-11, which hold it back',
    );
  });

  it('says it the same way in Spanish', () => {
    setLanguage('es');
    const { root } = mount(
      <BarStatus
        item="CRI-1"
        reason="espera a CRI-9, CRI-10 y CRI-11, que lo frenan"
        notices={[]}
      />,
    );
    expect(root.querySelector('.iv2-b-text')?.textContent).toBe('Espera a CRI-9, CRI-10 y CRI-11');
  });

  it('keeps the first sentence of a reason that has no explaining clause', () => {
    const { root } = mount(
      <BarStatus item="CRI-1" reason="CRI-9 has not landed yet. Try again later." notices={[]} />,
    );
    expect(root.querySelector('.iv2-b-text')?.textContent).toBe('CRI-9 has not landed yet');
  });
});

describe('the status while Aprobar asks', () => {
  it('becomes the reason, short, and the whole sentence stays for hover and screen readers', () => {
    setLanguage('es');
    const said = 'No revisaste 1 de 1 archivo y faltan 2 obligatorios. Elige Aprobar otra vez.';
    const { root } = mount(
      <BarStatus
        item="CRI-1"
        unseen={{ n: 1, total: 1 }}
        asking="No revisaste 1 de 1 archivo · faltan 2 obligatorios"
        said={said}
        notices={[]}
      />,
    );
    expect(root.querySelector('.iv2-b-line')?.getAttribute('data-kind')).toBe('asking');
    expect(root.querySelector('.iv2-b-text')?.textContent).toBe(
      'No revisaste 1 de 1 archivo · faltan 2 obligatorios',
    );
    expect(root.querySelector('[aria-live]')?.textContent).toBe(said);
  });
});
