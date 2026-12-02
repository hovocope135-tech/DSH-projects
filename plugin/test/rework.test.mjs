import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ProjectStore, COORDINATOR, workerKey } from '../lib/store.js'
import { Actions } from '../lib/actions.js'

// r32: a task the owner had delivered goes back to 进行中 as soon as they say something more in it — the worker no longer
// has to remember update_card first. Closed tasks, tasks still 等你, and acceptance lines are left alone.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'mira-rework-'))
  const store = new ProjectStore(root, { warn() {} })
  store.load()
  const delivered = []
  const driver = { deliver: (event, reason) => delivered.push({ type: event.type, to: event.to, reason }), status: () => 'idle' }
  const actions = new Actions(store, driver)
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { projectId } = actions.createProject({ name: '试玩' })
  const project = () => store.get(projectId)
  const { threadId } = actions.openThread(project(), { title: '改登录页', brief: '把登录页改好' })
  const key = workerKey(threadId)
  const thread = () => project().threads.get(threadId)
  const deliver = () => actions.updateCard(project(), key, {
    state: 'review_ready', summary: '登录页 v1 已交付',
    checklist: [{ text: '页面能打开', done: true }],
  })
  return { store, delivered, actions, projectId, project, threadId, key, thread, deliver }
}

test('the owner saying something more in a delivered task takes it back to work, and the card quotes them', t => {
  const f = fixture(t)
  f.deliver()
  assert.equal(f.thread().state, 'review_ready')
  f.actions.mirrorNativeMessage({ projectId: f.projectId, threadId: f.threadId, text: '再加一个红色的登录按钮' })
  assert.equal(f.thread().state, 'working')
  assert.match(f.thread().summary, /用户追加了描述.*再加一个红色的登录按钮/)
  // The platform's own flip wakes nobody: the owner's message is what wakes the worker.
  const rework = f.project().events.filter(e => e.type === 'thread.updated' && e.patch?.state === 'working')
  assert.equal(rework.length, 1)
  assert.deepEqual(rework[0].to, [])
})

test('the task page counts too, and only the words the owner typed land in the summary', t => {
  const f = fixture(t)
  f.deliver()
  f.actions.ownerPost({ projectId: f.projectId, threadId: f.threadId, text: '标题改成微信登录', typed: '标题改成微信登录' })
  assert.equal(f.thread().state, 'working')
  assert.match(f.thread().summary, /微信登录/)
})

test('the coordinator relaying the owner\'s words into a delivered task restarts the work; relaying its own words does not', t => {
  const f = fixture(t)
  f.deliver()
  f.actions.relay(f.project(), COORDINATOR, { toKey: f.key, text: '我看了一遍，没问题' })
  assert.equal(f.thread().state, 'review_ready')
  const said = f.actions.mirrorNativeChat({ projectId: f.projectId, text: '登录页再加个忘记密码链接' })
  f.actions.relay(f.project(), COORDINATOR, { toKey: f.key, text: '用户说登录页再加个忘记密码链接', cite_message_ids: [said.messageId] })
  assert.equal(f.thread().state, 'working')
  assert.match(f.thread().summary, /忘记密码链接/)
})

test('acceptance, a waiting question and a closed task are not rework', t => {
  const f = fixture(t)
  f.deliver()
  f.actions.mirrorNativeMessage({ projectId: f.projectId, threadId: f.threadId, text: '验收通过' })
  assert.equal(f.thread().state, 'review_ready')
  // A task in 等你 waits for the answer, not for a new version.
  f.actions.updateCard(f.project(), f.key, { state: 'working', summary: '在改按钮' })
  f.actions.requestDecision(f.project(), f.key, { question: '按钮用哪种红？', options: [{ label: '品牌红' }, { label: '橘红' }], recommended: 0 })
  assert.equal(f.thread().state, 'blocked')
  f.actions.mirrorNativeMessage({ projectId: f.projectId, threadId: f.threadId, text: '顺便把页脚也改了' })
  assert.equal(f.thread().state, 'blocked')
  // Delivering again is a delivery again; accepted tasks stay closed.
  f.actions.answerDecision({ projectId: f.projectId, decisionId: f.store.pendingDecisions(f.project(), f.threadId)[0].id, chosen: 0 })
  f.deliver()
  assert.equal(f.thread().state, 'review_ready')
  f.actions.updateCard(f.project(), f.key, { state: 'done', summary: '登录页 v2 已交付（用户在线程里口头验收）' })
  f.actions.ownerPost({ projectId: f.projectId, threadId: f.threadId, text: '再改一下' })
  assert.equal(f.thread().state, 'done')
})