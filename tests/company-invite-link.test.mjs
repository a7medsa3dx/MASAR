import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {consumeCompanyInviteLink} from "../platform/company-invite-link.mjs";

function consume(path,fail=false){
  const historyCalls=[];
  const windowRef={location:{href:"https://fixture.example"+path},
    history:{state:{example:true},replaceState(...args){if(fail)throw new Error("Unavailable");historyCalls.push(args);}}};
  return {value:consumeCompanyInviteLink(windowRef),historyCalls};
}
test("only the invitation path captures a single valid token and scrubs the URL",()=>{
  const token="AB".repeat(32);
  assert.deepEqual(consume("/invite?token="+token+"#fragment"),{value:{token:token.toLowerCase()},historyCalls:[[{example:true},"","/invite"]]});
  assert.deepEqual(consume("/profile?token="+token),{value:null,historyCalls:[]});
});
test("malformed, duplicate or unsrubbable links never yield a token",()=>{
  for(const url of ["/invite","/invite?token=x","/invite?token="+("ab".repeat(32))+"&token=x"]){
    const result=consume(url);assert.equal(result.value.token,null);assert.equal(result.historyCalls.length,1);
  }
  assert.equal(consume("/invite?token="+"ab".repeat(32),true).value.token,null);
});
test("static hosting avoids referrer and cache storage for invite URLs",async()=>{
  const read=name=>readFile(new URL("../"+name,import.meta.url),"utf8");
  const [headers,redirects,worker]=await Promise.all(["_headers","_redirects","service-worker.js"].map(read));
  assert.match(headers,/\/invite\n +Cache-Control: private, no-store\n +Referrer-Policy: no-referrer/);
  assert.match(redirects,/^\/invite \/index\.html 200$/m);
  assert.ok(worker.indexOf('if (url.pathname === "/invite"')<worker.indexOf('cache.put(event.request'));
});
