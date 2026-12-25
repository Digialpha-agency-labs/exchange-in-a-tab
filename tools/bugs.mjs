// Finds the planted bugs: every file in src/bugs/ is one, nothing has to be registered.
import { readdirSync, readFileSync } from 'node:fs';

const folder = new URL('../src/bugs/', import.meta.url);

export async function loadBugs() {
  const files = readdirSync(folder).filter((name) => name.endsWith('.js'));
  const found = await Promise.all(files.map(async (file) => {
    const address = new URL(file, folder);
    const { default: bug } = await import(address);
    return { file, bug, source: readFileSync(address, 'utf8') };
  }));
  found.sort((one, other) => one.bug.id - other.bug.id);
  found.forEach(({ file, bug }, index) => {
    if (!Number.isInteger(bug.id) || bug.id < 1) throw new Error(`${file}: id has to be 1, 2, 3 and so on`);
    if (bug.id === found[index - 1]?.bug.id) throw new Error(`${file}: another bug already has id ${bug.id}`);
  });
  return found;
}

export const BUGS = (await loadBugs()).map(({ bug }) => bug);
