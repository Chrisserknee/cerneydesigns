import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { newReport, reportDetails, saveReport, videoType } from "../admin/news/batch-queue.mjs";

const require = createRequire(import.meta.url);
const { createNewsService } = require("../functions/news-core.js");
const file = new File(["test video bytes"], "2026-11-28_Test report.mp4", { type: "video/mp4" });

function report() {
  return { ...newReport(file, file.type), description: "Synthetic report for testing.", duration: 179 };
}

function fixture() {
  const records = new Map();
  const uploaded = new Map();
  const calls = [];
  const service = createNewsService({
    store: {
      read: async (key) => records.get(key),
      write: async (key, data, expected) => {
        const generation = records.get(key)?.generation ?? 0;
        if (generation !== expected) throw Object.assign(new Error("Generation conflict"), { code: 412 });
        records.set(key, { data, generation: generation + 1 });
      },
    },
    media: {
      begin: async ({ id }) => "test-upload:" + id,
      inspect: async (id) => uploaded.get(id),
    },
  });
  return {
    calls,
    async api(body) {
      calls.push(body);
      return service.handle({ ...body, admin: true });
    },
    async uploadFile(video, { id }, progress) {
      uploaded.set(id, { size: video.size, contentType: video.type, generation: 1 });
      progress(1);
      return id;
    },
    update() {},
  };
}

test("uses an original date from the filename and rejects invalid or overlong videos", () => {
  const row = report();
  assert.equal(row.title, "Test report");
  assert.equal(videoType(file), "video/mp4");
  assert.equal(videoType(new File(["x"], "test.jpg", { type: "image/jpeg" })), "");
  assert.equal(reportDetails(row).details.caption, "Synthetic report for testing.\n\nOriginally reported November 28, 2026.");
  assert.match(reportDetails({ ...row, duration: 179.01 }).error, /longer than 2:59/);
  assert.match(reportDetails({ ...row, duration: NaN }).error, /runtime could not be read/);
  assert.match(reportDetails({ ...row, date: "2026-02-29" }).error, /valid original report date/);
});

test("separate videos become separate records and a draft publishes without another transfer", async () => {
  const env = fixture();
  const first = report();
  const second = { ...report(), title: "Another report" };
  const drafts = await Promise.all([first, second].map((row) => saveReport(row, "draft", env)));
  assert.equal(new Set(drafts.map(({ id }) => id)).size, 2);
  assert.ok(drafts.every((post) => post.status === "draft" && post.media.length === 1));
  const live = await saveReport(first, "published", env);
  assert.equal(live.media[0].id, drafts[0].media[0].id);
  assert.equal(live.id, drafts[0].id);
  assert.equal(live.revision, 2);
  assert.equal(live.notify, false);
  assert.equal(env.calls.filter(({ op }) => op === "admin-upload").length, 2);
});

test("reuses a resumable transfer and reconciles a lost save response without publishing twice", async () => {
  const base = fixture();
  const row = report();
  let uploadAttempts = 0;
  let loseResponse = true;
  const env = {
    ...base,
    async uploadFile(video, session, progress) {
      if (++uploadAttempts === 1) throw new Error("Upload connection interrupted.");
      return base.uploadFile(video, session, progress);
    },
    async api(body) {
      const result = await base.api(body);
      if (body.op === "admin-save" && loseResponse) {
        loseResponse = false;
        throw new Error("Response lost");
      }
      return result;
    },
  };
  await assert.rejects(saveReport(row, "published", env), /connection interrupted/);
  await assert.rejects(saveReport(row, "published", env), /Response lost/);
  const live = await saveReport(row, "published", env);
  assert.equal(live.revision, 1);
  assert.equal(live.status, "published");
  assert.deepEqual(base.calls.map(({ op }) => op), ["admin-upload", "admin-save", "admin-list"]);
});

test("starts a new upload only if the previous session expired", async () => {
  const base = fixture();
  const row = report();
  const env = { ...base, uploadFile: async () => { throw new Error("This upload session cannot continue."); } };
  await assert.rejects(saveReport(row, "draft", env), /cannot continue/);
  assert.equal(row.session, null);
  await saveReport(row, "draft", base);
  assert.equal(base.calls.filter(({ op }) => op === "admin-upload").length, 2);
});
