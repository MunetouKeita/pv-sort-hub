// core.js と pvsort.js を hub.template.html に埋め込んで index.html を作る
// 使い方: node build.js
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const read = f => fs.readFileSync(path.join(dir, f), 'utf8');
const strip = s => s.replace(/^\s*\/\*[\s\S]*?\*\/\s*/, '')
  .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//')).join('\n');

const core = strip(read('core.js'));
const bookmarklet = strip(read('pvsort.js')).replace('__CORE__', () => core);
const html = read('hub.template.html')
  .replace('__CORE__', () => core)
  .replace('__SRC__', () => JSON.stringify(bookmarklet).replace(/</g, '\\u003c'));
fs.writeFileSync(path.join(dir, 'index.html'), html);
console.log('ok');
