// The toolkit reformats paragraphs into points; no word may be lost doing it.
const fs = require('fs'), assert = require('assert');
const src = fs.readFileSync(__dirname + '/../lib/app-core.js', 'utf8');
const tkPoints = eval('(' + src.match(/function tkPoints\(text\) \{[\s\S]*?\n\}/)[0] + ')');
eval(fs.readFileSync(__dirname + '/../data/toolkit.js', 'utf8'));
const words = s => s.replace(/<[^>]*>/g, ' ').replace(/[•✔—:]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
const texts = [...TOOLKIT.faq.map(f => f.answer), ...TOOLKIT.modules.flatMap(m => m.sections.map(s => s.content))]
  .flatMap(t => [t.en, t.id]);
texts.forEach(t => assert.strictEqual(words(tkPoints(t)), words(t)));
assert.ok(!tkPoints('Use both — different products.').includes('<b>'));
assert.ok(tkPoints('MS 4/5 — Entry Wagyu.').includes('<b>MS 4/5</b>'));
console.log('toolkit points ok:', texts.length, 'texts');
