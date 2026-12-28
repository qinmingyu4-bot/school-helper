const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");
const { preferenceBackup } = require("../public/settings");

test("sign-out reports progress, drains saves, and restores retry after a failure", async () => {
  const source = fs.readFileSync(require.resolve("../public/settings"), "utf8");
  const events = [], statuses = [], button = { disabled: false };
  let finishSave, finishLogout, click;
  const context = vm.createContext({
    dialog: { querySelector: () => ({ addEventListener: (_name, handler) => { click = handler; } }) },
    active: () => true, ui: { text: value => value }, setStatus: (_selector, text, error) => statuses.push({ text, error }),
    saveLearning: () => new Promise(resolve => { events.push("save learning"); finishSave = resolve; }),
    flushAppearance: async () => { events.push("save appearance"); },
    logout: () => new Promise(resolve => { events.push("sign out"); finishLogout = resolve; })
  });
  vm.runInContext(source.slice(source.indexOf('    dialog.querySelector(".settings-logout").addEventListener'),
    source.indexOf("    function editLearning()")), context);
  const pending = click({ currentTarget: button });
  await click({ currentTarget: button });
  assert.equal(button.disabled, true);
  assert.match(statuses.at(-1).text, /正在退出登录/);
  assert.deepEqual(events, ["save learning", "save appearance"]);
  finishSave();
  await new Promise(setImmediate);
  assert.equal(events.at(-1), "sign out");
  finishLogout(false);
  await pending;
  assert.equal(button.disabled, false);
  assert.equal(statuses.at(-1).error, true);
  const retry = click({ currentTarget: button });
  finishSave();
  await new Promise(setImmediate);
  finishLogout(true);
  await retry;
  assert.equal(button.disabled, true);
  assert.equal(events.filter(event => event === "sign out").length, 2);
});

test("preference exports include only the selected appearance and learning choices, without credentials or account data", () => {
  const result = preferenceBackup({ version: "1.1.86", date: new Date("2026-10-26T12:00:00Z"),
    appearance: { theme: "mist-blue", token: "private-token", email: "private@example.test" },
    learning: { englishTerms: true, englishAnswers: false, chineseExplanations: true, customInstruction: "先举例，再总结。", password: "private-password", courseFiles: ["private.pdf"] } });
  assert.equal(result.format, "studybridge-preferences");
  assert.equal(result.formatVersion, 1);
  assert.equal(result.exportedAt, "2026-10-26T12:00:00.000Z");
  assert.deepEqual(result.appearance, { theme: "mist-blue" });
  assert.deepEqual(result.learningStyle, { englishTerms: true, englishAnswers: false, chineseExplanations: true, customInstruction: "先举例，再总结。" });
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test("preference exports retain dark mode and its remembered daytime palette", () => {
  const value = preferenceBackup({ version: "1.1.104", appearance: { theme: "celadon", mode: "dark" }, learning: {} });
  assert.deepEqual(value.appearance, { theme: "celadon", mode: "dark" });
});

test("preference exports retain the optional color logo and omit the default monochrome choice", () => {
  const options = { version: "1.1.115", learning: {} };
  assert.deepEqual(preferenceBackup({ ...options, appearance: { theme: "monochrome", mode: "dark", logo: "color" } }).appearance,
    { theme: "monochrome", mode: "dark", logo: "color" });
  assert.deepEqual(preferenceBackup({ ...options, appearance: { theme: "celadon", logo: "monochrome" } }).appearance,
    { theme: "celadon" });
});

function profileHarness() {
  const source = fs.readFileSync(require.resolve("../public/settings"), "utf8");
  const statuses=[], payloads=[], handlers={}, button={disabled:false}, response=Promise.withResolvers();
  const values = {name:"Original",school:"Synthetic"};
  let present=true;
  const context = vm.createContext({
    ui: require("../public/i18n"), active:()=>present, profileDirty:true,
    setStatus:(_selector,text)=>statuses.push(text),
    doc:{defaultView:{FormData:class { constructor(){ return Object.entries(values); } }}},
    form:{querySelector:()=>button,addEventListener:(name,fn)=>{handlers[name]=fn;}},
    refreshUser(){values.name="Saved";},
    saveProfile:input=>{payloads.push(input);return response.promise;}
  });
  vm.runInContext(source.slice(source.indexOf('    form.addEventListener("input"'),
    source.indexOf('    dialog.querySelector(".settings-password-reset").addEventListener')),context);
  return {statuses,payloads,context,values,button,response,
    leave:()=>{present=false;}, submit:()=>handlers.submit({preventDefault(){}}),
    edit:name=>{values.name=name;handlers.input();}};
}

test("settings profile save preserves newer changes and submits once while pending",async()=>{
  const h=profileHarness();
  const first=h.submit(), duplicate=h.submit();
  h.edit("Second draft");
  h.response.resolve();
  await Promise.all([first,duplicate]);
  assert.equal(h.payloads.length,1);
  assert.equal(h.payloads[0].name,"Original");
  assert.equal(h.values.name,"Second draft");
  assert.equal(h.context.profileDirty,true);
  assert.match(h.statuses.at(-1),/未保存/);
  assert.equal(h.button.disabled,false);
});

test("settings profile rejects a disposed form and suppresses late errors after switching users",async()=>{
  const h=profileHarness();
  const first=h.submit();
  const before=h.statuses.length;
  h.leave();
  h.response.reject(Error("private detail"));
  await first;
  await h.submit();
  assert.equal(h.statuses.length,before);
  assert.equal(h.payloads.length,1);
});

test("settings profile leaves the current form and retry available after a save failure",async()=>{
  const h=profileHarness();
  const first=h.submit();
  h.response.reject(Error("offline"));
  await first;
  assert.equal(h.button.disabled,false);
  assert.equal(h.values.name,"Original");
  assert.equal(h.statuses.at(-1),"offline");
  await h.submit();
  assert.equal(h.payloads.length,2);
});

function workspaceProfileHarness() {
  const source = fs.readFileSync(require.resolve("../public/app"),"utf8");
  const state = {user:{id:"alice",membershipTier:"plus",role:"student"}}, writes=[];
  const c = vm.createContext({state,ui:require("../public/i18n"),api:async(path,options)=>{
    writes.push({path,name:options.body.name});
    return {user:{id:"alice",name:options.body.name,profile:{},membershipTier:"standard"}};
  }});
  vm.runInContext(source.slice(source.indexOf("  let settingsProfileSave ="),source.indexOf("  const adminMembershipPending =")),c);
  return {state,writes,save:c.saveWorkspaceProfile};
}

test("photo preparation and settings use one submission order without replacing newer membership",async()=>{
  const h=workspaceProfileHarness(), photo=Promise.withResolvers(), started=Promise.withResolvers();
  const first=h.save(()=>{started.resolve();return photo.promise;});
  const second=h.save(()=>({name:"Settings"}));
  await started.promise;
  assert.equal(h.writes.length,0);
  photo.resolve({name:"Photo"});
  await Promise.all([first,second]);
  assert.deepEqual(h.writes.map(row=>row.name),["Photo","Settings"]);
  assert.equal(h.state.user.name,"Settings");
  assert.equal(h.state.user.membershipTier,"plus");
});

test("switching accounts during photo preparation cancels both old writes, and a new save can proceed",async()=>{
  const h=workspaceProfileHarness(), photo=Promise.withResolvers(), started=Promise.withResolvers();
  const first=h.save(()=>{started.resolve();return photo.promise;});
  const second=h.save(()=>({name:"Queued"}));
  await started.promise;
  h.state.user={id:"bob"};
  photo.resolve({name:"Photo"});
  const results=await Promise.allSettled([first,second]);
  assert.deepEqual(results.map(result=>result.status),["rejected","rejected"]);
  assert.equal(h.writes.length,0);
  h.state.user={id:"alice"};
  await h.save(()=>({name:"Next"}));
  assert.equal(h.state.user.name,"Next");
});

test("profile saves the confirmed crop while processing the cover separately", async () => {
  const avatar = { files: [] }, cover = { files: ["cover"] };
  const button = { textContent: "Save", isConnected: true };
  const fields = { profileAvatarFile: avatar, profileCoverFile: cover };
  const saved = await require("../public/settings").saveProfilePage(button, {
    field: id => fields[id],
    pendingAvatars: new WeakMap([[avatar, "square"]]),
    current: () => true,
    prepareProfileImage: async (file, kind) => {
      assert.equal(file, "cover");
      assert.equal(kind, "cover");
      return "wide";
    },
    save: async prepare => {
      assert.equal(avatar.disabled, true);
      const values = await prepare();
      assert.equal(values.avatarUrl, "square");
      assert.equal(values.backgroundUrl, "wide");
    }
  });
  assert.equal(saved, true);
  assert.equal(avatar.disabled, false);
});
