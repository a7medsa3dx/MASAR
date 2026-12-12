import test from "node:test";
import assert from "node:assert/strict";
import {compressPersonalCvImage} from "../platform/personal-cv-image.mjs";

function setup({width = 1600, height = 800, output = [60, 30]} = {}) {
  const calls = [];
  const bitmap = {width, height, close(){ calls.push(["close"]); }};
  const canvas = {
    getContext(type) {
      assert.equal(type, "2d");
      return {
        fillRect(...args){ calls.push(["fill", ...args]); },
        drawImage(image,...args){ assert.equal(image, bitmap); calls.push(["draw", ...args]); },
      };
    },
    toBlob(callback, type, quality){
      calls.push(["encode", type, quality]);
      callback(new Blob(["a".repeat(output.shift())], {type}));
    },
  };
  return {calls, canvas, options:{
    maxSide:800, maxBytes:40,
    decode:async () => bitmap,
    documentRef:{createElement(tag){ assert.equal(tag,"canvas"); return canvas; }},
  }};
}

test("canvas scales one photo proportionally and retries encoding inside the byte limit", async () => {
  const h = setup();
  const result = await compressPersonalCvImage(new Blob(["fixture"], {type:"image/png"}), h.options);
  assert.equal(result.type, "image/jpeg");
  assert.equal(result.size, 30);
  assert.deepEqual([h.canvas.width, h.canvas.height], [800, 400]);
  assert.deepEqual(h.calls, [
    ["fill",0,0,800,400], ["draw",0,0,800,400], ["encode","image/jpeg",0.86],
    ["encode","image/jpeg",0.72], ["close"],
  ]);
});

test("photos beyond the decode budget and PDF attachments are rejected", async () => {
  const h = setup({width:7000,height:7000});
  await assert.rejects(compressPersonalCvImage(new Blob(["pdf"], {type:"application/pdf"}), h.options), /Invalid CV image/);
  assert.deepEqual(h.calls, []);
  await assert.rejects(compressPersonalCvImage(new Blob(["image"], {type:"image/jpeg"}), h.options), /dimensions/);
  assert.deepEqual(h.calls, [["close"]]);
});
