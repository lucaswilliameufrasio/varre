import { serveMcp, type McpTool } from "../../src/mcp.ts"

const small: McpTool = {
  name: "small",
  description: "devolve uma resposta pequena para exercitar o encerramento",
  readOnly: true,
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  run: () => ({ ok: true }),
}

serveMcp("varre-test", "0.0.0", [small])
