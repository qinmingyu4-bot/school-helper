const assert = require("node:assert/strict");
const { test } = require("node:test");
const { avatarRect, avatarPreview, dimensions, prepareImage, readInput, maxSourceBytes, limits } = require("../public/profile-images");

function environment(sizes = [70000], decodeFailure = false) {
  const log = { draws: [], revoked: [], qualities: [] };
  const canvas = { width: 0, height: 0,
    getContext: () => ({ fillRect() {}, drawImage: (...args) => log.draws.push(args.slice(1)) }),
    toBlob(callback, type, quality) {
      log.qualities.push(quality);
      const size = sizes.length > 1 ? sizes.shift() : sizes[0];
      callback(size === null ? null : new Blob([Buffer.alloc(size)], { type }));
    } };
  class Picture {
    naturalWidth = 4032;
    naturalHeight = 3024;
    set src(value) { queueMicrotask(() => decodeFailure ? this.onerror() : this.onload()); }
  }
  class Reader {
    async readAsDataURL(blob) { this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`; this.onload(); }
  }
  return { log, canvas, api: { Image: Picture, FileReader: Reader, document: { createElement: () => canvas },
    URL: { createObjectURL: () => "blob:test-photo", revokeObjectURL: (url) => log.revoked.push(url) } } };
}

test("profile dimensions preserve orientation/aspect ratio, never enlarge and reject invalid/decode-sized inputs", () => {
  assert.deepEqual(dimensions(4032, 3024, 512), { width: 512, height: 384 });
  assert.deepEqual(dimensions(3024, 4032, 512), { width: 384, height: 512 });
  assert.deepEqual(dimensions(100, 80, 512), { width: 100, height: 80 });
  assert.throws(() => dimensions(0, 100, 512));
  assert.throws(() => dimensions(10000, 10000, 512));
});

test("photos above the old 2 MiB cap are resized, compressed and bounded before upload", async () => {
  const { api, log, canvas } = environment([200000, 120000, 70000]);
  const result = await prepareImage({ name: "phone.jpg", type: "image/jpeg", size: 8 * 1024 * 1024 }, "avatar", api);
  assert.equal(Buffer.from(result.split(",")[1], "base64").length, 70000);
  assert.equal(canvas.width, 512);
  assert.equal(canvas.height, 512);
  assert.deepEqual(log.draws[0], [504, 0, 3024, 3024, 0, 0, 512, 512]);
  assert.deepEqual(log.qualities, [0.88, 0.74, 0.6]);
  assert.deepEqual(log.revoked, ["blob:test-photo"]);
  assert.ok(result.length + Math.ceil(limits.cover.bytes / 3) * 4 + 5000 < 400000);
});

test("difficult photos are reduced further and covers have an independent size budget", async () => {
  const avatar = environment([300000, 300000, 300000, 50000]);
  await prepareImage({ name: "noise.png", type: "image/png", size: 5000000 }, "avatar", avatar.api);
  assert.equal(avatar.canvas.width, 384);
  assert.equal(avatar.canvas.height, 384);
  const cover = environment([120000]);
  await prepareImage({ name: "cover.webp", type: "image/webp", size: 5000000 }, "cover", cover.api);
  assert.equal(cover.canvas.width, 1600);
  assert.equal(cover.canvas.height, 1200);
});

test("empty, unsupported and oversized files fail clearly while absent replacements preserve saved images", async () => {
  assert.equal(await readInput(null, "saved-avatar"), "saved-avatar");
  await assert.rejects(prepareImage({ name: "empty.jpg", type: "image/jpeg", size: 0 }), /为空/);
  await assert.rejects(prepareImage({ name: "notes.txt", type: "text/plain", size: 20 }), /照片/);
  await assert.rejects(prepareImage({ name: "huge.jpg", type: "image/jpeg", size: maxSourceBytes + 1 }), /25 MB/);
  const broken = environment([], true);
  await assert.rejects(prepareImage({ name: "photo.heic", type: "image/heic", size: 100 }, "avatar", broken.api), /HEIC/);
  assert.deepEqual(broken.log.revoked, ["blob:test-photo"]);
  const failed = environment([null]);
  await assert.rejects(prepareImage({ name: "photo.png", type: "image/png", size: 100 }, "avatar", failed.api), /压缩失败/);
  assert.deepEqual(failed.log.revoked, ["blob:test-photo"]);
});

test("avatar zoom and pan stay inside portrait and landscape photos", () => {
  assert.deepEqual(avatarRect(300, 600), { x: 0, y: 150, side: 300 });
  assert.deepEqual(avatarRect(300, 600, 2, -50, 700), { x: 0, y: 450, side: 150 });
  assert.deepEqual(avatarRect(600, 300, 2, 600, 0), { x: 450, y: 0, side: 150 });
});

test("avatar export preserves the selected region across retries and releases cancelled photos", async () => {
  const file = { name: "photo.jpg", type: "image/jpeg", size: 1000 };
  const { api, log } = environment([200000, 200000, 200000, 50000]);
  assert.equal(await prepareImage(file, "avatar", api, () => null), null);
  assert.deepEqual(log.draws, []);
  await prepareImage(file, "avatar", api, () => ({ x: 123, y: 20, side: 900 }));
  assert.deepEqual(log.draws, [
    [123, 20, 900, 900, 0, 0, 512, 512],
    [123, 20, 900, 900, 0, 0, 384, 384]
  ]);
  assert.equal(log.revoked.length, 2);
});

test("saved avatar loading uses the current account endpoint and never forwards credentials to external hosts", async () => {
  const { savedAvatar } = require("../public/profile-images");
  const requests = [];
  const environment = {
    location: { origin: "https://test.invalid" }, AbortSignal,
    fetch: async (url, init) => {
      requests.push({ url, ...init });
      return new Response(new Blob(["photo"], { type: "image/jpeg" }));
    }
  };
  const avatar = "/api/me/profile-images/avatar/00112233445566778899aabb";
  assert.equal((await savedAvatar(avatar, environment)).size, 5);
  assert.equal(requests[0].credentials, "same-origin");
  assert.equal(requests[0].redirect, "error");
  await savedAvatar("https://images.invalid/avatar.jpg", environment);
  assert.equal(requests[1].credentials, "omit");
  assert.equal(requests[1].referrerPolicy, "no-referrer");
  await assert.rejects(savedAvatar("/api/me", environment), /无法读取当前头像/);
  assert.equal(requests.length, 2);
  environment.fetch = async () => new Response("Sign in", { status: 403 });
  await assert.rejects(savedAvatar(avatar, environment), /无法读取当前头像/);
  environment.fetch = async () => new Response("Sign in");
  await assert.rejects(savedAvatar(avatar, environment), /无法读取当前头像/);
});

test("the avatar frame matches the exported region at both edges and all zoom levels", () => {
  for (const [width, height] of [[400, 700], [800, 300], [512, 512]]) {
    for (const zoom of [1, 1.37, 4]) {
      for (const center of [0, 214, 1000]) {
        const crop = avatarRect(width, height, zoom, center, center);
        const { x, y, scale } = avatarPreview(crop, 768);
        for (const [start, offset] of [[crop.x, x], [crop.y, y]]) {
          assert.ok(Math.abs(start * scale + offset - 96) < 1e-8);
          assert.ok(Math.abs((start + crop.side) * scale + offset - 672) < 1e-8);
        }
      }
    }
  }
});
