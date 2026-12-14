import test from "node:test";
import assert from "node:assert/strict";
import { readLimitedRequestBody } from "../supabase/functions/_shared/read-limited-request-body.mjs";

test("decodes UTF-8 correctly when a multibyte character spans stream chunks", async () => {
  const bytes = new TextEncoder().encode("\u0645\u0631\u062d\u0628\u0627");
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 1));
      controller.enqueue(bytes.slice(1));
      controller.close();
    },
  });
  assert.equal(await readLimitedRequestBody({ body }, 10), "\u0645\u0631\u062d\u0628\u0627");
});

test("accepts a body exactly at the configured byte limit", async () => {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("1234"));
      controller.close();
    },
  });
  assert.equal(await readLimitedRequestBody({ body }, 4), "1234");
});

test("cancels and rejects a body as soon as it exceeds the byte limit", async () => {
  let cancelled = false;
  let index = 0;
  const chunks = ["1234", "5"].map(value => new TextEncoder().encode(value));
  const body = new ReadableStream({
    pull(controller) {
      if (index < chunks.length) controller.enqueue(chunks[index++]);
      else controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  assert.equal(await readLimitedRequestBody({ body }, 4), null);
  assert.equal(cancelled, true);
});

test("returns an empty string when the request has no body", async () => {
  assert.equal(await readLimitedRequestBody({ body: null }, 0), "");
});

test("rejects invalid byte limits", async () => {
  await assert.rejects(() => readLimitedRequestBody({ body: null }, -1), TypeError);
  await assert.rejects(() => readLimitedRequestBody({ body: null }, 1.5), TypeError);
});
