// The sign-in page: enter with a passkey or, with a setup code, register one. The address stays,
// so a reload after getting in shows what was asked for.

import { register, signIn, supported, UNSUPPORTED, whyNot } from './passkey.js';

const enter = document.getElementById('enter');
const problem = document.getElementById('problem');
const setup = document.getElementById('setup');
const code = document.getElementById('code');
const buttons = [enter, setup.querySelector('button')];

async function getIn(how) {
  problem.textContent = '';
  for (const button of buttons) button.disabled = true;
  try {
    await how();
    location.reload();
  } catch (error) {
    problem.textContent = whyNot(error);
    for (const button of buttons) button.disabled = false;
  }
}

enter.addEventListener('click', () => getIn(signIn));

setup.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!code.value.trim()) {
    problem.textContent = 'Pega el código.';
    code.focus();
    return;
  }
  getIn(() => register('setup', { code: code.value }));
});

if (!supported()) {
  problem.textContent = UNSUPPORTED;
  enter.hidden = true;
  document.getElementById('first').hidden = true;
}
