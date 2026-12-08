// What every scene's page says around its stage (the headline, the beats, the stills, the controls).
// One line the page says while the scene is at these steps, in the order they are played.
export type Beat = { text: string; steps: string[] };

export type SceneCopy = {
  title: string;
  lede: string;
  beats: Beat[];
  // what the stills of reduced motion say (a still per key frame, in order)
  stills: string[];
  hint: string;
  // the same hint on a touch screen, where there is no cursor to click with: it says tap, and what the film does alone
  hintTouch: string;
  note: string;
  replay: string;
  // the control that stops the film and lets it go on (WCAG 2.2.2): what it says in each state
  pause: string;
  resume: string;
  frame: string; // the accessible name of the picture of the desk
  stepsLabel: string;
  // What a phone's form of the scene says differently (the app's phone layout, not the desk): the controls are the app's
  // own, not «the desk's», and the picture is a phone. Only the words that name the desk change.
  phone?: { hint: string; hintTouch: string; frame: string };
};
