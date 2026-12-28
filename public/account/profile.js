"use strict";

window.StudyBridgeModules.accountProfile = function ({
  esc, features, initials, profile, profileSbId, schoolFacts, state, ui
}) {
  function profileAvatarHtml(p) {
    return `<b aria-hidden="true">${esc(initials(state.user.name))}</b>${p.avatarUrl ? `<img data-profile-avatar src="${esc(p.avatarUrl)}" alt="" decoding="async" fetchpriority="low">` : ""}`;
  }

  function profilePage() {
    const p = profile();
    const avatarLabel = ui.text(p.avatarUrl ? "编辑头像" : "选择头像");
    return ui.html`
      ${features.coreShell.pageHeader("PERSONAL PROFILE", ui.text("个人资料"), ui.text("头像、背景、学校、专业和 SB ID 都在这里管理。"))}
      <section class="profile-layout">
        <div class="profile-overview">
        <article class="profile-preview card">
          <div class="cover large" style="${p.backgroundUrl ? `background-image:url('${esc(p.backgroundUrl)}')` : ""}">
            <button type="button" id="profileAvatarEdit" aria-label="${esc(avatarLabel)}" title="${esc(avatarLabel)}">
              <span class="avatar-picture">${profileAvatarHtml(p)}</span>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
                <path d="M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/>
              </svg>
            </button>
          </div>
          <div class="profile-identity">
            <p id="profileAvatarNote" role="status"></p>
            <button type="button" id="profileAvatarSave" class="primary" hidden>保存资料</button>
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
    profileAvatarHtml, profilePage, schoolOptions
  };
};
