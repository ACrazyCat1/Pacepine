import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { forecast, matches, searchGuide, type Goal } from '../shared.ts'
import { changes, goalInput, Store, AppError } from './store.ts'

async function result(fn: () => unknown) {
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(await fn()) }] }
  } catch (error) {
    const text = error instanceof AppError || error instanceof z.ZodError ? error.message : 'Could not save goal'
    return { isError: true, content: [{ type: 'text' as const, text }] }
  }
}

export async function mcp(store: Store, req: IncomingMessage, res: ServerResponse, body: unknown) {
  const server = new McpServer({ name: 'pacepine', title: 'Pacepine', version: '1.0.0' })
  const summarize = (g: Goal) => ({ ...g, forecast: forecast(g, store.today()) })
  const readOnly = { readOnlyHint: true }
  server.registerTool('list_goals', {
    description: 'List categories, goals and forecasts. All dates use the workspace time zone. ' + searchGuide,
    inputSchema: { query: z.string().max(500).optional() }, annotations: readOnly
  }, ({ query = '' }) => result(async () => {
    const { today, zone, goals, categories } = await store.cachedState()
    return { today, zone, categories, goals: goals.filter(g => matches(g, query, categories, today))
      .map(g => {
        const { history, steps, notes, ...summary } = summarize(g)
        return summary
      }) }
  }))
  server.registerTool('get_goal', {
    description: 'Get a goal with milestone IDs, history, completion times, version, projected date and required daily pace.',
    inputSchema: { id: z.uuid() }, annotations: readOnly
  }, ({ id }) => result(() => summarize(store.get(id))))
  server.registerTool('create_goal', {
    description: 'Plan a goal. Use a title and optional notes, categoryId from list_goals, started and due (YYYY-MM-DD), optional dueTime (HH:mm in workspace time). Optionally group steps with miniGoals [{id,title}] and matching miniGoalId on each step. Supply steps as [{text}] for a checklist OR progress, target and unit for a measured goal (default 0/100 %).',
    inputSchema: goalInput.shape
  }, data => result(() => summarize(store.write(data))))
  server.registerTool('update_goal', {
    description: 'Patch a goal. Include the latest version to prevent overwriting edits. Set progress as an absolute value, completed to check or reopen, stepId and stepDone to check a milestone, dueTime to null to clear the time, or due to null to remove a deadline. Reorder milestones by sending steps in display order. Set miniGoalId to a group ID or null to ungroup. Replacing steps requires the full list with existing IDs for steps to keep.',
    inputSchema: { id: z.uuid(), ...changes.shape }
  }, ({ id, ...data }) => result(() => summarize(store.write(data, id))))
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => { void server.close() })
  await server.connect(transport)
  await transport.handleRequest(req, res, body)
}
