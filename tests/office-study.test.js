const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EditorState, TextSelection } = require("@tiptap/pm/state");
const { history, undo } = require("@tiptap/pm/history");
const { schema } = require("../lib/office-doc-schema");
global.StudyBridgeI18n = require("../public/i18n");
global.StudyBridgeChatStream = require("../public/chat-stream");
const { selection, valid, write, compose, readReply, width } = require("../public/office-study");

function paper() {
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, [schema.text("Thesis", [schema.mark("bold")])]),
    schema.node("paragraph", null, [schema.text("Private notes")])
  ]);
  const editor = {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, 1, 7), plugins: [history()] }),
    view: { dispatch: tr => { editor.state = editor.state.apply(tr); } },
    commands: { focus: pos => { editor.cursor = pos; } },
    isEditable: true
  };
  return editor;
}

test("Docs sends only explicitly quoted text and never silently truncates the question", () => {
  const e = paper();
  assert.equal(compose("  Question  "), "Question");
  const msg = compose("Question", selection(e));
  assert.match(msg, /Thesis/);
  assert.doesNotMatch(msg, /Private/);
  assert.throws(() => compose("  ", selection(e)));
  assert.equal(compose("a".repeat(4000)).length, 4000);
  assert.throws(() => compose("a".repeat(4000), selection(e)));
});

test("Docs replacement is literal, preserves formatting and supports single-step undo", () => {
  const e = paper(), original = e.state.doc;
  assert.ok(write(e, selection(e), "<b>Example</b>\n第二行"));
  const p = e.state.doc.firstChild;
  assert.equal(p.firstChild.text, "<b>Example</b>");
  assert.equal(p.firstChild.marks[0].type.name, "bold");
  assert.equal(p.child(1).type.name, "hardBreak");
  assert.equal(p.lastChild.text, "第二行");
  assert.equal(e.state.doc.lastChild.textContent, "Private notes");
  assert.ok(undo(e.state, e.view.dispatch));
  assert.ok(e.state.doc.eq(original));
});

test("Docs rejects a stale revision, a different editor, a closed editor and read-only targets", () => {
  const e = paper(), target = selection(e);
  assert.equal(write(paper(), target, "no"), false);
  e.isEditable = false;
  assert.equal(write(e, target, "no"), false);
  e.isEditable = true;
  e.isDestroyed = true;
  assert.equal(valid(e, target), false);
  e.isDestroyed = false;
  e.view.dispatch(e.state.tr.insertText("New ", 9));
  assert.equal(write(e, target, "no"), false);
  assert.equal(e.state.doc.lastChild.textContent, "New Private notes");
});

test("Docs allows moving the cursor during generation, but never replaces multiple blocks", () => {
  const e = paper(), target = selection(e);
  e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, 9)));
  assert.equal(selection(e), null);
  assert.ok(valid(e, target));
  e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, 1, 11)));
  assert.equal(selection(e).single, false);
  assert.equal(write(e, selection(e), "no"), false);
  assert.ok(write(e, { editor:e, doc:e.state.doc, from:11, to:11 }, "💡"));
  assert.equal(e.state.doc.lastChild.textContent, "Pr💡ivate notes");
});

test("Docs uses the saved server answer, not a temporary stream fragment", async () => {
  let text = "";
  const output = await readReply(new Response('event: delta\ndata: {"text":"预览"}\n\nevent: done\ndata: {"messages":[{},{"content":"已确认"}]}\n\n'), d => text += d);
  assert.equal(text, "预览");
  assert.equal(output.messages[1].content, "已确认");
});

test("Docs never treats partial streams or service errors as a finished response", async () => {
  await assert.rejects(readReply(new Response('event: delta\ndata: {"text":"partial"}\n\n'), () => {}));
  await assert.rejects(readReply(new Response('event: error\ndata: {"error":"quota"}\n\n'), () => {}), /quota/);
});

test("Docs split uses the actual workspace width after navigation and caps dragging", () => {
  assert.equal(width(1220), 403);
  assert.equal(width(1220, 170), 304);
  assert.equal(width(1220, 850), 549);
  assert.equal(width(2200, 1300), 560);
  assert.equal(width(720, 900), 324);
});
