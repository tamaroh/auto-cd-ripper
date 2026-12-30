import {expect,test} from 'vitest';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {temp} from './helpers.js';
import {TAG_PREFLIGHT_STAGES,classifyTagPreflight,type TagPreflightChecks,type TagPreflightStage} from '../src/tagging/preflight-reasons.js';

const makeChecks=(run:(stage:TagPreflightStage)=>Promise<boolean>):TagPreflightChecks=>({root:()=>run('root'),'child-directory':()=>run('child-directory'),'fixture-file':()=>run('fixture-file'),'plan-files':()=>run('plan-files'),runtime:()=>run('runtime'),space:()=>run('space')});
test.each(TAG_PREFLIGHT_STAGES)('offline diagnostic identifies %s and stops before later checks without private error text',async failed=>{
  const calls:string[]=[],checks=makeChecks(async stage=>{calls.push(stage);if(stage===failed)throw Error('private-path private-hash invented metadata');return true;});
  const result=await classifyTagPreflight(checks,new AbortController().signal);
  expect(result).toEqual({ok:false,stage:failed,reason:'inspection-error'});expect(calls).toHaveLength(TAG_PREFLIGHT_STAGES.indexOf(failed)+1);expect(JSON.stringify(result)).not.toMatch(/private|metadata/);
});
test('new test-root fake privacy failure is distinct from a thrown inspection and never continues',async()=>{
  const root=await temp(),child=path.join(root,'fixture');await mkdir(child);await writeFile(path.join(child,'empty.fixture'),'');
  let later=false;const checks=makeChecks(async stage=>{if(stage==='fixture-file')return false;if(stage==='runtime')later=true;return true;});
  expect(await classifyTagPreflight(checks,new AbortController().signal)).toEqual({ok:false,stage:'fixture-file',reason:'check-failed'});expect(later).toBe(false);
});
test('cancellation and all-pass use only finite results, with no operation after cancellation',async()=>{
  const checks=makeChecks(async()=>true);
  expect(await classifyTagPreflight(checks,new AbortController().signal)).toEqual({ok:true});
  const c=new AbortController();checks.root=async()=>{c.abort();return true;};checks['child-directory']=async()=>{throw Error('must not run');};
  expect(await classifyTagPreflight(checks,c.signal)).toEqual({ok:false,stage:'root',reason:'cancelled'});
});
