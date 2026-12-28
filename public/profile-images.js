(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StudyBridgeProfileImages = factory();
})(typeof globalThis === "object" ? globalThis : this, function () {
  const maxSourceBytes = 25 * 1024 * 1024;
  const limits = Object.freeze({ avatar: { side: 512, bytes: 80 * 1024 }, cover: { side: 1600, bytes: 128 * 1024 } });

  function dimensions(width, height, side) {
    if (!(width > 0 && height > 0) || width * height > 80000000) throw new Error("照片尺寸过大或无法读取，请在相册缩小后重试。");
    const scale = Math.min(1, side / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  }

  function avatarRect(width, height, zoom = 1, cx = width / 2, cy = height / 2) {
    return avatarFrame(width, height, Math.min(width, height) / Math.max(1, zoom), cx, cy);
  }

  // Keep the crop in original image pixels. The preview never moves or scales with it.
  function avatarFrame(width, height, side, cx, cy) {
    const max = Math.min(width, height);
    side = Math.min(max, Math.max(max / 4, side));
    const start = (center, length) => Math.max(0, Math.min(length - side, center - side / 2));
    return { x: start(cx, width), y: start(cy, height), side };
  }

  function dragFrame(width, height, rect, handle, dx, dy) {
    const { x, y, side } = rect;
    const cx = x + side / 2, cy = y + side / 2;
    if (handle === "move") return avatarFrame(width, height, side, cx + dx, cy + dy);
    const sx = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0;
    const sy = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;
    // Fix the opposite corner or edge. A side drag expands equally across the other axis.
    const change = (sx * dx + sy * dy) / (Math.abs(sx) + Math.abs(sy));
    const next = Math.max(Math.min(width, height) / 4, Math.min(side + change,
      sx < 0 ? x + side : sx > 0 ? width - x : width,
      sy < 0 ? y + side : sy > 0 ? height - y : height));
    return avatarFrame(width, height, next, cx + sx * (next - side) / 2, cy + sy * (next - side) / 2);
  }

  async function savedAvatar(value, environment = globalThis) {
    // Never proxy third-party images through the application or send them credentials.
    try {
      const url = new URL(value, environment.location.origin);
      const own = url.origin === environment.location.origin;
      if (own ? !/^\/api\/me\/profile-images\/avatar\/[a-f0-9]{24}$/.test(url.pathname)
              : !["https:", "data:"].includes(url.protocol)) throw new Error();
      const response = await environment.fetch(url.href, {
        credentials: own ? "same-origin" : "omit", referrerPolicy: "no-referrer",
        redirect: own ? "error" : "follow", signal: environment.AbortSignal.timeout(15000)
      });
      if (!response.ok || Number(response.headers.get("content-length")) > maxSourceBytes) throw new Error();
      const file = await response.blob();
      if (!file.type.startsWith("image/") || !file.size || file.size > maxSourceBytes) throw new Error();
      return file;
    } catch {
      throw new Error("无法读取当前头像，请重新选择照片。");
    }
  }

  function editAvatar(image, text, initial, onReplace) {
    const dialog = document.createElement("dialog");
    dialog.className = "avatar-editor";
    dialog.setAttribute("aria-labelledby", "avatar-title");
    dialog.innerHTML = `
      <header><h2 id="avatar-title">${text("调整头像")}</h2>
        <button type="button">${text("更换照片")}</button></header>
      <p id="avatar-help">${text("拖动选框调整位置，拖动边角或双指捏合调整大小。")}</p>
      <div class="avatar-stage">
        <div class="avatar-photo" tabindex="0" role="group" aria-labelledby="avatar-title" aria-describedby="avatar-help">
          <canvas></canvas>
          <div class="avatar-frame" aria-hidden="true">
            <svg viewBox="0 0 300 300" fill="none" stroke="white">
              <path class="avatar-grid" d="M100 0V300 M200 0V300 M0 100H300 M0 200H300" vector-effect="non-scaling-stroke"/>
              <path d="M20 0H0V20 M280 0H300V20 M0 280V300H20 M280 300H300V280" stroke-width="4" vector-effect="non-scaling-stroke"/>
            </svg>
            ${["n","s","e","w","nw","ne","sw","se"].map(dir =>
              `<span data-handle="${dir}" style="cursor:${dir}-resize"></span>`).join("")}
          </div>
        </div>
      </div>
      <label><span>${text("选框大小")}</span><input type="range" min="25" max="100" value="100" aria-label="${text("选框大小")}"><output>100%</output></label>
      <footer><button type="button">${text("重置")}</button>
        <button type="button">${text("取消")}</button>
        <button type="button" class="primary">${text("使用头像")}</button></footer>`;
    const canvas = dialog.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(text("浏览器无法处理照片，请更新浏览器或更换照片。"));
    const photo = dialog.querySelector(".avatar-photo");
    const frame = dialog.querySelector(".avatar-frame");
    const slider = dialog.querySelector("input");
    const output = dialog.querySelector("output");
    const [replace, reset, cancel, apply] = dialog.querySelectorAll("button");
    const { naturalWidth: width, naturalHeight: height } = image;
    const max = Math.min(width, height);
    photo.style.setProperty("--photo-ratio", width / height);
    const size = dimensions(width, height, 1440);
    canvas.width = size.width;
    canvas.height = size.height;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(image, 0, 0, size.width, size.height);
    replace.onclick = () => { onReplace?.(); dialog.close(); };

    let rect, drag, pinch, gesture;
    function select(next) {
      rect = next;
      frame.style.left = 100 * rect.x / width + "%";
      frame.style.top = 100 * rect.y / height + "%";
      frame.style.width = 100 * rect.side / width + "%";
      frame.style.height = 100 * rect.side / height + "%";
      slider.value = String(Math.round(100 * rect.side / max));
      output.value = slider.value + "%";
    }
    function resize(side, base = rect) {
      select(avatarFrame(width, height, side, base.x + base.side / 2, base.y + base.side / 2));
    }

    const pointers = new Map();
    function distance() {
      const [a, b] = pointers.values();
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    }
    photo.onpointerdown = (event) => {
      if (event.button !== 0 || pointers.size >= 2) return;
      photo.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, event);
      if (pointers.size === 2) {
        drag = null;
        pinch = { rect, distance: Math.max(1, distance()) };
      } else if (frame.contains(event.target)) {
        const handle = event.target.dataset.handle || "move";
        photo.style.cursor = handle === "move" ? "grabbing" : handle + "-resize";
        drag = { rect, handle, start: event, scale: width / photo.getBoundingClientRect().width };
      }
    };
    photo.onpointermove = (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, event);
      if (pinch) {
        resize(pinch.rect.side * distance() / pinch.distance, pinch.rect);
      } else if (drag) {
        const { start, handle, scale } = drag;
        select(dragFrame(width, height, drag.rect, handle,
          (event.clientX - start.clientX) * scale, (event.clientY - start.clientY) * scale));
      }
    };
    photo.onlostpointercapture = photo.onpointerup = photo.onpointercancel = (event) => {
      if (!pointers.delete(event.pointerId)) return;
      drag = pinch = null;
      photo.style.cursor = "";
    };

    // Chromium and Firefox use wheel events for trackpad pinch. Safari uses gesture events.
    photo.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (gesture || pointers.size || !event.deltaY) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1;
      resize(rect.side * Math.exp(-event.deltaY * unit * (event.ctrlKey ? 0.01 : 0.002)));
    }, { passive: false });
    photo.addEventListener("gesturestart", (event) => {
      event.preventDefault();
      if (!pointers.size) gesture = rect;
    }, { passive: false });
    photo.addEventListener("gesturechange", (event) => {
      event.preventDefault();
      if (gesture && !pointers.size && event.scale > 0) resize(gesture.side * event.scale, gesture);
    }, { passive: false });
    photo.addEventListener("gestureend", () => { gesture = null; });

    photo.onkeydown = (event) => {
      const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!delta) return;
      event.preventDefault();
      const step = event.shiftKey ? max / 20 : max / 200;
      select(dragFrame(width, height, rect, "move", delta[0] * step, delta[1] * step));
    };
    slider.oninput = () => resize(max * slider.valueAsNumber / 100);
    reset.onclick = () => select(avatarRect(width, height));
    cancel.onclick = () => dialog.close();
    apply.onclick = () => dialog.close("apply");
    select(initial || avatarRect(width, height));
    document.body.append(dialog);
    dialog.showModal();
    photo.focus({ preventScroll: true });
    return new Promise((resolve) => {
      dialog.onclose = () => {
        dialog.remove();
        resolve(dialog.returnValue === "apply" ? rect : null);
      };
    });
  }

  async function prepareImage(file, kind = "avatar", environment = globalThis, chooseCrop) {
    if (!file || !file.size) throw new Error("图片为空，请重新选择照片。");
    if (!String(file.type || "").startsWith("image/") && !/\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(file.name || "")) throw new Error("请选择照片文件，例如 JPG、PNG 或 WebP。");
    if (file.size > maxSourceBytes) throw new Error("原图超过 25 MB，请先在相册缩小或导出为 JPG 后重试。");
    const limit = limits[kind];
    if (!limit) throw new Error("未知的资料图片类型。");
    const url = environment.URL.createObjectURL(file);
    try {
      const image = await new Promise((resolve, reject) => {
        const picture = new environment.Image();
        picture.onload = () => resolve(picture);
        picture.onerror = () => reject(new Error("图片无法读取。若是 HEIC/HEIF 照片，请在相册导出为 JPG 或 PNG 后重试。"));
        picture.src = url;
      });
      const { naturalWidth: width, naturalHeight: height } = image;
      let size = dimensions(width, height, limit.side);
      let source = [0, 0, width, height];
      if (kind === "avatar") {
        const crop = chooseCrop ? await chooseCrop(image) : avatarRect(width, height);
        if (!crop) return null;
        source = [crop.x, crop.y, crop.side, crop.side];
        size = dimensions(crop.side, crop.side, limit.side);
      }
      const canvas = environment.document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("浏览器无法处理照片，请更新浏览器或更换照片。");
      for (let attempt = 0; attempt < 7; attempt++) {
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.imageSmoothingQuality = "high";
        context.drawImage(image, ...source, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.88, 0.74, 0.6]) {
          const blob = await new Promise((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error("照片压缩失败，请换一张照片重试。")), "image/jpeg", quality));
          if (blob.size <= limit.bytes) return await new Promise((resolve, reject) => {
            const reader = new environment.FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("照片读取失败，请重试。"));
            reader.onabort = () => reject(new Error("照片处理已取消，请重试。"));
            reader.readAsDataURL(blob);
          });
        }
        canvas.width = Math.max(1, Math.floor(canvas.width * 0.75));
        canvas.height = Math.max(1, Math.floor(canvas.height * 0.75));
      }
      throw new Error("照片压缩后仍然过大，请裁剪照片后重试。");
    } finally {
      environment.URL.revokeObjectURL(url);
    }
  }

  async function readInput(input, existingValue = "", kind = "avatar", environment = globalThis) {
    const file = input?.files?.[0];
    return file ? prepareImage(file, kind, environment) : existingValue || "";
  }

  return { maxSourceBytes, limits, dimensions, avatarRect, avatarFrame, dragFrame, savedAvatar, editAvatar, prepareImage, readInput };
});
