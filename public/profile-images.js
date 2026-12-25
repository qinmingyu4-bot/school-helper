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
    const side = Math.min(width, height) / Math.max(1, zoom);
    const start = (center, length) => Math.max(0, Math.min(length - side, center - side / 2));
    return { x: start(cx, width), y: start(cy, height), side };
  }

  // The preview includes context around the selection. Only the source crop is exported.
  const frameRatio = 0.75;
  function avatarPreview(crop, size) {
    const side = size * frameRatio;
    const inset = (size - side) / 2;
    const scale = side / crop.side;
    return { x: inset - crop.x * scale, y: inset - crop.y * scale, scale };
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
      <p id="avatar-help">${text("拖动图片调整位置，只保留白框内的部分。")}</p>
      <div class="avatar-stage">
        <canvas width="768" height="768" tabindex="0" aria-labelledby="avatar-title" aria-describedby="avatar-help"></canvas>
        <div class="avatar-frame" aria-hidden="true" style="inset:${(1 - frameRatio) * 50}%">
          <svg viewBox="0 0 300 300" fill="none" stroke="white">
            <path class="avatar-grid" d="M100 0V300 M200 0V300 M0 100H300 M0 200H300" vector-effect="non-scaling-stroke"/>
            <path d="M20 0H0V20 M280 0H300V20 M0 280V300H20 M280 300H300V280" stroke-width="3" vector-effect="non-scaling-stroke"/>
          </svg>
        </div>
      </div>
      <label>${text("缩放")}<input type="range" min="100" max="400" value="100"><output>100%</output></label>
      <footer><button type="button">${text("重置")}</button>
        <button type="button">${text("取消")}</button>
        <button type="button" class="primary">${text("使用头像")}</button></footer>`;
    const canvas = dialog.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(text("浏览器无法处理照片，请更新浏览器或更换照片。"));
    const slider = dialog.querySelector("input");
    const [replace, reset, cancel, apply] = dialog.querySelectorAll("button");
    const { naturalWidth: width, naturalHeight: height } = image;
    if (width === height) dialog.querySelector("#avatar-help").textContent = text("放大后拖动图片，只保留白框内的部分。");
    replace.onclick = () => { onReplace?.(); dialog.close(); };
    let rect, drag;
    function draw(cx, cy) {
      rect = avatarRect(width, height, slider.valueAsNumber / 100, cx, cy);
      const { x, y, scale } = avatarPreview(rect, canvas.width);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#fff";
      ctx.fillRect(x, y, width * scale, height * scale);
      ctx.drawImage(image, x, y, width * scale, height * scale);
      dialog.querySelector("output").value = slider.value + "%";
    }
    function move(dx, dy) {
      draw(rect.x + rect.side * (0.5 - dx), rect.y + rect.side * (0.5 - dy));
    }
    canvas.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      drag = event;
    };
    canvas.onpointermove = (event) => {
      if (drag?.pointerId !== event.pointerId) return;
      const size = canvas.getBoundingClientRect().width * frameRatio;
      move((event.clientX - drag.clientX) / size, (event.clientY - drag.clientY) / size);
      drag = event;
    };
    canvas.onlostpointercapture = () => { drag = null; };
    canvas.onkeydown = (event) => {
      const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!delta) return;
      event.preventDefault();
      move(delta[0] / 50, delta[1] / 50);
    };
    slider.oninput = () => move(0, 0);
    reset.onclick = () => { slider.value = "100"; draw(); };
    cancel.onclick = () => dialog.close();
    apply.onclick = () => dialog.close("apply");
    if (initial) {
      slider.value = String(Math.round(100 * Math.min(width, height) / initial.side));
      draw(initial.x + initial.side / 2, initial.y + initial.side / 2);
    } else draw();
    document.body.append(dialog);
    dialog.showModal();
    canvas.focus({ preventScroll: true });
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

  return { maxSourceBytes, limits, dimensions, avatarRect, avatarPreview, savedAvatar, editAvatar, prepareImage, readInput };
});
