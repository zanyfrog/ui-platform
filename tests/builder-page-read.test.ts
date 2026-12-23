import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { V1DevelopmentIdentity } from '../src/server/v1-development-identity.js';
import type { ArtifactEditorSecurity } from '../src/server/editor-security.js';
import { listBuilderPages, readBuilderPage } from '../src/server/builder-page-read.js';

const fixture=vi.hoisted(()=>({ root:'', owner:'site-owner', policy:'policy-a', registered:true }));
vi.mock('../src/server/applications.js',()=>({appPath:()=>fixture.root, readApplicationOwnerId:async()=>fixture.owner}));
vi.mock('../src/server/component-registry.js',()=>({discoverComponents:vi.fn(async()=>[])}));
const key='synthetic-r2';
const subject={subjectId:'original'};
const req={} as IncomingMessage;
const security={workspacePrincipal:()=>subject} as ArtifactEditorSecurity;
const permission=vi.fn(async (id:string,resource:{id:string}) => resource.id==='page-a' &&
  ['ui.page.view','ui.page.edit'].includes(id));
const identity={withWorkspaceReadAuthority: <T>(action: () => Promise<T>) => action(), authorize:(_req:unknown,id:string,resource:{id:string})=>permission(id,resource),
  registeredApplication:()=>fixture.registered?'site-owner':undefined,policyDigest:()=>fixture.policy} as unknown as V1DevelopmentIdentity;
function selected(id='page-a',owner='site-owner') {
  return {id, format:'visual' as const,owner:{id:owner,kind:'application' as const}};
}
async function page(folder:string,id:string,content:string) {
  const target=path.join(fixture.root,'src/pages',folder);
  await mkdir(target,{recursive:true});
  await writeFile(path.join(target,'page.visual.json'),JSON.stringify({schemaVersion:1,artifactId:id,
    kind:'page',name:folder,displayName:folder,route:'/'+folder}));
  await writeFile(path.join(target,'page.html'),'<section data-uip-node="main">'+content+'</section>');
}
beforeEach(async()=>{
  fixture.root=await mkdtemp(path.join(tmpdir(),'uip-r2-test-'));fixture.owner='site-owner';fixture.policy='policy-a';fixture.registered=true;
  await page('first','page-a','Visible');
  await page('second','page-b','Private');
});
afterEach(async()=>{ await rm(fixture.root,{recursive:true,force:true}); vi.clearAllMocks(); });

it('uses permanent identity and honors a Page-only grant without exposing dependencies or sibling source',async()=>{
  const rows=await listBuilderPages(req,key,identity,security,()=>{});
  expect(rows.map(row=>row.identity.id)).toEqual(['page-a']);
  const first=await readBuilderPage(req,key,{identity:selected()},identity,security,()=>{});
  expect(first.visual?.pages.map(page=>page.metadata?.artifactId)).toEqual(['page-a']);
  expect(first.visual?.shells).toEqual([]);
  expect(first.visual?.components).toEqual([]);
  expect(first.visual?.packages).toEqual([]);
  expect(first.visual?.pageLinks?.map(page=>page.metadata?.artifactId)).toEqual(['page-a']);
  await expect(readBuilderPage(req,key,{identity:selected('page-b')},identity,security,()=>{})).rejects.toThrow('WORKSPACE_TARGET_DENIED');
  await expect(readBuilderPage(req,key,{identity:selected('page-a','foreign')},identity,security,()=>{})).rejects.toThrow('WORKSPACE_TARGET_DENIED');
});
it('checks authorization again when retaining a Page and responds with source only when the revision differs',async()=>{
  const first=await readBuilderPage(req,key,{identity:selected()},identity,security,()=>{});
  const conditional={identity:selected(),revision:first.pageRevision};
  expect(await readBuilderPage(req,key,conditional,identity,security,()=>{})).toMatchObject({unchanged:true});
  await page('first','page-a','changed');
  const changed=await readBuilderPage(req,key,conditional,identity,security,()=>{});
  expect(changed.unchanged).toBe(false);
  expect(changed.visual?.pages[0].files.source).toContain('changed');
  permission.mockResolvedValueOnce(false);
  fixture.registered=false;
  await expect(readBuilderPage(req,key,conditional,identity,security,()=>{})).rejects.toThrow('WORKSPACE_OWNER_DENIED');
});
it('excludes duplicate permanent Page identities and refuses targeted reads for them',async()=>{
  await page('other','page-a','Duplicate');
  expect(await listBuilderPages(req,key,identity,security,()=>{})).toHaveLength(0);
  await expect(readBuilderPage(req,key,{identity:selected()},identity,security,()=>{})).rejects.toThrow('WORKSPACE_TARGET_DENIED');
});
