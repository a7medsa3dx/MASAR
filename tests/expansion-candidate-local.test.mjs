import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { assertLocalCandidate } from "../scripts/check-expansion-candidate-local.mjs";

function fixture(t) {
  const cwd=mkdtempSync(join(tmpdir(),"th-expansion-test-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init","-q","-b","main");
  git("config","user.name","Fixture");
  git("config","user.email","fixture@example.invalid");
  const commit=(value)=>{
    writeFileSync(join(cwd,"x"),value);
    git("add","x");
    git("commit","-qm",value);
    return git("rev-parse","HEAD");
  };
  const base=commit("baseline"),candidate=commit("candidate");
  return {cwd,git,commit,base,candidate};
}

test("candidate evidence only accepts the exact clean verifiable descendant",t=>{
  const {cwd,base,candidate}=fixture(t);
  assert.deepEqual(assertLocalCandidate({cwd,base,candidate}),{base,candidate,commits_ahead:1});
  assert.throws(()=>assertLocalCandidate({cwd,base,candidate:"HEAD"}),/full commit SHAs/);
  assert.throws(()=>assertLocalCandidate({cwd,base,candidate:"a".repeat(40)}),/checked-out commit/);
  writeFileSync(join(cwd,"draft.txt"),"not part of this candidate");
  assert.throws(()=>assertLocalCandidate({cwd,base,candidate}),/clean checkout/);
});
test("local evidence refuses a diverged baseline instead of calling it mergeable",t=>{
  const {cwd,base,candidate,git,commit}=fixture(t);
  git("checkout","--detach",base);
  const divergent=commit("different baseline");
  git("checkout","--detach",candidate);
  assert.throws(()=>assertLocalCandidate({cwd,base:divergent,candidate}),/not an ancestor/);
});
