import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root=dirname(fileURLToPath(import.meta.url));
const scripts=join(root,'../public/messenger/js');

test('all classroom messenger browser scripts are valid JavaScript',async()=>{
  const files=(await readdir(scripts)).filter(name=>name.endsWith('.js')).sort();
  assert.ok(files.length>0,'messenger script directory is not empty');
  for(const name of files){
    const path=join(scripts,name);
    const result=spawnSync(process.execPath,['--check',path],{encoding:'utf8'});
    assert.equal(result.status,0,name+' failed syntax check:\n'+(result.stderr||result.stdout));
  }
});
