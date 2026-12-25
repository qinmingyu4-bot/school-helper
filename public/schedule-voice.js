(function (scope) {
  "use strict";
  function createRecorder({ mediaDevices = scope.navigator?.mediaDevices, Recorder = scope.MediaRecorder, secure = scope.isSecureContext, onState = () => {}, onAudio = () => {}, timers = scope } = {}) {
    let phase = "idle", generation = 0, stream = null, recorder = null, timer = null, chunks = [], size = 0, discarded = false;
    const supported = Boolean(secure && mediaDevices?.getUserMedia && Recorder);
    const emit = (message = "") => onState({ phase, message, supported });
    const release = () => { if (timer !== null) timers.clearTimeout(timer); timer = null; stream?.getTracks().forEach((track) => track.stop()); stream = null; };
    function cancel(message = "录音已取消。") {
      generation++;
      discarded = true;
      if (recorder?.state === "recording") { try { recorder.stop(); } catch {} }
      recorder = null; chunks = []; release(); phase = "idle"; emit(message);
    }
    function stop() {
      if (phase === "requesting") { cancel(); return; }
      if (recorder?.state !== "recording") return;
      phase = "stopping"; emit("正在结束录音…");
      try { recorder.stop(); } catch { cancel("录音未成功结束，请重试。"); }
      release();
    }
    async function start() {
      if (phase !== "idle") return;
      if (!supported) { emit("此页面暂不支持直接录音，可导入语音文件，或使用手机键盘的麦克风。"); return; }
      const token = ++generation;
      phase = "requesting"; discarded = false; chunks = []; size = 0; emit("请允许使用麦克风…");
      try {
        const acquired = await mediaDevices.getUserMedia({ audio: true });
        if (token !== generation) { acquired.getTracks().forEach((track) => track.stop()); return; }
        stream = acquired;
        const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((type) => Recorder.isTypeSupported?.(type));
        recorder = new Recorder(stream, mimeType ? { mimeType } : {});
        const current = recorder;
        current.ondataavailable = (event) => {
          if (token !== generation || discarded || !event.data?.size) return;
          chunks.push(event.data); size += event.data.size;
          if (size > 8 * 1024 * 1024) cancel("录音超过 8 MB，请分段录制。");
        };
        current.onerror = () => { if (token === generation) cancel("录音出错，请重试或输入文字。"); };
        current.onstop = () => {
          if (token !== generation) return;
          release(); recorder = null; phase = "idle";
          const audio = new Blob(chunks, { type: current.mimeType || mimeType || "audio/webm" });
          chunks = [];
          if (discarded || !audio.size) { emit("未录到语音，请重试。"); return; }
          emit();
          Promise.resolve().then(() => { if (token === generation) return onAudio(audio); }).catch(() => { if (token === generation) emit("语音处理失败，请重试。"); });
        };
        current.start(1000); phase = "recording"; emit("正在录音，点击结束后转成文字。最多录制 2 分钟。");
        timer = timers.setTimeout(stop, 120000);
      } catch (error) {
        if (token !== generation) return;
        release(); recorder = null; phase = "idle";
        emit(error.name === "NotAllowedError" ? "麦克风权限未开启。可在浏览器设置中允许，或使用文字 / 导入语音。" : "无法使用麦克风，请检查设备，或直接输入文字。");
      }
    }
    return { start, stop, cancel, get supported() { return supported; }, get phase() { return phase; } };
  }
  const isWebM = blob => /^audio\/webm(?:;|$)/i.test(blob.type);
  // Decode without opening an audio output device. Keep WebM compressed when
  // the server can recover duration from its blocks, even without a seek index.
  async function prepareSpeech(blob, Context, forceWav = false) {
    const Decoder = Context || scope.OfflineAudioContext || scope.AudioContext || scope.webkitAudioContext;
    if (!Decoder) return blob;
    let context;
    try {
      context = Decoder === scope.OfflineAudioContext ? new Decoder(1, 1, 24000) : new Decoder({ sampleRate: 24000 });
      const audio = await context.decodeAudioData(await blob.arrayBuffer());
      const size = audio.length * 2;
      if (!size || size + 44 > 8 * 1024 * 1024) return blob;
      const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
      if (!forceWav && isWebM(blob) && blob.size < size + 44) {
        for (let i = 0; i < audio.length; i++) {
          let sample = 0;
          for (const channel of channels) sample += channel[i];
          if (sample) return blob;
        }
        return null;
      }
      const view = new DataView(new ArrayBuffer(44 + size));
      const tag = (offset, text) => [...text].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
      tag(0, "RIFF"); tag(8, "WAVEfmt "); tag(36, "data");
      for (const [offset, value] of [[4, 36 + size], [16, 16], [24, audio.sampleRate], [28, audio.sampleRate * 2], [40, size]])
        view.setUint32(offset, value, true);
      for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(offset, value, true);
      let peak = 0;
      for (let i = 0; i < audio.length; i++) {
        let sample = 0;
        for (const channel of channels) sample += channel[i];
        sample = Math.max(-1, Math.min(1, sample / channels.length));
        peak = Math.max(peak, Math.abs(sample));
        view.setInt16(44 + 2 * i, Math.round(sample * 32767), true);
      }
      return peak ? new Blob([view.buffer], { type: "audio/wav" }) : null;
    } catch { return blob; }
    finally { await context?.close?.().catch(() => {}); }
  }

  async function transcribeSpeech(blob, signal, upload, Context) {
    const clip = await prepareSpeech(blob, Context);
    signal.throwIfAborted();
    if (!clip) return null;
    try { return await upload(clip); }
    catch (error) {
      // Only this pre-dispatch failure guarantees no provider call or usage hold.
      if (error.status !== 400 || error.code !== "AUDIO_DURATION_UNAVAILABLE" || !isWebM(clip)) throw error;
      signal.throwIfAborted();
      const wav = await prepareSpeech(blob, Context, true);
      signal.throwIfAborted();
      if (wav?.type !== "audio/wav") throw error;
      return upload(wav);
    }
  }

  function createDictation({ current, input, transcribe, update, recorderFactory = createRecorder }) {
    let owner = null, request = null, clip = null, message = "";
    const notify = () => update({ phase: request ? "transcribing" : recorder.phase, message, retry: !!clip && !request });
    const recorder = recorderFactory({
      onState(event) {
        message = event.message;
        if (message.startsWith("麦克风权限")) message = "麦克风权限未开启。请在浏览器设置中允许录音。";
        notify();
      },
      onAudio: run
    });
    function cancel() {
      owner = null;
      request?.abort();
      request = clip = null;
      if (recorder.phase !== "idle") recorder.cancel();
      message = "";
      notify();
    }
    function sync() {
      if (owner && (owner !== current() || !input())) cancel();
      else notify();
    }
    async function run(blob) {
      if (!owner || owner !== current() || request || !blob) return;
      const controller = request = new AbortController();
      clip = blob;
      message = "正在把语音转成文字…";
      notify();
      try {
        const text = await transcribe(blob, controller.signal);
        if (controller !== request || owner !== current()) return;
        const field = input();
        if (!field) return;
        // Insert without erasing selected text or edits made while transcribing.
        const at = field.selectionEnd;
        const left = /[a-z0-9]$/i.test(field.value.slice(0, at)) && /^[a-z0-9]/i.test(text);
        const right = /[a-z0-9]$/i.test(text) && /^[a-z0-9]/i.test(field.value.slice(at));
        field.setRangeText((left ? " " : "") + text + (right ? " " : ""), at, at, "end");
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.focus({ preventScroll: true });
        clip = null;
        message = "";
      } catch (error) {
        if (controller === request) message = error.message || "语音转写失败，可以重试。";
      } finally {
        if (request === controller) { request = null; sync(); }
      }
    }
    function toggle() {
      if (recorder.phase === "recording") return recorder.stop();
      if (request || recorder.phase !== "idle") return cancel();
      owner = current();
      clip = null;
      if (!owner) return;
      if (!recorder.supported) { message = "请使用支持录音的浏览器或键盘听写。"; return notify(); }
      return recorder.start();
    }
    return { toggle, cancel, sync, retry: () => run(clip), get active() { return !!request || recorder.phase !== "idle"; } };
  }
  const api = { createRecorder, createDictation, prepareSpeech, transcribeSpeech };
  if (typeof module === "object" && module.exports) module.exports = api;
  else scope.StudyBridgeScheduleVoice = api;
})(typeof window !== "undefined" ? window : globalThis);
