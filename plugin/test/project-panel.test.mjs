import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, mkdtempSync, rmSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { ProjectStore, COORDINATOR } from "../lib/store.js"
import { Actions } from "../lib/actions.js"

let client
const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8")
runInNewContext(source, { window: { __ModuleLoader__: { load(definition) { client = definition.factory(() => ({})) } } } })
const plain = x => JSON.parse(JSON.stringify(x))

test("outside the studio the assistant is a minimal mark: ring and dot in DSH's tokens, the state only in the dot and a quiet motion", () => {
  assert.equal(client.MARK_STATE.look, "working"); assert.equal(client.MARK_STATE.happy, "done"); assert.equal(client.MARK_STATE.sleeping, "idle"); assert.equal(client.MARK_STATE.ask, "neutral")
  assert.match(source, /if \(!look\) return h\(TacitMark, \{ size, state: face \}\)/, "no look passed (sidebar, header, note icons) draws the mark")
  assert.match(source, /\.mp4-tmark-done \.mp4-tmark-dot\{fill:var\(--dsw-alias-state-success-primary/)
  assert.match(source, /\.mp4-tmark-arc\{stroke:var\(--dsw-alias-state-business-primary/)
  assert.match(source, /prefers-reduced-motion:reduce\)\{\.mp4-tmark-arc/)
  assert.doesNotMatch(source, /look-art|lookArtKey/, "the drawn characters are gone")
})

test("the task panel takes DSH's own tokens, so it follows DSH's theme", () => {
  assert.match(source, /\.mp4-tabpane \.mp4-tgroups\{--mp4-fg:var\(--dsw-alias-label-primary/)
  const block = source.slice(source.indexOf(".mp4-recent{"), source.indexOf(".mp4-task-manage{"))
  assert.doesNotMatch(block, /#f76b15|--rx-gray-\d/, "no colour of our own and no Radix greys in the panel")
})

test("file cards say how long ago as Claude Projects does", () => {
  const now = 1_800_000_000_000
  assert.equal(client.shortAgo(now - 10e3, now), "刚刚")
  assert.equal(client.shortAgo(now - 5 * 60e3, now), "5分钟")
  assert.equal(client.shortAgo(now - 3 * 3600e3, now), "3小时")
  assert.equal(client.shortAgo(now - 26 * 3600e3, now), "1天")
  assert.equal(client.shortAgo(now - 20 * 86400e3, now), "2周")
  assert.equal(client.shortAgo(now - 90 * 86400e3, now), "3个月")
  assert.equal(client.shortAgo(0, now), "")
})

test("the strip shows the newest files, and a task row hangs the last file it delivered", () => {
  const files = [{ id: "a", at: 1 }, { id: "b", at: 3 }, { id: "c", at: 2 }, { id: "d", at: 4 }]
  assert.deepEqual(plain(client.recentFiles(files)).map(f => f.id), ["d", "b", "c"])
  assert.deepEqual(plain(client.recentFiles(undefined)), [])
  const project = { files }
  assert.equal(client.taskOutput(project, { attachments: [{ fileId: "a" }, { fileId: "c" }] }).id, "c")
  assert.equal(client.taskOutput(project, { attachments: [{ fileId: "a" }, { fileId: "gone" }] }).id, "a", "a file no longer listed is skipped")
  assert.equal(client.taskOutput(project, {}), null)
})

test("a task that is on but not running a turn is 空闲, only when the server says so", () => {
  const threads = [
    { id: "run", state: "working", experience: { execution: { active: true } } },
    { id: "idle", state: "working", experience: { execution: { active: false } } },
    { id: "queued", state: "working", experience: { execution: { active: false, phase: "queued" } } },
    { id: "bare", state: "working" },
  ]
  assert.deepEqual(plain(client.taskGroups(threads)).map(g => [g.label, g.items.map(t => t.id)]), [["进行中", ["run", "queued", "bare"]], ["空闲", ["idle"]]])
})

test("the owner can rename a task; an empty or overlong name is refused", t => {
  const root = mkdtempSync(join(tmpdir(), "mira-rename-task-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new ProjectStore(root, { warn() {} }); store.load()
  store.append("p1", { type: "project.created", name: "P", instructions: "", nonce: "n1", members: [{ id: "owner", kind: "human", name: "我" }, { id: COORDINATOR, kind: "assistant", role: "coordinator", name: "项目助理" }] })
  store.append("p1", { type: "thread.opened", threadId: "t1", title: "旧名字", brief: "", assignee: COORDINATOR, priority: "P2", checklist: [], by: { kind: "assistant", id: COORDINATOR } })
  const actions = new Actions(store, { deliver() {}, status: () => "idle", childrenOf: () => [], memberModel: () => null })
  actions.ownerUpdateThread({ projectId: "p1", threadId: "t1", title: "  新的\n名字 " })
  assert.equal(store.get("p1").threads.get("t1").title, "新的 名字")
  assert.throws(() => actions.ownerUpdateThread({ projectId: "p1", threadId: "t1", title: "   " }), /任务名/)
  assert.throws(() => actions.ownerUpdateThread({ projectId: "p1", threadId: "t1", title: "x".repeat(81) }), /任务名/)
  assert.equal(store.get("p1").threads.get("t1").title, "新的 名字")
})

test("the new panel keeps to the design rules: fonts 14/16, no stacked suggestions", () => {
  assert.match(source, /\.mp4-sugs\.mp4-dock-sugs\{flex-wrap:nowrap;overflow-x:auto/)
  assert.match(source, /h\(RecentFiles, \{ project, sessionId \}\)/)
  assert.match(source, /`\$\{g\.label\} · \$\{g\.items\.length\}`/)
})
