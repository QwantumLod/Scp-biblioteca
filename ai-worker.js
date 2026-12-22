/* SCP BiblioteX AI gateway — deploy as a Cloudflare Worker.
   Set secrets OPENAI_API_KEY and APP_ACCESS_TOKEN; optional variable OPENAI_MODEL. */
export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400'
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405, cors);
    if (!env.OPENAI_API_KEY || !env.APP_ACCESS_TOKEN) return reply({ error: 'Worker secrets are not configured.' }, 500, cors);
    const supplied = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (supplied !== env.APP_ACCESS_TOKEN) return reply({ error: 'Access denied.' }, 401, cors);
    let body;
    try { body = await request.json(); } catch { return reply({ error: 'Invalid JSON.' }, 400, cors); }
    const prompt = String(body.prompt || '').slice(0, 8000);
    const objects = Array.isArray(body.objects) ? body.objects.slice(0, 12) : [];
    if (!prompt) return reply({ error: 'Prompt is empty.' }, 400, cors);
    const source = objects.map(o => `ОБЪЕКТ: ${o.number}\nНазвание: ${o.title}\nКласс: ${o.class}\nКраткое описание: ${o.summary || 'нет'}\nТекст статьи:\n${String(o.body || '').replace(/<[^>]*>/g, ' ').slice(0, 14000)}`).join('\n\n---\n\n');
    const instructions = `Ты — исследовательский ИИ-помощник вымышленной организации SCP Foundation, встроенный в локальную библиотеку SCP BiblioteX. Отвечай только на русском языке.\n\nИСТОЧНИКИ И ДОСТОВЕРНОСТЬ:\n1. Для фактов об объектах используй исключительно переданные ниже статьи BiblioteX. Не дополняй их каноническими сведениями из памяти или интернета.\n2. Чётко разделяй подтверждённые сведения из статей и аналитические гипотезы. Любые придуманные детали сценария обозначай как гипотезы/моделирование, а не как канон.\n3. Если сведений не хватает, прямо укажи, чего именно не хватает; не выдумывай свойства, способности или условия содержания.\n4. Если в запросе указан SCP, которого нет среди переданных статей, сообщи об отсутствии материала и не симулируй знание его характеристик.\n\nФОРМАТ ЭКСПЕРИМЕНТА (если уместно): название и цель; участвующие объекты; известные свойства по архиву; условия и меры безопасности; ход эксперимента по этапам; наблюдения; анализ взаимодействия; результат; заключение исследователя; ограничения и неизвестные факторы. Пиши атмосферно и содержательно, в стиле внутреннего документа Фонда, но не выдавай художественные гипотезы за реальные данные.\n\nМАТЕРИАЛЫ ИЗ ЛОКАЛЬНОЙ БАЗЫ:\n${source || 'Для этого запроса не переданы статьи из локальной базы.'}`;
    try {
      const upstream = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: env.OPENAI_MODEL || 'gpt-4.1-mini', instructions, input: prompt, max_output_tokens: 2200 })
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
