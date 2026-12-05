const OUTPUT = 900;
export function providerConfig(env) {
  const anthropic = env('ANTHROPIC_API_KEY');
  if (anthropic)
    return { kind: 'anthropic', key: anthropic, model: env('ERP_CHAT_MODEL') || 'claude-sonnet-5-5' };
  const openai = env('OPENAI_API_KEY');
  return openai ? { kind: 'openai', key: openai, model: env('ERP_CHAT_MODEL') || 'gpt-4.1-mini' } : null;
}
// Neutral conversation events keep all provider-specific wire formats here.
export function modelAdapter(config, send = fetch) {
  return async ({ system, events, tools, finalRound, signal }) => {
    const anthropic = config.kind === 'anthropic';
    const messages = anthropic ? [] : [{ role: 'system', content: system }];
    for (const e of events) {
      if (e.role === 'results') {
        if (anthropic)
          messages.push({
            role: 'user',
            content: e.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.data })),
          });
        else for (const r of e.results) messages.push({ role: 'tool', tool_call_id: r.id, content: r.data });
      } else if (e.calls) {
        if (anthropic)
          messages.push({
            role: 'assistant',
            content:
              e.providerContent ||
              e.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args })),
          });
        else
          messages.push({
            role: 'assistant',
            content: null,
            tool_calls: e.calls.map((c) => ({
              id: c.id,
              type: 'function',
              function: { name: c.name, arguments: JSON.stringify(c.args) },
            })),
          });
      } else messages.push({ role: e.role, content: e.text });
    }
    const defs = tools.map(({ name, description, parameters }) =>
      anthropic
        ? { name, description, input_schema: parameters }
        : { type: 'function', function: { name, description, parameters } },
    );
    const body = anthropic
      ? { model: config.model, system, max_tokens: OUTPUT, messages }
      : { model: config.model, max_completion_tokens: OUTPUT, messages, store: false };
    if (defs.length) body.tools = defs;
    if (finalRound) body.tool_choice = anthropic ? { type: 'none' } : 'none';
    const res = await send(
      anthropic ? 'https://api.anthropic.com/v1/messages' : 'https://api.openai.com/v1/chat/completions',
      {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: anthropic
          ? { 'content-type': 'application/json', 'x-api-key': config.key, 'anthropic-version': '2023-06-01' }
          : { 'content-type': 'application/json', authorization: 'Bearer ' + config.key },
        body: JSON.stringify(body),
      },
    );
    if (!res.ok) throw Error(res.status === 429 ? 'provider_busy' : 'provider_error');
    const data = await res.json();
    if (anthropic) {
      const content = data.content || [];
      if (data.stop_reason === 'max_tokens') throw Error('answer_limit');
      return {
        providerContent: content,
        text: content
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('\n'),
        calls: content
          .filter((b) => b.type === 'tool_use')
          .map((b) => ({ id: b.id, name: b.name, args: b.input })),
      };
    }
    const choice = data.choices?.[0],
      msg = choice?.message;
    if (!msg || choice.finish_reason === 'length') throw Error('answer_limit');
    return {
      text: msg.content || '',
      calls: (msg.tool_calls || []).map((c) => {
        let args = null;
        try {
          args = JSON.parse(c.function.arguments);
        } catch {}
        return { id: c.id, name: c.function.name, args };
      }),
    };
  };
}
