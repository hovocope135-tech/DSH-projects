import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { lookArt, LOOK_ART_KEYS, LOOK_ART_STATES, LOOK_ART_SIZES } from "../lib/look-art.js"
import { ProjectStore, COORDINATOR } from "../lib/store.js"
import { Actions } from "../lib/actions.js"

let client
const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8")
runInNewContext(source, { window: { __ModuleLoader__: { load(definition) { client = definition.factory(() => ({})) } } } })
const plain = x => JSON.parse(JSON.stringify(x))

test("every drawn character has all six states at all four sizes, and the client and server agree on which looks", () => {
  const files = new Set(readdirSync(new URL("../lib/look-art/", import.meta.url)))
  for (const k of LOOK_ART_KEYS) for (const s of LOOK_ART_STATES) for (const n of LOOK_ART_SIZES) assert.ok(files.has(`${k}-${s}-${n}.webp`), `${k}-${s}-${n}`)
  assert.deepEqual(plain(client.LOOK_ART).map(a => a.key).sort(), [...LOOK_ART_KEYS].sort())
  // Each template wears its own drawing.
  for (const t of client.LOOK_TEMPLATES) assert.equal(client.lookArtKey(t), t.id)
})

test("a look wears a drawing only when colour, body and accessory match one; the eyes do not matter", () => {
  assert.equal(client.lookArtKey({ color: "orange", shape: "block", eyes: "sleepy", accessory: "headphones" }), "orange-block-headphones")
  assert.equal(client.lookArtKey({ color: "orange", shape: "block", eyes: "dot", accessory: "headphones" }), "orange-block-headphones")
  assert.equal(client.lookArtKey({ color: "green", shape: "block", accessory: "headphones" }), null, "other looks keep the pixel figure")
  assert.equal(client.lookArtKey(null), "sprout", "no look yet is the default Tacit")
})

test("the art address picks the state from either face vocabulary and a size sharp on a 2x screen", () => {
  assert.equal(client.lookArtSrc("sprout", "ask", 16), "api/mira-projects/look-art?name=sprout-neutral-32")
  assert.equal(client.lookArtSrc("sprout", "look", 22), "api/mira-projects/look-art?name=sprout-working-64")
  assert.equal(client.lookArtSrc("owl", "happy", 44), "api/mira-projects/look-art?name=owl-done-128")
  assert.equal(client.lookArtSrc("owl", "sleeping", 112), "api/mira-projects/look-art?name=owl-idle-256")
  assert.equal(client.lookArtSrc("owl", "waiting", 400), "api/mira-projects/look-art?name=owl-waiting-256")
})

test("the server hands out only names it knows", () => {
  assert.ok(lookArt("sprout-done-64").length > 100)
  assert.ok(lookArt("orange-block-headphones-error-256").length > 100)
  for (const bad of ["../client.js", "sprout-done-65", "sprout-happy-64", "nobody-done-64", "sprout-done-64.webp", "", null]) assert.equal(lookArt(bad), null, String(bad))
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
