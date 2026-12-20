import { seams } from '../app/landing.ts';

// The entry the landing's tests start as a real process (`otea land` with a seam): it arms the one seam
// of the landing from OTEA_LAND_CRASH (end the process at that step, as a kill would) and then runs the
// command as main.ts does. Nothing of the product imports this file, and the package does not build it:
// the command a person runs has no such seam (src/cli/landing-seams.test.ts).
const at = process.env.OTEA_LAND_CRASH;
if (at !== undefined && at !== '') {
  seams.at = (step) => {
    if (step === at) process.exit(97);
  };
}

await import('./main.ts');
