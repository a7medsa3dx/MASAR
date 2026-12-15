import {copyFile,mkdir,readFile,realpath,rm,writeFile} from "node:fs/promises";
import {basename,dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {validateCleanWorkspaceConfig} from "../platform/clean-workspace-entry.mjs";

const source=fileURLToPath(new URL("../",import.meta.url));
const modules=["clean-workspace-entry","personal-account-auth","personal-account-shell","personal-area-route",
  "personal-identity-client","tenant-core","personal-workspace-list","personal-workspace-modules","personal-company-create"];

function replaceExactly(source,needle,replacement){
  if(source.split(needle).length!==2)throw new Error("Clean workspace template changed: "+needle);
  return source.replace(needle,()=>replacement);
}

export async function buildCleanWorkspacePreview({outDir,...raw}={}){
  if(typeof outDir!=="string"||!outDir)throw new Error("New preview output directory required.");
  const config=validateCleanWorkspaceConfig(raw);
  const root=await realpath(source),target=resolve(outDir),parent=await realpath(dirname(target));
  if(parent===root||parent.startsWith(root+"/"))throw new Error("Build outside the source checkout.");
  const dest=join(parent,basename(target));
  let html=await readFile(join(root,"personal.html"),"utf8");
  // Accept the disabled template or the canonical Clean production template only.
  const policy=/connect-src (?:'none'|https:\/\/fjtglmttcltvtwykdxea\.supabase\.co)(?=;)/g;
  const policies=[...html.matchAll(policy)];
  if(policies.length!==1)throw new Error("Clean workspace template connection policy changed.");
  html=replaceExactly(html,policies[0][0],"connect-src "+config.backendOrigin);
  html=replaceExactly(html,'<a href="/">ارجع إلى TeamHub</a>','<p>المعاينة دي للتسجيل وإنشاء شركة فقط.</p>');
  const configTag=/<script id="personal-account-config" type="application\/json">(?:null|\{[^\r\n]*\})<\/script>/g;
  const tags=[...html.matchAll(configTag)];
  if(tags.length!==1)throw new Error("Clean workspace template configuration changed.");
  html=replaceExactly(html,tags[0][0],
    '<script id="personal-account-config" type="application/json">'+JSON.stringify(config)+'</script>');
  html=replaceExactly(html,"/platform/personal-account-entry.mjs","/platform/clean-workspace-entry.mjs");
  // The old app, worker, manifest, CV, and invitation routes are not part of this artifact.
  await mkdir(dest);
  try{
    await mkdir(join(dest,"platform"));
    await Promise.all(modules.map(name=>copyFile(join(root,"platform",name+".mjs"),join(dest,"platform",name+".mjs"))));
    await writeFile(join(dest,"index.html"),html,{flag:"wx"});
    await writeFile(join(dest,"_redirects"),"/personal /index.html 200\n/personal/confirm /index.html 200\n",{flag:"wx"});
    await writeFile(join(dest,"404.html"),"<!doctype html><title>Not found</title><p>Not found.</p>",{flag:"wx"});
  }catch(error){await rm(dest,{recursive:true,force:true});throw error;}
  return dest;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  await buildCleanWorkspacePreview({outDir:process.argv[2],appOrigin:process.env.TEAMHUB_CLEAN_APP_ORIGIN,
    backendOrigin:process.env.TEAMHUB_CLEAN_BACKEND_ORIGIN,publishableKey:process.env.TEAMHUB_CLEAN_PUBLISHABLE_KEY});
}
