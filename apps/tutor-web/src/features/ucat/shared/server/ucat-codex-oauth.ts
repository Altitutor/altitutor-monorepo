import { CODEX_BASE_URL, getFreshCodexTokens } from '@altitutor/shared/ucat/codex-oauth/server'
import { getServerSupabaseAdmin } from '@/shared/lib/supabase/server'

export type CodexOAuthUsage = {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
} | null

export type CodexOAuthJsonResponse = {
  content: string
  usage: CodexOAuthUsage
  finishReason: string | null
}

export type CodexOAuthUserContentPart =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string; detail?: 'low' | 'high' | 'auto' }

export function buildCodexOAuthRequestBody(params: {
  model: string
  systemPrompt: string
  userPrompt: string
  userContentParts?: CodexOAuthUserContentPart[]
}) {
  const suppliedContent = params.userContentParts?.length
    ? params.userContentParts
    : [{ type: 'input_text' as const, text: params.userPrompt }]
  const content = suppliedContent.some((part) => (
    part.type === 'input_text' && /json/iu.test(part.text)
  ))
    ? suppliedContent
    : [{ type: 'input_text' as const, text: 'Return the response as JSON.' }, ...suppliedContent]

  return {
    model: params.model,
    instructions: params.systemPrompt,
    store: false,
    stream: true,
    text: {
      format: { type: 'json_object' as const },
      verbosity: 'low' as const,
    },
    input: [
      {
        role: 'user',
        content,
      },
    ],
  }
}

function normalizeResponsesUsage(raw: unknown): CodexOAuthUsage {
  if (!raw || typeof raw !== 'object') return null
  const usage = raw as {
    input_tokens?: number
    output_tokens?: number
    total_tokens?: number
    prompt_tokens?: number
    completion_tokens?: number
  }
  const prompt = usage.prompt_tokens ?? usage.input_tokens
  const completion = usage.completion_tokens ?? usage.output_tokens
  const total = usage.total_tokens ?? ((prompt ?? 0) + (completion ?? 0) || undefined)
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
  }
}

function extractTextFromCompletedResponse(response: unknown): string {
  if (!response || typeof response !== 'object') return ''
  const output = (response as { output?: unknown }).output
  if (!Array.isArray(output)) return ''
  const parts: string[] = []
  for (const item of output) {
    const content = item && typeof item === 'object' ? (item as { content?: unknown }).content : null
    if (!Array.isArray(content)) continue
    for (const part of content) {
      if (!part || typeof part !== 'object') continue
      const text = (part as { text?: unknown }).text
      if (typeof text === 'string') parts.push(text)
    }
  }
  return parts.join('')
}

async function collectResponsesStream(response: Response): Promise<CodexOAuthJsonResponse> {
  if (!response.body) {
    const json = await response.json()
    return {
      content: extractTextFromCompletedResponse(json),
      usage: normalizeResponsesUsage((json as { usage?: unknown }).usage),
      finishReason: (json as { status?: string }).status ?? null,
    }
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let usage: CodexOAuthUsage = null
  let finishReason: string | null = null

  function processEvent(rawEvent: string) {
    const dataLines = rawEvent
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean)

    for (const dataLine of dataLines) {
      if (dataLine === '[DONE]') continue
      try {
        const event = JSON.parse(dataLine) as {
          type?: string
          delta?: string
          text?: string
          response?: unknown
          usage?: unknown
          error?: { message?: string }
        }

        if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
          content += event.delta
        } else if (event.type === 'response.output_text.done' && typeof event.text === 'string' && !content) {
          content = event.text
        } else if (event.type === 'response.completed' && event.response) {
          if (!content) content = extractTextFromCompletedResponse(event.response)
          usage = normalizeResponsesUsage((event.response as { usage?: unknown }).usage)
          const completed = event.response as {
            status?: string
            incomplete_details?: { reason?: string } | null
          }
          finishReason = completed.incomplete_details?.reason
            ?? completed.status
            ?? 'completed'
        } else if (event.type === 'response.failed') {
          throw new Error(event.error?.message ?? 'Codex response failed')
        } else if (event.usage) {
          usage = normalizeResponsesUsage(event.usage)
        }
      } catch (error) {
        if (error instanceof SyntaxError) continue
        throw error
      }
    }
  }

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const events = buffer.split(/\r?\n\r?\n/u)
    buffer = events.pop() ?? ''
    for (const event of events) processEvent(event)
  }
  buffer += decoder.decode()
  if (buffer.trim()) processEvent(buffer)
  reader.releaseLock()

  return { content, usage, finishReason }
}

export async function callCodexOAuthJson(params: {
  providerId: string
  baseUrl?: string | null
  model: string
  systemPrompt: string
  userPrompt: string
  userContentParts?: CodexOAuthUserContentPart[]
  timeoutMs: number
  signal?: AbortSignal
}): Promise<CodexOAuthJsonResponse> {
  const tokens = await getFreshCodexTokens(getServerSupabaseAdmin(), params.providerId)
  const controller = new AbortController()
  let timedOut = false
  const abortFromCaller = () => controller.abort(params.signal?.reason)
  if (params.signal?.aborted) abortFromCaller()
  else params.signal?.addEventListener('abort', abortFromCaller, { once: true })
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, params.timeoutMs)
  try {
    const response = await fetch(`${(params.baseUrl ?? CODEX_BASE_URL).replace(/\/$/u, '')}/responses`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${tokens.accessToken}`,
        'ChatGPT-Account-Id': tokens.accountId,
        'OpenAI-Beta': 'responses=experimental',
        originator: 'altitutor-ucat-generation',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildCodexOAuthRequestBody(params)),
    })

    if (!response.ok) {
      throw new Error(`Codex OAuth request failed: ${await response.text()}`)
    }

    return collectResponsesStream(response)
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      if (!timedOut && params.signal?.aborted) throw error
      throw new Error(`Codex OAuth request timed out after ${Math.round(params.timeoutMs / 1000)}s`)
    }
    throw error
  } finally {
    clearTimeout(timeout)
    params.signal?.removeEventListener('abort', abortFromCaller)
  }
}
