// node tools/moment.mjs [bug]: prints links to a crash halfway, a crash just over, a caught bug, and one that
// no rule sees, for the pictures in the README.
import { Tape, SHOCK } from '../src/market/tape.js';
import { plantBug } from '../src/core/commands.js';
import { BUGS } from './bugs.mjs';

const EVENT_AT = 42_000;

function tapeWith(command) {
  const tape = new Tape(1, [], BUGS);
  growTo(tape, EVENT_AT);
  tape.act(command);
  return tape;
}

function growTo(tape, seq) {
  while (tape.head < seq && tape.grow());
  return tape;
}

const bugId = Number(process.argv[2]) || 1;
console.log('halfway', growTo(tapeWith([SHOCK, 951]), 42_900).link());
console.log('over   ', growTo(tapeWith([SHOCK, 951]), 44_400).link());
console.log('caught ', growTo(tapeWith(plantBug(bugId)), 60_000).link());

const UNSEEN_BUG = 5;
console.log('unseen ', growTo(tapeWith(plantBug(UNSEEN_BUG)), 44_000).link());
