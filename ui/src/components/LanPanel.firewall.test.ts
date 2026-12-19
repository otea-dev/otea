import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { FirewallNote } from './LanPanel.tsx';

afterEach(() => setLanguage('en'));

const note = (firewall: { port: number; ufw: boolean; firewalld: boolean }) =>
  renderToStaticMarkup(createElement(FirewallNote, { firewall }));

describe('the firewall note beside the pairing QR', () => {
  it('says «may», names the real port, and gives the command to copy for both firewalls', () => {
    const html = note({ port: 4721, ufw: false, firewalld: false });
    expect(html).toContain('may be blocking port 4721');
    expect(html).toContain('sudo ufw allow 4721/tcp');
    expect(html).toContain('sudo firewall-cmd --add-port=4721/tcp --permanent');
    expect(html).toContain('A guest network, or one that keeps devices apart');
    expect(html).not.toContain('is on here');
    expect(html).not.toContain('4400');
  });

  it('gives only the firewall it is certain is on here, and says so', () => {
    const html = note({ port: 4400, ufw: true, firewalld: false });
    expect(html).toContain('ufw is on here');
    expect(html).toContain('sudo ufw allow 4400/tcp');
    expect(html).not.toContain('firewall-cmd');
  });

  it('says it in Spanish', () => {
    setLanguage('es');
    const html = note({ port: 4400, ufw: false, firewalld: false });
    expect(html).toContain('puede estar bloqueando el puerto 4400');
    expect(html).toContain('red de invitados');
  });
});
