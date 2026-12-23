import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyArchive,verifyInstalled,dependencyTreeDigest,isAcceptedAdvisory} from './bootstrap.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const bytes=Buffer.from('official fixture bytes');
const item={name:'npm',version:'11.21.1',url:'https://registry.npmjs.org/npm/-/npm-11.21.1.tgz',integrity:'sha512-'+createHash('sha512').update(bytes).digest('base64')};
test('accepts exact locked official bytes',()=>assert.doesNotThrow(()=>verifyArchive(item,bytes)));
test('fails altered bytes before extraction',()=>assert.throws(()=>verifyArchive(item,Buffer.from('altered fixture bytes')),/integrity/));
test('fails an unapproved URL even with valid bytes',()=>assert.throws(()=>verifyArchive({...item,url:'http://registry.npmjs.org/npm/-/npm-11.21.1.tgz'},bytes),/metadata/));
test('fails a replaced version even with valid bytes',()=>assert.throws(()=>verifyArchive({...item,version:'11.21.2'},bytes),/metadata/));
test('fails an unsupported integrity algorithm',()=>assert.throws(()=>verifyArchive({...item,integrity:'sha256-abc'},bytes),/metadata/));

test('rejects altered dependency code while CLI and all version fields stay unchanged',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'security-npm-cache-test-'));
 try{
  for(const [name,version] of [['npm','11.21.1'],['ip-address','10.7.4'],['undici','6.29.1']]){
   await fs.mkdir(path.join(root,'node_modules',name),{recursive:true});
   await fs.writeFile(path.join(root,'node_modules',name,'package.json'),JSON.stringify({name,version}));
  }
  const cli=path.join(root,'node_modules/npm/bin/npm-cli.js');await fs.mkdir(path.dirname(cli));await fs.writeFile(cli,'// fixed fixture CLI');
  const module=path.join(root,'node_modules/npm/other.js');await fs.writeFile(module,'// reviewed dependency');
  const manifest={dependency_tree_sha256:await dependencyTreeDigest(root),npm_cli_sha256:createHash('sha256').update(await fs.readFile(cli)).digest('hex'),archives:[{name:'npm',version:'11.21.1'},{name:'ip-address',version:'10.7.4'},{name:'undici',version:'6.29.1'}],bundled_replacements:{'ip-address':{to:'10.7.4'},undici:{to:'6.29.1'}}};
  await assert.doesNotReject(()=>verifyInstalled(root,manifest));
  await fs.writeFile(module,'// tampered dependency, same package versions and CLI');
  await assert.rejects(()=>verifyInstalled(root,manifest),/dependency files/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

const acceptance=[{id:'GHSA-g3hv-75wg-m249',package:'minimatch',version:'10.2.5',expires:'2026-11-30',reason:'Build-time only, upstream npm has no fixed release yet.'}];
const query={package:{name:'minimatch',ecosystem:'npm'},version:'10.2.5'};
test('accepts only the exact listed advisory before expiry',()=>assert.equal(isAcceptedAdvisory(acceptance,query,'GHSA-g3hv-75wg-m249',Date.parse('2026-11-15T00:00:00Z')),true));
test('rejects a listed advisory after expiry',()=>assert.equal(isAcceptedAdvisory(acceptance,query,'GHSA-g3hv-75wg-m249',Date.parse('2026-12-01T00:00:00Z')),false));
test('rejects any other advisory or version',()=>{
 assert.equal(isAcceptedAdvisory(acceptance,query,'GHSA-other-0000-0000',Date.parse('2026-11-15T00:00:00Z')),false);
 assert.equal(isAcceptedAdvisory(acceptance,{...query,version:'10.2.6'},'GHSA-g3hv-75wg-m249',Date.parse('2026-11-15T00:00:00Z')),false);
});

const scoped={name:'@isaacs/nonrecursive-glob-match',version:'1.1.0',url:'https://registry.npmjs.org/@isaacs/nonrecursive-glob-match/-/nonrecursive-glob-match-1.1.0.tgz',integrity:'sha512-'+createHash('sha512').update(bytes).digest('base64')};
test('accepts the exact official URL of a scoped archive',()=>assert.doesNotThrow(()=>verifyArchive(scoped,bytes)));
test('fails a scoped archive served from another path',()=>{
 assert.throws(()=>verifyArchive({...scoped,url:'https://registry.npmjs.org/@isaacs/nonrecursive-glob-match/-/@isaacs/nonrecursive-glob-match-1.1.0.tgz'},bytes),/metadata/);
 assert.throws(()=>verifyArchive({...scoped,name:'../npm'},bytes),/metadata/);
});

test('rejects a bundled upgrade that npm does not resolve',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'security-npm-upgrade-test-'));
 try{
  const write=async(dir,name,version)=>{await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'package.json'),JSON.stringify({name,version}));};
  await write(path.join(root,'node_modules/npm'),'npm','11.21.1');
  await write(path.join(root,'node_modules/npm/node_modules/minimatch'),'minimatch','11.0.9');
  const cli=path.join(root,'node_modules/npm/bin/npm-cli.js');await fs.mkdir(path.dirname(cli));await fs.writeFile(cli,'// fixed fixture CLI');
  const base={npm_cli_sha256:createHash('sha256').update(await fs.readFile(cli)).digest('hex'),archives:[{name:'npm',version:'11.21.1'}],bundled_replacements:{}};
  await assert.doesNotReject(async()=>verifyInstalled(root,{...base,dependency_tree_sha256:await dependencyTreeDigest(root),bundled_upgrades:[{name:'minimatch',version:'11.0.9'}]}));
  await write(path.join(root,'node_modules/npm/node_modules/minimatch'),'minimatch','10.2.5');
  await assert.rejects(async()=>verifyInstalled(root,{...base,dependency_tree_sha256:await dependencyTreeDigest(root),bundled_upgrades:[{name:'minimatch',version:'11.0.9'}]}),/upgrade is not effective/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('build-only CLI removes the project generator and rejects unexpected inputs',async()=>{
 const {removeProjectGenerator}=await import('./bootstrap.mjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'npm-no-init-'));
 try{
  const npm=path.join(root,'node_modules/npm');
  const file=path.join(npm,'lib/commands/init.js');
  await fs.mkdir(path.dirname(file),{recursive:true});
  await fs.writeFile(file,"const initJson = require('init-package-json')\nmodule.exports=initJson");
  for(const [name,version] of [['init-package-json','8.2.5'],['promzard','3.0.1']]){
   const dir=path.join(npm,'node_modules',name);
   await fs.mkdir(dir,{recursive:true});
   await fs.writeFile(path.join(dir,'package.json'),JSON.stringify({name,version}));
  }
  await removeProjectGenerator(root);
  assert.deepEqual(await fs.readdir(path.join(npm,'node_modules')),[]);
  await assert.rejects((await import(file)).default(),/unavailable/);
  await assert.rejects(removeProjectGenerator(root),/Unexpected npm init entry point/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
