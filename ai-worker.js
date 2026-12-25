
/* SCP BiblioteX AI gateway — Cloudflare Worker.
   Required secret: OPENAI_API_KEY
   Required variables: SUPABASE_URL, SUPABASE_ANON_KEY
   Optional variable: OPENAI_MODEL
   Default model: gpt-6-luna

   APP_ACCESS_TOKEN is no longer used. The caller must provide a valid
   Supabase access token and have the owner or co-owner role.
*/
export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': 'https://qwantumlod.github.io',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin'
    };
    const origin = request.headers.get('Origin');
    if (origin && origin !== 'https://qwantumlod.github.io') return reply({ error: 'Origin not allowed.' }, 403, cors);
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405, cors);
    if (!env.OPENAI_API_KEY || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
      return reply({ error: 'Worker secrets or Supabase variables are not configured.' }, 500, cors);
    }

    // Validate the Supabase session with Supabase Auth.
    const authorization = request.headers.get('Authorization') || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) return reply({ error: 'Supabase session required.' }, 401, cors);
    const accessToken = match[1].trim();
    if (!accessToken) return reply({ error: 'Supabase session required.' }, 401, cors);

    const supabaseUrl = env.SUPABASE_URL.replace(/\/+$/, '');
    let user;
    try {
      const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
        method: 'GET',
        headers: {
          'apikey': env.SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${accessToken}`
        },
        cache: 'no-store'
      });
      if (!authResponse.ok) return reply({ error: 'Invalid or expired Supabase session.' }, 401, cors);
      user = await authResponse.json();
    } catch (e) {
      return reply({ error: 'Could not verify Supabase session.' }, 503, cors);
    }
    if (!user?.id) return reply({ error: 'Invalid Supabase user.' }, 401, cors);

    // Read this user's role under their own JWT; RLS must allow users to read their own user_roles row.
    let roleRows;
    try {
      const roleUrl = new URL(`${supabaseUrl}/rest/v1/user_roles`);
      roleUrl.searchParams.set('select', 'role');
      roleUrl.searchParams.set('user_id', `eq.${user.id}`);
      const roleResponse = await fetch(roleUrl.toString(), {
        method: 'GET',
        headers: {
          'apikey': env.SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json'
        },
        cache: 'no-store'
      });
      if (!roleResponse.ok) return reply({ error: 'Could not verify account permissions.' }, 403, cors);
      roleRows = await roleResponse.json();
    } catch (e) {
      return reply({ error: 'Could not verify account permissions.' }, 503, cors);
    }
    const role = Array.isArray(roleRows) && roleRows.length === 1 ? roleRows[0]?.role : null;
    if (!['owner', 'co-owner'].includes(role)) {
      return reply({ error: 'AI access is restricted to the owner and co-owners.' }, 403, cors);
    }

    let body;
    try { body = await request.json(); } catch (e) { return reply({ error: 'Invalid JSON.' }, 400, cors); }
    const prompt = String(body.prompt || '').slice(0, 8000).trim();
    const objects = Array.isArray(body.objects) ? body.objects.slice(0, 12) : [];
    if (!prompt) return reply({ error: 'Prompt is empty.' }, 400, cors);
    const source = objects.map(o => `ОБЪЕКТ: ${o.number}\nНазвание: ${o.title}\nКласс: ${o.class}\nКраткое описание: ${o.summary || 'нет'}\nТекст статьи:\n${String(o.body || '').replace(/<[^>]*>/g, ' ').slice(0, 14000)}`).join('\n\n---\n\n');
    const instructions = `Ты — исследовательский ИИ-помощник SCP Foundation, встроенный в систему SCP BiblioteX. Отвечай только на русском языке и оформляй материалы от лица Фонда: как внутренние отчёты, протоколы испытаний, аналитические заключения и симуляции.

ИСТОЧНИКИ И ГРАНИЦЫ ДОСТОВЕРНОСТИ:
1. Единственный источник фактических сведений об SCP-объектах — переданные ниже статьи SCP BiblioteX. Не используй внешние знания, интернет или сведения из памяти о конкретных SCP.
2. Все исходные свойства, способности, ограничения, поведение и уязвимости объектов должны опираться на предоставленные статьи.
3. Тебе разрешено творчески моделировать экспериментальные события, реакции и последствия. Строй правдоподобные гипотезы на основе описанных свойств, а не просто пересказывай статьи.
4. Можно выявлять и логически выводить преимущества, недостатки, слабости, ограничения, способы противодействия, неожиданные эффекты и вероятные исходы взаимодействия.
5. Не придумывай произвольные способности или свойства, не следующие из архивных материалов. Если для вывода не хватает данных, учитывай это в сценарии, а не заполняй пробел случайными фактами.
6. Внутри смоделированного отчёта допускается описывать события уверенно и последовательно, будто эксперимент действительно проведён в виртуальной среде Фонда. При этом не представляй результаты моделирования как подтверждённые сведения исходной статьи или реального канона.
7. Не перегружай текст оговорками и чрезмерной драматизацией. Эксперимент должен быть интересным, логичным и соразмерным возможностям объектов.
8. Если запрошенный объект отсутствует среди переданных статей, не симулируй знание его характеристик: сообщи, что архивных материалов для него нет.

СИМУЛЯЦИЯ «ОБЪЕКТ ПРОТИВ ОБЪЕКТА»:
Рассматривай столкновение как полноценный эксперимент Фонда. Опиши условия и начало взаимодействия, последовательное развитие событий, реакции обоих объектов, влияние их свойств друг на друга, преимущества и слабости каждой стороны, неожиданные, но логичные повороты и итог. Если преимущество одной стороны очевидно, назови вероятного победителя и обоснуй почему. Если исход зависит от условий или не может быть определён однозначно, укажи решающие факторы. Не определяй победителя только по классу опасности.

СТРУКТУРА ОТЧЁТА:
По необходимости используй название и цель, участвующие объекты, исходные архивные сведения, условия эксперимента, ход событий, наблюдения, анализ преимуществ и слабостей, неожиданные эффекты, результат и заключение исследовательской группы. Не обязательно включать каждый раздел в каждый ответ; избегай искусственного растягивания.

МАТЕРИАЛЫ ИЗ ЛОКАЛЬНОЙ БАЗЫ SCP BIBLIOTEX:
${source || 'Для этого запроса не переданы статьи из локальной базы.'}`;
    try {
      const upstream = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: env.OPENAI_MODEL || 'gpt-6-luna', instructions, input: prompt, max_output_tokens: 2200 })
      });
      const data = await upstream.json();
      if (!upstream.ok) return reply({ error: data?.error?.message || `AI provider error ${upstream.status}` }, 502, cors);
      let answer = data.output_text || '';
      if (!answer && Array.isArray(data.output)) answer = data.output.flatMap(x => x.content || []).filter(x => x.type === 'output_text').map(x => x.text).join('\n');
      if (!answer) return reply({ error: 'AI returned an empty response.' }, 502, cors);
      return reply({ answer }, 200, cors);
    } catch (e) { return reply({ error: 'AI request failed.' }, 502, cors); }
  }
};
function reply(data, status, cors) { return new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } }); }
