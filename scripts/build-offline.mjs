import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path,root), 'utf8');
const icon = 'data:image/svg+xml;base64,' + Buffer.from(read('mark.svg')).toString('base64');
const core = read('chunkglass.mjs').replace(/^export (?=(?:function|const|async function) )/gm,'');
const app = read('app.mjs').replace(/^import \{[^}]+\} from '\.\/chunkglass\.mjs';\r?\n/,'');
const js = core + '\n' + app;
const style = read('style.css');
if (/^(?:import|export) /m.test(js) || /<\/script/i.test(js) || /<\/style/i.test(style))
  throw new Error('Unexpected dependency or tag in offline source');
const html = read('index.html')
  .replaceAll('"mark.svg"', '"'+icon+'"')
  .replace('class="brand" href="./"', 'class="brand" href="#"')
  .replace('<link rel="stylesheet" href="style.css">', () => '<style>\n'+style+'</style>')
  .replace('<script type="module" src="app.mjs"></script>', () => '<script type="module">\n'+js+'</script>');
if (!html.includes('<style>') || !html.includes(js) || /src="(?!data:)/.test(html))
  throw new Error('The offline page must contain every runtime asset');
const dir = new URL('dist/',root);
mkdirSync(dir,{recursive:true});
const file = new URL('chunkglass.html',dir);
writeFileSync(file,html);
console.log('Created',fileURLToPath(file));
