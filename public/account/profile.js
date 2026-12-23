"use strict";

window.StudyBridgeModules.accountProfile = function ({
  $, api, appearanceController, esc, features, initials, learningStyle, profile, profileSbId, root, runtime,
  state, ui
}) {
  const schoolFacts = {
    "university of toronto": {
      name: "University of Toronto",
      rank: "QS 2026: #29",
      place: "Toronto, Ontario, Canada",
      points: ["加拿大顶尖研究型大学", "St. George 市中心资源强", "适合科研、商科、CS、生命科学等方向"]
    },
    "centennial college": {
      name: "Centennial College",
      rank: "College",
      place: "Toronto, Ontario, Canada",
      points: ["偏应用和就业导向", "课程常包含项目、实习和行业训练", "适合需要技能型路径的学生"]
    },
    "university of british columbia": {
      name: "University of British Columbia",
      rank: "QS 2026: Top 50",
      place: "Vancouver / Kelowna, BC, Canada",
      points: ["研究实力强", "校园资源和国际学生支持丰富", "适合科研、工程、商科、环境方向"]
    },
    "university of waterloo": {
      name: "University of Waterloo",
      rank: "QS 2026: Top 120",
      place: "Waterloo, Ontario, Canada",
      points: ["Co-op 实习体系非常强", "CS、工程、数学和创业氛围突出", "适合重视实习和就业的学生"]
    }
  };

  function prefBox(key, label) {
    const checked = getLearningStyleEditor().saver.snapshot().draft[key] ? "checked" : "";
    return `<label class="check"><input id="${key}" type="checkbox" ${checked}>${esc(label)}</label>`;
  }

  function getLearningStyleEditor() {
    if (!runtime.learningStyleEditor || runtime.learningStyleEditor.userId !== state.user.id) {
      runtime.learningStyleEditor?.saver.dispose();
      clearTimeout(runtime.learningStyleTimer);
      const userId = state.user.id;
      const saver = learningStyle.createSaver({ initial: state.user.preferences,
        save: async (preferences) => {
          if (state.user?.id !== userId) throw new Error(ui.text("登录状态已变更，请重新登录。"));
          const data = await api("/api/me/preferences?view=workspace", { method: "PUT", body: preferences });
          if (state.user?.id === userId) state.user = data.user;
          return data.user.preferences;
        },
        onChange: () => {
          if (state.user?.id !== userId) return;
          const badge = root.querySelector("[data-learning-style-status]");
          if (badge) badge.textContent = learningStyleStatus();
          const summary = root.querySelector("[data-learning-style-summary]");
          if (summary) summary.textContent = learningStyle.summary(runtime.learningStyleEditor.saver.snapshot().draft);
          appearanceController.refreshLearning();
        }
      });
      runtime.learningStyleEditor = { userId, saver };
    }
    return runtime.learningStyleEditor;
  }

  function learningStyleStatus() {
    return { saved: ui.text("已保存"), unsaved: ui.text("未保存"), saving: ui.text("保存中…"), error: ui.text("保存失败") }[getLearningStyleEditor().saver.snapshot().status];
  }

  function captureLearningStyle() {
    const editor = getLearningStyleEditor();
    if ($("englishTerms")) editor.saver.setDraft({ englishTerms: $("englishTerms").checked, englishAnswers: $("englishAnswers").checked,
      chineseExplanations: $("chineseExplanations").checked, customInstruction: $("customInstruction").value });
    return editor;
  }

  function scheduleLearningStyleSave() {
    const editor = captureLearningStyle();
    clearTimeout(runtime.learningStyleTimer);
    runtime.learningStyleTimer = setTimeout(() => void editor.saver.flush().catch(() => {}), 400);
  }

  function profileAvatarHtml(p) {
    return `<b aria-hidden="true">${esc(initials(state.user.name))}</b>${p.avatarUrl ? `<img data-profile-avatar src="${esc(p.avatarUrl)}" alt="" decoding="async" fetchpriority="low">` : ""}`;
  }

  function profilePage() {
    const p = profile();
    return ui.html`
      ${features.coreShell.pageHeader("PERSONAL PROFILE", ui.text("个人资料"), ui.text("头像、背景、学校、专业和 SB ID 都在这里管理。"))}
      <section class="profile-layout">
        <div class="profile-overview">
        <article class="profile-preview card">
          <div class="cover large" style="${p.backgroundUrl ? `background-image:url('${esc(p.backgroundUrl)}')` : ""}">
            ${profileAvatarHtml(p)}
          </div>
          <div class="profile-identity">
            <h2>${esc(state.user.name)}</h2>
            <p>${esc([p.school, p.campus, p.faculty].filter(Boolean).join(" · ") || ui.text("还没有填写学校"))}</p>
            <p class="profile-major">${esc(p.major || ui.text("还没有填写专业"))}</p>
            <span class="profile-id">SB ID <strong>${esc(profileSbId() || ui.text("未设置"))}</strong></span>
          </div>
        </article>
        ${schoolInfoHtml(p.school)}
        </div>
        <article class="card profile-editor">
          <header class="profile-editor-heading"><h2>编辑资料</h2><p>让同学更容易认识你。</p></header>
          <section class="profile-form-section">
          <h3>基本信息</h3>
          <div class="profile-fields">
          <label>姓名<input id="profileName" value="${esc(state.user.name)}"></label>
          <label>学校<input id="profileSchool" list="schoolOptions" value="${esc(p.school || "")}"></label>
          <datalist id="schoolOptions">${schoolOptions().map((item) => `<option value="${esc(item)}"></option>`).join("")}</datalist>
          <label>校区（选填）<input id="profileCampus" list="campusOptions" maxlength="100" value="${esc(p.campus || "")}" placeholder="例如 St. George / UTM / UTSC"></label>
          <datalist id="campusOptions">${(/^(?:university of toronto|toronto university|uoft|u of t|多伦多大学)$/i.test(p.school || "") ? ["St. George", "Mississauga", "Scarborough"] : []).map((item) => `<option value="${item}"></option>`).join("")}</datalist>
          <label>学院（选填）<input id="profileFaculty" maxlength="100" value="${esc(p.faculty || "")}" placeholder="例如 Arts & Science"></label>
          <label>专业<input id="profileMajor" list="majorOptions" value="${esc(p.major || "")}"></label>
          <datalist id="majorOptions">${["Finance", "Economics", "Business", "Computer Science", "Engineering", "Nursing", "Mathematics", "Statistics", "Psychology", "Biology"].map((item) => `<option value="${item}"></option>`).join("")}</datalist>
          <label>SB ID<input id="profileSbId" required maxlength="8" pattern="[A-Za-z0-9]{1,8}" title="1–8 位数字或字母，区分大小写" value="${esc(profileSbId())}" placeholder="1–8 位数字或字母，区分大小写"></label>
          </div>
          </section>
          <section class="profile-form-section">
          <h3>头像与封面</h3>
          <div class="profile-uploads">
          <label>头像<input id="profileAvatarFile" type="file" accept="image/*"></label>
          <label>封面<input id="profileCoverFile" type="file" accept="image/*"></label>
          </div>
          <p class="profile-upload-note">支持 25 MB 以内的照片，保存时自动缩放压缩。未选择的图片会保留；若 HEIC 无法读取，请导出为 JPG 或 PNG。</p>
          <p id="profileSaveStatus" class="profile-upload-note" role="status" aria-live="polite"></p>
          </section>
          <footer class="profile-editor-footer"><button class="primary" data-action="save-profile">保存资料</button></footer>
        </article>
      </section>
    `;
  }

  function schoolInfoHtml(school) {
    const key = String(school || "").toLowerCase().trim();
    const info = schoolFacts[key] || (school ? { name: school, rank: ui.text("信息待补充"), place: ui.text("地点待补充"), points: [ui.text("StudyBridge 会把学校写入 AI 学习上下文"), ui.text("回答会优先贴近你的学校、课程语境和学习需求"), ui.text("后续可以继续补充排名、专业和课程要求")] } : null);
    if (!info) return "";
    return ui.html`
      <div class="school-info">
        <h3>${esc(info.name)} 概览</h3>
        <div class="fact-grid"><span><b>类型 / 排名</b>${esc(info.rank)}</span><span><b>地点</b>${esc(info.place)}</span></div>
        <ul>${info.points.map((point) => `<li>${esc(ui.text(point))}</li>`).join("")}</ul>
      </div>
    `;
  }

  function schoolOptions() {
    return [
      "University of Toronto", "University of British Columbia", "McGill University", "University of Waterloo", "McMaster University", "Western University", "Queen's University", "University of Alberta", "University of Calgary", "York University", "Toronto Metropolitan University", "Centennial College", "Seneca Polytechnic", "George Brown College", "Sheridan College", "University of California Berkeley", "UCLA", "University of Michigan", "New York University", "Boston University", "Northeastern University"
    ];
  }

  return {
    prefBox, getLearningStyleEditor, learningStyleStatus, captureLearningStyle, scheduleLearningStyleSave,
    profileAvatarHtml, profilePage, schoolOptions
  };
};
