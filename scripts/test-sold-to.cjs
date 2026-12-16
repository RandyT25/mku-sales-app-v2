// Run from the repo root: node scripts/test-sold-to.cjs
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const src=fs.readFileSync('lib/app-core.js','utf8'),ctx={};vm.createContext(ctx);
vm.runInContext(fs.readFileSync('data/products.js','utf8').replace('const PRODUCTS','var PRODUCTS'),ctx);
vm.runInContext(src.slice(src.indexOf('const _catalogMatchCache'),src.indexOf('// "Sold To" (Pricelist')),ctx);
for(const [n,want] of [['Masterista Original Matcha 800Gr','Original Matcha 800g'],['BALIAN Glass Still (330 ml x 20)','Balian Glass Still 330ml (Crate)'],['BALIAN Glass Still (750 ml x 6)','Balian Glass Still 750ml (Carton)'],['BALIAN Crate Still 330 ml (Deposit)',null],['RICH CRÈME ND 08 1000G POUCH','Rich Creme ND 08 1000g'],['Javanese Jasmine Tea @50TB/Box','Javanese Jasmine (50tb)'],['Cocofreo Soft Ice Cream Original Matcha 1000 Gr',null],['Allana Tenderloin Whole',null]])
  assert.strictEqual(ctx._findCatalogMatch(n)?.name ?? null, want, n);
const dd=fs.readFileSync('lib/dashboard-data.js','utf8');
vm.runInContext(dd.slice(dd.indexOf('const _splitLines'),dd.indexOf('function _attachProducts')),ctx);
const split=vm.runInContext(`_splitLines([{name:'BALIAN Crate Still 330 ml (Deposit)'},{name:'Gold Box Extra Butter MP341 250gr - Sample'},{name:'BALIAN Glass Still (330 ml x 20)'}])`,ctx);
assert.strictEqual(split.products.map(l=>l.name).join(),'BALIAN Glass Still (330 ml x 20)');
assert.strictEqual(split.samples.map(l=>l.name).join(),'Gold Box Extra Butter MP341 250gr - Sample');
console.log('ok');
