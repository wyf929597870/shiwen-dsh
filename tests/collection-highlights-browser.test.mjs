import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

test('desktop and Android collection readers select, annotate, navigate and reopen passages',{skip:!process.env.SHIWEN_TEST_CHROME},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'shiwen-highlight-ui-'));
  try {
    const entry=resolve('tests/support/collection-highlights-browser.jsx');
    await build({entryPoints:[entry],nodePaths:[resolve('android/node_modules')],bundle:true,format:'iife',outfile:join(dir,'app.js'),jsx:'automatic',
      logOverride:{'ignored-bare-import':'silent'},loader:{'.css':'text'},define:{__SHIWEN_VERSION__:'"test"'},plugins:[{name:'fixture',setup(b){
        b.onResolve({filter:/bridge\/library\.mjs$/},()=>({path:entry}));
      }}]});
    await writeFile(join(dir,'index.html'),'<!doctype html><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><pre id="result"></pre><script src="app.js"></script>');
    const {stdout}=await promisify(execFile)(process.env.SHIWEN_TEST_CHROME,['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
      '--window-size=1320,840','--virtual-time-budget=15000','--dump-dom','--user-data-dir='+join(dir,'chrome'),'file://'+join(dir,'index.html')],{timeout:45000,maxBuffer:2e6});
    assert.equal(stdout.match(/<pre id="result"[^>]*>([\s\S]*?)<\/pre>/)?.[1],'passed');
  } finally {await rm(dir,{recursive:true,force:true});}
});
