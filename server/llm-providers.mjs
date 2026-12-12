const providerConfig = {
  Gemini: { key: 'GEMINI_API_KEY', model: 'GEMINI_INSIGHTS_MODEL', defaultModel: 'gemini-3.1-flash-lite' },
  OpenAI: { key: 'OPENAI_API_KEY', model: 'OPENAI_INSIGHTS_MODEL', defaultModel: 'gpt-5.4-mini' },
};

const schema = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    steps: { type: 'array', items: { type: 'string' } },
    citations: { type: 'array', items: { type: 'string' } },
  },
  required: ['answer', 'steps', 'citations'],
  additionalProperties: false,
};

class ProviderError extends Error {
  constructor(state) {
    super(state);
    this.state = state;
  }
}

function settings(provider, env) {
  const config = providerConfig[provider];
  return {
    key: env[config.key]?.trim(),
    model: env[config.model]?.trim() || config.defaultModel,
  };
}

export function availableProviders(env) {
  return Object.keys(providerConfig).filter((provider) => settings(provider, env).key);
}

async function classifyFailure(response) {
  const payload = await response.json().catch(() => null);
  const error = payload?.error;
  const reasons = Array.isArray(error?.details) ? error.details.map((detail) => detail?.reason) : [];
  if (response.status === 401 || response.status === 403 || reasons.includes('API_KEY_INVALID')) return 'credentials_rejected';
  if (response.status === 429) return error?.code === 'insufficient_quota' ? 'quota_exhausted' : 'rate_limited';
  if (response.status === 404) return 'model_unavailable';
  if (response.status >= 500) return 'upstream_unavailable';
  return 'request_rejected';
}

function extractAnswer(result, google) {
  const text = google ? result.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text).join('')
    : result.output?.flatMap((item) => item.content ?? []).filter((item) => item.type === 'output_text').map((item) => item.text).join('');
  let answer;
  try {
    answer = JSON.parse(text);
  } catch {
    throw new ProviderError('unexpected_output');
  }
  if (typeof answer?.answer !== 'string' || !answer.answer.trim() || !Array.isArray(answer.steps) || !Array.isArray(answer.citations)) {
    throw new ProviderError('unexpected_output');
  }
  return {
    answer: answer.answer.trim().slice(0, 2200),
    steps: answer.steps.filter((step) => typeof step === 'string' && step.trim()).slice(0, 3).map((step) => step.slice(0, 350)),
    citations: answer.citations.filter((id) => typeof id === 'string' && /^E\d{1,2}$/.test(id)),
  };
}

export async function callFeedbackModel(provider, instructions, input, env, send = fetch) {
  const { key, model } = settings(provider, env);
  if (!key) throw new ProviderError('not_configured');
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(model)) throw new ProviderError('model_unavailable');
  const google = provider === 'Gemini';
  const url = google ? 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent'
    : 'https://api.openai.com/v1/responses';
  const headers = google ? { 'x-goog-api-key': key } : { Authorization: 'Bearer ' + key };
  const body = google ? {
    systemInstruction: { parts: [{ text: instructions }] },
    contents: [{ role: 'user', parts: [{ text: input }] }],
    generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens: 1600 },
  } : {
    model, store: false, instructions, input,
    ...(model.startsWith('gpt-5.4') ? { reasoning: { effort: 'low' } } : {}),
    max_output_tokens: 1800, text: { format: { type: 'json_schema', name: 'feedback_insights', strict: true, schema } },
  };
  let response;
  try {
    response = await send(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10_000), redirect: 'error',
    });
  } catch (error) {
    throw new ProviderError(error?.name === 'TimeoutError' ? 'timeout' : 'upstream_unavailable');
  }
  if (!response.ok) throw new ProviderError(await classifyFailure(response));
  const result = await response.json().catch(() => null);
  if (!result) throw new ProviderError('unexpected_output');
  return { ...extractAnswer(result, google), model };
}

export async function testModelConnections(env, { probe = false, send = fetch } = {}) {
  return Promise.all(Object.keys(providerConfig).map(async (provider) => {
    const { key, model } = settings(provider, env);
    const result = { provider, model, variable: providerConfig[provider].key };
    if (!key) return { ...result, state: 'not_configured' };
    if (!probe) return { ...result, state: 'configured' };
    try {
      await callFeedbackModel(provider, 'Return a short health-check confirmation. Leave steps and citations empty.',
        'Confirm that the configured model can return a structured response.', env, send);
      return { ...result, state: 'connected' };
    } catch (error) {
      return { ...result, state: error.state ?? 'upstream_unavailable' };
    }
  }));
}
