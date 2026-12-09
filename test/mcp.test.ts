import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { test } from "node:test"

const FIXTURE = fileURLToPath(new URL("./fixtures/mcp-big.ts", import.meta.url))
const SMALL_FIXTURE = fileURLToPath(new URL("./fixtures/mcp-small.ts", import.meta.url))
const SIZE = 2 * 1024 * 1024

interface Reply {
  id: number
  result?: { content?: Array<{ text?: string }> }
}

test("resposta grande não é truncada quando o cliente fecha o stdin", async () => {
  const child = spawn(process.execPath, [FIXTURE], { stdio: ["pipe", "pipe", "pipe"] })
  let output = ""
  let errors = ""
  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (chunk: string) => {
    output += chunk
  })
  child.stderr.setEncoding("utf8")
  child.stderr.on("data", (chunk: string) => {
    errors += chunk
  })

  // Segura a leitura para encher a pipe enquanto o servidor ainda escreve.
  child.stdout.pause()
  const closed = new Promise<number | null>((resolve, reject) => {
    child.on("close", resolve)
    child.on("error", reject)
  })
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`)
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "big", arguments: {} } })}\n`,
  )
  child.stdin.end()

  await new Promise((resolve) => setTimeout(resolve, 300))
  child.stdout.resume()

  const code = await closed
  assert.equal(code, 0, `servidor saiu com ${code}: ${errors}`)

  const lines = output.split("\n").filter((line) => line.trim() !== "")
  let call: Reply | undefined
  for (const line of lines) {
    let message: Reply
    try {
      message = JSON.parse(line) as Reply
    } catch {
      assert.fail(`linha incompleta no stdout: ${line.slice(0, 80)}… (${line.length} bytes)`)
    }
    if (message.id === 2) call = message
  }
  assert.ok(call !== undefined, `sem resposta para tools/call; stdout tem ${output.length} bytes`)
  const text = call.result?.content?.[0]?.text
  assert.ok(typeof text === "string")
  const parsed = JSON.parse(text) as { payload: string }
  assert.equal(parsed.payload.length, SIZE)
  assert.equal(output.length > SIZE, true)
})

test("resposta pequena não deixa o servidor esperando um drain", async () => {
  const child = spawn(process.execPath, [SMALL_FIXTURE], { stdio: ["pipe", "pipe", "pipe"] })
  let output = ""
  let errors = ""
  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (chunk: string) => {
    output += chunk
  })
  child.stderr.setEncoding("utf8")
  child.stderr.on("data", (chunk: string) => {
    errors += chunk
  })

  const closed = new Promise<number | null>((resolve, reject) => {
    child.on("close", resolve)
    child.on("error", reject)
  })
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "small", arguments: {} } })}\n`,
  )
  child.stdin.end()

  const timeout = new Promise<never>((_resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`servidor não encerrou; stdout: ${output.length} bytes`)),
      5_000,
    )
    child.once("close", () => clearTimeout(timer))
  })
  const code = await Promise.race([closed, timeout])
  assert.equal(code, 0, `servidor saiu com ${code}: ${errors}`)

  const lines = output.split("\n").filter((line) => line.trim() !== "")
  assert.equal(lines.length, 1)
  const message = JSON.parse(lines[0] ?? "") as Reply
  assert.equal(message.id, 1)
  assert.deepEqual(JSON.parse(message.result?.content?.[0]?.text ?? "null"), { ok: true })
})
