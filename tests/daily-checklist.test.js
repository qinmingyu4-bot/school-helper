const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const daily = require('../public/daily-checklist');
const batch = require('../lib/schedule-batch');
const management = require('../public/schedule-management');
const { StudyBridgeDatabase } = require('../lib/database');
const row = (id, extra = {}) => ({ id, docId: id, courseId: 'math', title: id, kind: 'DDL', startsAt: '2026-11-13T18:00', timeZone: 'Asia/Shanghai', ...extra });

test('today aggregates courses, separates events, preserves due-day visibility and leaves backlog for explicit planning', () => {
  const items = [row('essay', { courseId: 'english', plannedDate: '2026-11-12' }), row('future', { startsAt: '2026-11-20T18:00', plannedDate: '2026-11-13' }), row('old', { startsAt: '2026-11-10T18:00' }), row('review', { kind: 'EVENT', learningTopicId: 'topic' }), row('lecture', { kind: 'LEC' }), row('exam', { title: 'Final exam' }), row('club', { kind: 'EVENT' })];
  const m = daily.model(items, '2026-11-13');
  assert.deepEqual(m.tasks.map(i => i.id), ['essay', 'future', 'review']);
  assert.deepEqual(m.overdue.map(i => i.id), ['old']);
  assert.deepEqual(m.events.map(i => i.id), ['lecture', 'exam', 'club']);
  assert.equal(new Set(m.tasks.map(i => i.id)).size, m.tasks.length);
});

test('plans keep deadlines and learning links; quantity completion and undo stay consistent', () => {
  const source = row('assignment', { learningTopicId: 'topic', notes: 'original', goalTarget: 20, goalProgress: 12 });
  const planned = management.applyPatch(source, { plannedDate: '2026-11-15' });
  assert.equal(planned.startsAt, source.startsAt);
  assert.equal(planned.learningTopicId, 'topic');
  assert.equal(planned.notes, 'original');
  const completed = management.applyPatch(planned, { goalProgress: 20 });
  assert.ok(completed.completedAt);
  assert.equal(management.applyPatch(completed, { completed: false }).goalProgress, 0);
  assert.equal(management.applyPatch(completed, { goalProgress: 19 }).completedAt, '');
  assert.throws(() => management.applyPatch(source, { goalProgress: 21 }));
  assert.throws(() => management.applyPatch(source, { plannedDate: '2026-02-30' }));
  assert.throws(() => management.applyPatch(source, { completed: 'true' }));
  assert.throws(() => management.applyPatch(source, { goalTarget: 30 }));
  assert.throws(() => management.applyPatch(row('class', { kind: 'LEC' }), { completed: true }));
});

test('untimed goals move with their calendar date without changing task semantics', () => {
  const goal = row('goal', { checklist: true, untimed: true, plannedDate: '2026-11-13', startsAt: '2026-11-13T23:59', kind: 'EVENT' });
  const moved = management.applyPatch(goal, { plannedDate: '2026-11-14' });
  assert.equal(moved.startsAt, '2026-11-14T23:59');
  const calendarEdit = management.applyPatch(moved, { date: '2026-11-16', startTime: '09:00' });
  assert.equal(calendarEdit.plannedDate, '2026-11-16');
  assert.equal(daily.model([calendarEdit], '2026-11-16').tasks.length, 1);
});

test('real course storage, reload, edits and access isolation share the schedule record', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-daily-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const db = new StudyBridgeDatabase(); db.local.file = path.join(directory, 'db.json');
  await db.createCourse({ id: 'math', userId: 'alice', name: 'Mathematics' });
  await db.createCourse({ id: 'private', userId: 'bob', name: 'Private' });
  const normalize = courseId => batch.normalizeBatch({ timeZone: 'Asia/Shanghai', items: [{ title: 'Review 20 cards', kind: 'EVENT', courseId, course: 'Mathematics', startsAt: '2026-11-13T23:59', checklist: true, untimed: true, plannedDate: '2026-11-13', goalTarget: 20, goalProgress: 0 }] });
  const saved = await db.importScheduleBatch('alice', normalize('math'));
  assert.equal(saved.records[0].courseId, 'math');
  await assert.rejects(db.importScheduleBatch('alice', normalize('private')), /Course not found/);
  const docId = saved.records[0].id;
  const change = { operation: 'edit', items: [{ courseId: 'math', docId }], patch: { goalProgress: 20 } };
  await assert.rejects(db.manageScheduleItems('bob', change));
  await db.manageScheduleItems('alice', change);
  const restarted = new StudyBridgeDatabase(); restarted.local.file = db.local.file;
  const items = batch.storedItems(await restarted.listCourses('alice'), await restarted.listDocuments('alice', 'math'), 'alice');
  assert.equal(items.length, 1); assert.equal(items[0].goalProgress, 20); assert.ok(items[0].completedAt);
  assert.equal(daily.model(items, '2026-11-13').done, 1);
  await restarted.manageScheduleItems('alice', { ...change, patch: { completed: false, plannedDate: '2026-11-14' } });
  assert.equal(batch.storedItems(await restarted.listCourses('alice'), await restarted.listDocuments('alice', 'math'), 'alice')[0].startsAt, '2026-11-14T23:59');
});

test('today follows local midnight, including both Canadian daylight-saving transitions', t => {
  const original = process.env.TZ;
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  try {
    // Independent expectations for the same instant on different calendar days.
    for (const [zone, instant, expected] of [
      ['UTC', '2026-12-14T02:30Z', '2026-12-14'],
      ['America/Toronto', '2026-12-14T02:30Z', '2026-12-13'],
      ['America/Toronto', '2026-12-14T04:59:59Z', '2026-12-13'],
      ['America/Toronto', '2026-12-14T05:00Z', '2026-12-14'],
      ['Asia/Shanghai', '2026-12-14T15:59:59Z', '2026-12-14'],
      ['Asia/Shanghai', '2026-12-14T16:00Z', '2026-12-15'],
      ['America/Toronto', '2026-03-08T06:59Z', '2026-03-08'],
      ['America/Toronto', '2026-03-08T07:00Z', '2026-03-08'],
      ['America/Toronto', '2026-11-01T05:30Z', '2026-11-01'],
      ['America/Toronto', '2026-11-01T06:30Z', '2026-11-01']
    ]) {
      process.env.TZ = zone;
      t.mock.timers.setTime(Date.parse(instant));
      const items = ['2026-12-13','2026-12-14','2026-12-15','2026-03-08','2026-11-01']
        .map(date => row(date, { startsAt:date+'T18:00', timeZone:zone }));
      const view = daily.model(items);
      assert.equal(view.today,expected,zone+' '+instant);
      assert.deepEqual(view.tasks.map(task=>task.id),[expected],zone+' '+instant);
      assert.ok(daily.render(items, []).includes('data-day="'+expected+'"'),zone+' '+instant);
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test('render escapes imported content and exposes course and learning links in both languages', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T02:30Z') });
  const ui = require('../public/i18n');
  const items = [row('x', { title: '<script>alert(1)</script>', learningTopicId: 'topic', course: 'Math' })];
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = require('../public/schedule-import').todayInZone(zone);
  items[0].timeZone = zone;
  items[0].startsAt = today + 'T18:00';
  assert.deepEqual(daily.model(items).tasks.map(item => item.id), ['x']);
  const zh = daily.render(items, [{ id: 'math', name: 'Math' }]);
  assert.ok(zh.includes('data-day="'+today+'"'));
  assert.ok(!zh.includes('<script>')); assert.match(zh, /data-action="select-course"/); assert.match(zh, /learning-start/);
  ui.setLanguage('en');
  try { assert.match(daily.render(items, []), /Today's|Today/); } finally { ui.setLanguage('zh-CN'); }
});

test('both checklist views move completed tasks to the bottom and keep timed work in chronological order', () => {
  const today = '2026-12-11';
  const now = Date.parse(require('../public/schedule-import').toUtc(today + 'T12:00', Intl.DateTimeFormat().resolvedOptions().timeZone));
  const items = [
    row('Task complete earlier', { startsAt: today + 'T14:30', completedAt: today + 'T09:00:00.000Z' }),
    row('Task complete latest', { startsAt: today + 'T15:00', completedAt: today + 'T10:00:00.000Z' }),
    row('Evening deadline', { startsAt: today + 'T20:00' }),
    row('Morning event', { kind: 'EVENT', startsAt: today + 'T09:00' }),
    row('Afternoon event', { kind: 'EVENT', startsAt: today + 'T17:00' }),
    row('Evening event', { kind: 'EVENT', startsAt: today + 'T21:00' })
  ];
  for (const compact of [false, true]) {
    const html = daily.render(items, [], { today, now, compact, completedOpen: true });
    const [pending, completed] = html.split('class="daily-section daily-completed"');
    assert.match(completed, /data-daily-state="completed" open/);
    assert.ok(completed.indexOf('Task complete latest') < completed.indexOf('Task complete earlier'));
    assert.ok(!pending.includes('Task complete earlier'));
    assert.match(completed, /aria-checked="true"/);
    assert.ok(pending.includes('Evening deadline'));
    assert.ok(pending.includes('Afternoon event'));
    if (compact) assert.ok(!pending.includes('Morning event'));
    else {
      assert.ok(pending.indexOf('Afternoon event') < pending.indexOf('Evening deadline'));
      assert.ok(pending.indexOf('Evening deadline') < pending.indexOf('Evening event'));
      assert.ok(pending.includes('Morning event'));
    }
  }
  const eventsOnly = daily.render(items, [], { today, now, filter: 'events' });
  assert.ok(!eventsOnly.includes('Evening deadline'));
  assert.ok(eventsOnly.includes('Afternoon event'));
});

test('the header flags only actionable unfinished deadlines, independent of course, date and filters', () => {
  const ignored = [
    row('complete', { completedAt: '2026-11-13T01:00:00Z' }), row('lecture', { kind: 'LEC' }),
    row('tutorial', { kind: 'TUT' }), row('event', { kind: 'EVENT' }), row('Final exam'),
    row('goal', { kind: 'EVENT', checklist: true }), row('missing date', { startsAt: '' })
  ];
  assert.equal(daily.hasPendingDeadline([]), false);
  assert.equal(daily.hasPendingDeadline(ignored), false);
  const deadlines = [
    row('Past assignment', { startsAt: '2026-11-12T12:00' }),
    row('Current assignment', { courseId: 'other' }),
    row('Future assignment', { kind: 'deadline', startsAt: '2026-11-18T12:00' })
  ];
  for (const item of deadlines) {
    assert.equal(daily.hasPendingDeadline([...ignored, item]), true);
    assert.equal(daily.hasPendingDeadline([...ignored, { ...item, completedAt: '2026-11-13T10:00:00Z' }]), false);
  }
  for (const compact of [true, false]) {
    const html = daily.render(deadlines, [], { today: '2026-11-13', compact });
    for (const item of deadlines) assert.ok(html.includes(`data-doc="${item.docId}"`));
    assert.equal((html.match(/data-action="daily-toggle"/g) || []).length, 3);
    assert.match(html, /0 \/ 1/);
  }
});
