// node tools/build.mjs: puts src/ into index.html (English) and fa.html (Persian), one file each.
//
// No bundler: the modules are pasted one after the other into one scope. That works because no two of them
// use the same name at the top level, and this script stops if they ever do. Planted bugs get a scope of
// their own, so whoever writes one can use any name.
import { readFileSync, writeFileSync } from 'node:fs';
import { loadBugs } from './bugs.mjs';
import { opening } from './opening.mjs';

const ENGINE = [
  'core/rules', 'core/commands', 'core/book', 'core/audit', 'core/fingerprint', 'core/exchange',
  'second/second', 'second/compare', 'market/crowd', 'market/tape', 'market/host',
];
const PAGE = ['page/figures', 'page/picture', 'page/page'];
const PAGES = [['en', 'index.html'], ['fa', 'fa.html']];

const readSource = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

const withoutModules = (code) => code
  .replace(/^import [^;]*;\n/gm, '')
  .replace(/^export default /gm, 'return ')
  .replace(/^export /gm, '');

function joinModules(names) {
  const ownerOf = new Map();
  return names.map((name) => {
    const code = withoutModules(readSource(name + '.js'));
    for (const [, word] of code.matchAll(/^(?:const|let|class|function\*?) (\w+)/gm)) {
      if (ownerOf.has(word)) throw new Error(`${word} is declared in ${ownerOf.get(word)} and in ${name}`);
      ownerOf.set(word, name);
    }
    return code;
  }).join('\n');
}

const escaped = (text) => text
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function bugButton({ bug }, language) {
  const { title, effect } = bug[language] ?? bug.en; // a bug without Persian texts shows its English ones
  const label = `<b>${escaped(title)}</b><span>${escaped(effect)}</span>`;
  return `          <button data-bug="${bug.id}">${label}</button>`;
}

function stopIfItLoadsAnything(html) {
  const loads = [
    /src="(?:https?:)?\/\//,
    /<link rel="(?!canonical|alternate)/,
    /href="https?:\/\/(?!digialpha\.agency|digialpha-agency-labs\.github\.io)/,
    /\bfetch\(|XMLHttp|@import|url\(/,
  ];
  if (loads.some((pattern) => pattern.test(html))) throw new Error('the page must not load anything');
}

const bugs = await loadBugs();
const bugCode = bugs.map(({ source }) => `(() => {\n${withoutModules(source)}})(),\n`).join('');
const engine = `"use strict";\n${joinModules(ENGINE)}\nconst BUGS = [\n${bugCode}];\n`;
new Function(engine); // throws if it does not even parse
if (/<\/script/i.test(engine)) throw new Error('closing tag inside the engine');

const pageCode = joinModules(PAGE);
const first = JSON.stringify(await opening());

for (const [language, file] of PAGES) {
  const wordsFile = readSource(`page/${language}.js`);
  const { page: texts } = await import(`../src/page/${language}.js`);
  const words = withoutModules(wordsFile.split('// ---- in the page ----\n')[1]);
  const blanks = { ...texts, bugButtons: bugs.map((bug) => bugButton(bug, language)).join('\n') };

  const fillBlank = (_, name) => {
    if (!(name in blanks)) throw new Error(`${language}: no text for ${name}`);
    return blanks[name];
  };
  const script = `(() => {\nconst FIRST = ${first};\n${words}\n${pageCode}\n})();`;
  new Function(script);
  const html = readSource('page/page.html')
    .replace(/\{\{(\w+)\}\}/g, fillBlank)
    .replace('/*CSS*/', () => readSource('page/style.css'))
    .replace('/*ENGINE*/', () => engine)
    .replace('/*PAGE*/', () => script);
  stopIfItLoadsAnything(html);
  writeFileSync(new URL('../' + file, import.meta.url), html);
}
process.exit(0); // the host keeps a timer
