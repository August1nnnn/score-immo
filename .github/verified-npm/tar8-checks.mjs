// Real CLI contracts for the tar8 migration. No credentials or external registry.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import http from 'node:http';
const run=promisify(execFile);
const root=process.env.VERIFIED_NPM_ROOT;
if(!root)throw Error('VERIFIED_NPM_ROOT must identify the verified CLI tree');
const npm=path.join(root,'node_modules/npm');
const require=createRequire(path.join(npm,'package.json'));
const tar=require('tar');
const cli=path.join(npm,'bin/npm-cli.js');
const npx=path.join(npm,'bin/npx-cli.js');
const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'verified-tar8-contract-'));
const env={...process.env,npm_config_cache:path.join(temporary,'cache'),npm_config_update_notifier:'false',npm_config_fetch_retries:'0',npm_config_userconfig:path.join(temporary,'empty-npmrc')};
await fs.writeFile(env.npm_config_userconfig,'');
const command=async(args,cwd,entry=cli)=>{
 try{return await run(process.execPath,[entry,...args],{cwd,env,timeout:60000,maxBuffer:2*1024*1024});}
 catch(error){
  const logDir=path.join(args.find(arg=>arg.startsWith('--cache='))?.slice(8)||env.npm_config_cache,'_logs');
  const logs=(await fs.readdir(logDir).catch(()=>[])).sort();
  if(logs.length)error.message+='\n'+await fs.readFile(path.join(logDir,logs.at(-1)),'utf8');
  throw error;
 }
};
let archive,port,delayedTail=false;
const routes=new Map();
const server=http.createServer((req,res)=>{const bytes=req.url==='/fixture.tgz'?(delayedTail?(res=>{res.write(archive);setTimeout(()=>res.end('changed trailing bytes'),200);}):archive):routes.get(req.url)||routes.get(decodeURIComponent(req.url));if(!bytes){res.writeHead(404);res.end();return;}res.writeHead(200,{'Content-Type':'application/octet-stream'});if(typeof bytes==='function'){bytes(res);return;}res.end(bytes);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));port=server.address().port;env.npm_config_registry=`http://127.0.0.1:${port}/`;
const source=path.join(temporary,'source');await fs.mkdir(source);
await fs.writeFile(path.join(source,'package.json'),JSON.stringify({name:'@verified/fixture',version:'1.0.0',bin:{'verified-fixture':'cli.js'},scripts:{postinstall:'node -e "require(\'fs\').writeFileSync(\'EXECUTED\',\'bad\')"'}}));
await fs.writeFile(path.join(source,'index.js'),'module.exports = "verified package";\n');
await fs.writeFile(path.join(source,'cli.js'),'#!/usr/bin/env node\nconsole.log("verified bin");\n',{mode:0o755});
const packed=path.join(temporary,'fixture.tgz');
// Use a normal package/ layout, independent from npm's own pack consumer.
const tarSource=path.join(temporary,'tar-source');await fs.mkdir(path.join(tarSource,'package'),{recursive:true});
for(const name of ['package.json','index.js','cli.js'])await fs.copyFile(path.join(source,name),path.join(tarSource,'package',name));
await fs.chmod(path.join(tarSource,'package/cli.js'),0o755);
await tar.c({file:packed,gzip:true,cwd:tarSource},['package']);
archive=await fs.readFile(packed);
const original=archive;
const integrity='sha512-'+createHash('sha512').update(archive).digest('base64');
routes.set('/@verified/fixture',JSON.stringify({name:'@verified/fixture','dist-tags':{latest:'2.0.0'},versions:Object.fromEntries(['1.0.0','2.0.0'].map(version=>[version,{name:'@verified/fixture',version,dist:{tarball:`http://127.0.0.1:${port}/fixture.tgz`,integrity}}]))}));
const project=async(name)=>{
 const dir=path.join(temporary,name);await fs.mkdir(dir);
 const pkg={name:'verified-root',version:'1.0.0',private:true,dependencies:{'@verified/fixture':'1.0.0'},scripts:{smoke:'node -e "console.log(require(\'@verified/fixture\'))"'}};
 await fs.writeFile(path.join(dir,'package.json'),JSON.stringify(pkg));
 await fs.writeFile(path.join(dir,'package-lock.json'),JSON.stringify({name:pkg.name,version:pkg.version,lockfileVersion:3,requires:true,packages:{'':pkg,'node_modules/@verified/fixture':{version:'1.0.0',resolved:`http://127.0.0.1:${port}/fixture.tgz`,integrity,hasInstallScript:true,bin:{'verified-fixture':'cli.js'}}}}));return dir;
};
test.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(temporary,{recursive:true,force:true});});
test('loads the locked official tar8.1.0',()=>assert.equal(require('tar/package.json').version,'8.1.0'));
test('npm ci extracts a scoped locked package, preserves bins, skips lifecycle and lock changes',async()=>{
 const dir=await project('install');const before=await fs.readFile(path.join(dir,'package-lock.json'));
 await command(['ci','--ignore-scripts','--no-audit','--no-fund'],dir);
 assert.equal(await fs.readFile(path.join(dir,'node_modules/@verified/fixture/index.js'),'utf8'),'module.exports = "verified package";\n');
 await assert.rejects(fs.access(path.join(dir,'node_modules/@verified/fixture/EXECUTED')));
 assert.deepEqual(await fs.readFile(path.join(dir,'package-lock.json')),before);
 assert.match((await command(['run','smoke'],dir)).stdout,/verified package/);
 assert.match((await command(['--offline','--','verified-fixture'],dir,npx)).stdout,/verified bin/);
});
test('npm ci still rejects a lockfile that disagrees with package.json',async()=>{
 const dir=await project('mismatch');const pkg=JSON.parse(await fs.readFile(path.join(dir,'package.json')));pkg.dependencies['@verified/fixture']='2.0.0';await fs.writeFile(path.join(dir,'package.json'),JSON.stringify(pkg));
 await assert.rejects(command(['ci','--ignore-scripts','--no-audit','--no-fund'],dir),e=>/EUSAGE/.test(e.stderr)&&/lock file/.test(e.stderr));
});
test('npm ci rejects bytes that do not match the locked archive integrity',async()=>{
 const dir=await project('tampered');archive=Buffer.from('tampered bytes');
 try{await assert.rejects(command(['ci','--ignore-scripts','--no-audit','--no-fund',`--cache=${path.join(temporary,'tampered-cache')}`],dir),e=>/EINTEGRITY/.test(e.stderr));}finally{archive=original;}
});
test('npm ci rejects a valid TAR whose delayed tail breaks SRI',async()=>{
 const dir=await project('delayed-tail');delayedTail=true;
 try{await assert.rejects(command(['ci','--ignore-scripts','--no-audit','--no-fund',`--cache=${path.join(temporary,'delayed-cache')}`],dir),e=>/EINTEGRITY/.test(e.stderr));}finally{delayedTail=false;}
});
test('npm pack uses tar8 creation and synchronous content listing',async()=>{
 const {stdout}=await command(['pack','--ignore-scripts','--json'],source);
 const [packed]=JSON.parse(stdout);assert.equal(packed.name,'@verified/fixture');assert.equal(packed.entryCount,3);assert.ok(packed.files.some(f=>f.path==='cli.js'));
 const dest=path.join(temporary,'packed-extract');await fs.mkdir(dest);await tar.x({file:path.join(source,packed.filename),cwd:dest});
 assert.match(await fs.readFile(path.join(dest,'package/index.js'),'utf8'),/verified package/);
});
test('npm diff reads local tarballs and entry bodies with tar8',async()=>{
 const other=path.join(temporary,'other');await fs.cp(source,other,{recursive:true});await fs.writeFile(path.join(other,'index.js'),'module.exports = "changed package";\n');
 const {stdout}=await command(['diff',`--diff=${source}`,`--diff=${other}`,'--ignore-scripts'],temporary);
 assert.match(stdout,/-module.exports = "verified package"/);assert.match(stdout,/\+module.exports = "changed package"/);
});
test('npm diff packs an installed node_modules package with tar8',async()=>{
 const dir=path.join(temporary,'install');
 const {stdout}=await command(['diff','--diff=./node_modules/@verified/fixture',`--diff=${path.join(temporary,'other')}`,'--ignore-scripts'],dir);
 assert.match(stdout,/-module.exports = "verified package"/);assert.match(stdout,/\+module.exports = "changed package"/);
});
test('pacote refuses extraction through an archive symlink',async()=>{
 const bad=path.join(temporary,'bad-source');await fs.mkdir(path.join(bad,'package'),{recursive:true});await fs.symlink('../outside',path.join(bad,'package/link'));
 await fs.copyFile(path.join(source,'package.json'),path.join(bad,'package/package.json'));
 const badTar=path.join(temporary,'symlink.tgz');await tar.c({file:badTar,gzip:true,cwd:bad},['package']);
 const dest=path.join(temporary,'bad-dest');await fs.mkdir(dest);
 await require('pacote').extract(badTar,dest,{ignoreScripts:true,cache:path.join(temporary,'pacote-cache')});
 await assert.rejects(fs.lstat(path.join(dest,'link')));
});

test('npm stage download reads entry bodies synchronously',async()=>{
 const id='12345678-1234-4234-8234-123456789abc';routes.set(`/-/stage/${id}/tarball`,original);
 const dir=path.join(temporary,'stage');await fs.mkdir(dir);
 const {stdout}=await command(['stage','download',id,`--registry=http://127.0.0.1:${port}`,'--json'],dir);
 assert.equal(JSON.parse(stdout)['@verified/fixture'].name,'@verified/fixture');
 assert.deepEqual(await fs.readFile(path.join(dir,`verified-fixture-1.0.0-${id}.tgz`)),original);
});
test('node-gyp streams headers and verifies the published checksum before installing',async()=>{
 const version='22.23.4',filename=`node-v${version}-headers.tar.gz`;
 const src=path.join(temporary,'headers-source');await fs.mkdir(path.join(src,`node-v${version}/include/node`),{recursive:true});
 await fs.writeFile(path.join(src,`node-v${version}/include/node/test.h`),'// verified header\n');
 const file=path.join(temporary,filename);await tar.c({file,gzip:true,cwd:src},[`node-v${version}`]);const bytes=await fs.readFile(file);
 const checksum=createHash('sha256').update(bytes).digest('hex');
 routes.set(`/v${version}/${filename}`,bytes);routes.set(`/v${version}/SHASUMS256.txt`,`${checksum}  ${filename}\n`);
 const gyp=require('node-gyp')();gyp.opts={'dist-url':`http://127.0.0.1:${port}`,noproxy:'127.0.0.1'};gyp.devDir=path.join(temporary,'headers-ok');
 await gyp.commands.install([version]);
 assert.equal(await fs.readFile(path.join(gyp.devDir,version,'include/node/test.h'),'utf8'),'// verified header\n');
 routes.set(`/v${version}/${filename}`,res=>{res.write(bytes);setTimeout(()=>res.end(Buffer.alloc(512)),200);});gyp.devDir=path.join(temporary,'headers-tail');
 await assert.rejects(gyp.commands.install([version]),/checksum.*not match/);
 await assert.rejects(fs.access(path.join(gyp.devDir,version)));
 routes.set(`/v${version}/${filename}`,bytes);
 routes.set(`/v${version}/SHASUMS256.txt`,`${'0'.repeat(64)}  ${filename}\n`);gyp.devDir=path.join(temporary,'headers-bad');
 await assert.rejects(gyp.commands.install([version]),/checksum.*not match/);
 await assert.rejects(fs.access(path.join(gyp.devDir,version)));
});
