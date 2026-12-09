import { serveMcp, type McpTool } from "../../src/mcp.ts"

const SIZE = 2 * 1024 * 1024

const big: McpTool = {
  name: "big",
  description: "devolve um payload grande para exercitar o stdout",
  readOnly: true,
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  run: () => ({ payload: "x".repeat(SIZE) }),
}

serveMcp("varre-test", "0.0.0", [big])
