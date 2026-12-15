import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {buildStagingPreview,validateStagingConfig} from "./build-staging-preview.mjs";

if(process.env.TEAMHUB_PUBLIC_COMPANIES_INTEREST_ENABLED!=="true"||process.argv.length!==3)
  throw Error("Enable TEAMHUB_PUBLIC_COMPANIES_INTEREST_ENABLED and pass a new preview directory.");
const config={
  appOrigin:process.env.TEAMHUB_PREVIEW_ORIGIN,
  backendOrigin:process.env.TEAMHUB_STAGING_SUPABASE_ORIGIN,
  publishableKey:process.env.TEAMHUB_STAGING_SUPABASE_PUBLISHABLE_KEY,
  verifiedStagingRef:process.env.TEAMHUB_VERIFIED_STAGING_SUPABASE_REF,
};
const checked=validateStagingConfig(config);
const page=await readFile(new URL("../companies.html",import.meta.url),"utf8");
const markup=page.replace('type="application/json">null','type="application/json">'+JSON.stringify({
  enabled:true,appOrigin:checked.appOrigin,backendOrigin:checked.backendOrigin,publishableKey:checked.publishableKey,
})).replace("connect-src 'none'","connect-src "+checked.backendOrigin);
const target=await buildStagingPreview({outDir:process.argv[2],...config});
const index=join(target,"index.html");
const html=await readFile(index,"utf8");
await writeFile(join(target,"companies.html"),markup);
await writeFile(index,html.replace(/<body(?:\s+[^>]+)?>/i,tag=>tag+
  '<nav><a href="/companies.html">دليل الشركات / Companies</a></nav>'));
