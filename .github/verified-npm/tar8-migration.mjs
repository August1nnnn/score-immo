// Migrate the pinned npm11 consumers to tar8's official API. Each change is
// reviewed as source, and both its exact upstream input and output are locked.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const patches=JSON.parse(await fs.readFile(new URL('./tar8-patches.json',import.meta.url),'utf8'));
const hash=source=>createHash('sha256').update(source).digest('hex');
export async function migrateTar8(root){
 const npm=path.join(root,'node_modules/npm');
 const staged=[];
 for(const patch of patches){
  const file=path.resolve(npm,patch.file);
  if(!file.startsWith(npm+path.sep))throw Error('Invalid npm migration path');
  let source=await fs.readFile(file,'utf8');
  if(hash(source)!==patch.before_sha256)throw Error('Unexpected upstream npm tar consumer: '+patch.file);
  for(const {before,after} of patch.changes){
   if(source.split(before).length!==2)throw Error('Ambiguous npm migration: '+patch.file);
   source=source.replace(before,()=>after);
  }
  if(hash(source)!==patch.after_sha256)throw Error('Unexpected migrated npm tar consumer: '+patch.file);
  staged.push([file,source]);
 }
 // Verify every upstream input before changing any of them. Bootstrap stages
 // the whole tree privately and removes it if any write or check fails.
 for(const [file,source] of staged)await fs.writeFile(file,source);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await migrateTar8(path.resolve(process.argv[2]));
