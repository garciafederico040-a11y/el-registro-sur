const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AnthropicPkg = require('@anthropic-ai/sdk');
const Anthropic = AnthropicPkg.default || AnthropicPkg;

function crearMotorReelsYClaude(deps) {
  const {
    app,
    obtenerBrowserSingleton,
    llamarGroqChat,
    llamarSerperApi,
    enviarMensajeTelegram,
    responderCallbackTelegram,
    armarNoticiaDesdeCandidata,
    configSistema,
    TELEGRAM_TOKEN,
    EDITOR_CHAT_ID,
    PUBLIC_BASE_URL,
    noticiasEnviadasRadar,
    esTemaRepetido,
    registrarTemaEnviado
  } = deps;

  const ANTHROPIC_API_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
  const CREATOMATE_API_KEY = (process.env.CREATOMATE_API_KEY || '').trim();
  const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_KEY || '').trim();
  const SUPABASE_TABLA = (process.env.SUPABASE_PUBLICACIONES_TABLE || 'publicaciones_ers').trim();

  const DOMINIOS_BLOQUEADOS = (process.env.DOMINIOS_BLOQUEADOS || '')
    .split(',')
    .map(d => d.trim().toLowerCase())
    .filter(Boolean);

  const anthropic = ANTHROPIC_API_KEY ? new Anthropic({ apiKey: ANTHROPIC_API_KEY }) : null;

  const clavesYaPublicadas = new Set();
  const colaPreaprobacionReels = new Map();
  const colaRevisionReels = new Map();
  let ultimoReelEstado = null;

  // Carga tu logo.png real en base64 para incrustarlo en la vista previa 9:16
  let logoBase64 = '';
  try {
    const rutaLogo = path.join(__dirname, 'logo.png');
    if (fs.existsSync(rutaLogo)) {
      logoBase64 = `data:image/png;base64,${fs.readFileSync(rutaLogo).toString('base64')}`;
    }
  } catch (e) {}

  // ==========================================================================
  // 1. AHORRO DE TOKENS: HISTORIAL SUPABASE + FILTRO RÁPIDO (0 TOKENS)
  // ==========================================================================

  function normalizarUrl(u = '') {
    try {
      const parsed = new URL(String(u || '').trim());
      parsed.search = '';
      parsed.hash = '';
      return parsed.toString().toLowerCase().replace(/\/+$/, '');
    } catch (e) {
      return String(u || '').trim().toLowerCase().replace(/\/+$/, '');
    }
  }

  function construirClavesUnicas({ url = '', videoUrl = '', mediaId = '', titulo = '' }) {
    const claves = [];
    const u1 = normalizarUrl(url);
    const u2 = normalizarUrl(videoUrl);
    if (u1) claves.push(`url:${u1}`);
    if (u2) claves.push(`vid:${u2}`);
    if (mediaId) claves.push(`mid:${String(mediaId).trim().toLowerCase()}`);
    const tema = String(titulo || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/).filter(w => w.length > 3).slice(0, 6).sort().join('_');
    if (tema) claves.push(`tema:${tema}`);
    return claves;
  }

  async function existeEnSupabase(claves = []) {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !claves.length) return false;
    try {
      const lista = claves.map(c => `"${c.replace(/"/g, '')}"`).join(',');
      const endpoint = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLA}?select=clave_unica&clave_unica=in.(${encodeURIComponent(lista)})&limit=1`;
      const resp = await fetch(endpoint, {
        signal: AbortSignal.timeout(4000),
        headers: { apikey: SUPABASE_SERVICE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` }
      });
      if (!resp.ok) return false;
      const rows = await resp.json();
      return Array.isArray(rows) && rows.length > 0;
    } catch (e) {
      return false;
    }
  }

  async function guardarEnSupabase({ claves = [], tipo = '', titulo = '', url = '' }) {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !claves.length) return;
    try {
      const filas = claves.map(clave_unica => ({
        clave_unica,
        tipo,
        titulo: String(titulo || '').slice(0, 240),
        url_origen: String(url || '').slice(0, 500),
        publicado_en: new Date().toISOString()
      }));
      await fetch(`${SUPABASE_URL}/rest/v1/${SUPABASE_TABLA}?on_conflict=clave_unica`, {
        method: 'POST',
        signal: AbortSignal.timeout(4000),
        headers: {
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates',
          apikey: SUPABASE_SERVICE_KEY,
          Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`
        },
        body: JSON.stringify(filas)
      });
    } catch (e) {}
  }

  async function verificarContenidoYaSubido({ url = '', videoUrl = '', mediaId = '', titulo = '' }) {
    const claves = construirClavesUnicas({ url, videoUrl, mediaId, titulo });
    for (const c of claves) {
      if (clavesYaPublicadas.has(c)) return true;
    }
    if (titulo && (noticiasEnviadasRadar.has(titulo) || esTemaRepetido(titulo))) {
      return true;
    }
    if (await existeEnSupabase(claves)) {
      claves.forEach(c => clavesYaPublicadas.add(c));
      return true;
    }
    return false;
  }

  async function registrarContenidoPublicado({ url = '', videoUrl = '', mediaId = '', titulo = '', tipo = '' }) {
    const claves = construirClavesUnicas({ url, videoUrl, mediaId, titulo });
    claves.forEach(c => clavesYaPublicadas.add(c));
    if (titulo) registrarTemaEnviado(titulo);
    await guardarEnSupabase({ claves, tipo, titulo, url: url || videoUrl });
  }

  function evaluarFiltroRapidoSinTokens({ titulo = '', resumen = '', url = '', videoUrl = '', duracionSeg = 0 }) {
    const urlCheck = `${url} ${videoUrl}`.toLowerCase();
    for (const dom of DOMINIOS_BLOQUEADOS) {
      if (urlCheck.includes(dom)) {
        return { pasa: false, motivo: `Dominio bloqueado (${dom})` };
      }
    }
    const textoFull = `${titulo} ${resumen}`.trim();
    if (!videoUrl) {
      const palabras = textoFull.split(/\s+/).filter(w => w.length > 2);
      if (palabras.length < 4) {
        return { pasa: false, motivo: 'Texto muy corto para noticia/flyer' };
      }
    }
    if (videoUrl && Number(duracionSeg || 0) > 180) {
      return { pasa: false, motivo: 'Video mayor a 3 minutos' };
    }
    if (/hor[óo]scopo|quiniela|loter[íi]a|crucigrama|efem[ée]rides|receta|tarot/i.test(textoFull)) {
      return { pasa: false, motivo: 'Contenido de relleno no prioritario' };
    }
    return { pasa: true, motivo: 'OK' };
  }

  function detectarRubroReel(texto = '') {
    const norm = String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (/(politica|congreso|senado|diputados|presidente|milei|gobernador|vidal|intendente|elecciones|dnu|ley|justicia|corte|economia|inflacion|dolar|tarifas|paritaria)/.test(norm)) {
      return 'POLÍTICA';
    }
    if (/(farandula|espectaculo|show|tv|streaming|stream|artista|cantante|influencer|escandalo|romance|separacion|gran hermano|wanda|icardi|china suarez|tinelli|de brito|lam|paparazzi)/.test(norm)) {
      return 'FARÁNDULA';
    }
    if (/(caleta olivia|santa cruz|patagonia|ruta 3|comodoro|rio gallegos|urgente|alerta|corte|policial)/.test(norm)) {
      return 'REGIONAL / IMPORTANTE';
    }
    return 'IMPORTANTE / VIRAL';
  }

  function evaluarCompatibilidadLateral({ width = 0, height = 0, duration = 0 } = {}) {
    if (Number(duration || 0) > 95) {
      return { compatible: false, motivo: 'Video largo para panel lateral' };
    }
    if (Number(width || 0) > 0 && Number(height || 0) > 0 && (Number(width) / Number(height)) > 1.35) {
      return { compatible: false, motivo: 'Video apaisado (conviene encabezado superior)' };
    }
    return { compatible: true, motivo: 'Proporción compatible con panel lateral' };
  }

  // ==========================================================================
  // 2. CEREBRO CLAUDE PRINCIPAL + RESPALDO AUTOMÁTICO GROQ + AUDITORÍA IA
  // ==========================================================================

  function extraerJsonPlano(txt) {
    const limpio = String(txt || '').trim();
    const m = limpio.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('Respuesta sin JSON válido');
    return JSON.parse(m[0]);
  }

  async function llamarClaudeConRespaldoGroq(systemPrompt, userMessage, maxTokens = 2200) {
    if (anthropic) {
      try {
        const resp = await anthropic.messages.create({
          model: 'claude-sonnet-4-20250514',
          max_tokens: maxTokens,
          temperature: 0.25,
          system: systemPrompt || undefined,
          messages: [{ role: 'user', content: userMessage }]
        });
        const text = resp.content
          .filter(b => b.type === 'text')
          .map(b => b.text)
          .join('\n')
          .trim();
        return extraerJsonPlano(text);
      } catch (e) {
        console.error('Aviso Claude (cayendo a Groq):', e.message);
      }
    }
    const msgs = [];
    if (systemPrompt) msgs.push({ role: 'system', content: systemPrompt });
    msgs.push({ role: 'user', content: userMessage });
    return await llamarGroqChat(msgs);
  }

  async function curarYAuditarReelConClaude({ titulo = '', rubro = '', videoUrl = '', videoMeta = {}, layoutForzado = '' }) {
    const compat = evaluarCompatibilidadLateral(videoMeta);
    const tieneMarcaAjena = Boolean(videoMeta.tieneMarcaAjena);
    const layoutSugerido = layoutForzado || (tieneMarcaAjena ? 'reel_tapado' : (compat.compatible ? 'reel_lateral' : 'reel_superior'));

    const systemPrompt = `Sos el Editor Jefe y Auditor de EL REGISTRO SUR (@elregistrosur - "El sur tiene registro"), medio de Caleta Olivia, Santa Cruz y Argentina.
PERSONALIDAD: "Con carácter, cero humo". Castellano rioplatense limpio, sin mencionar otros diarios ni programas.
ESTÉTICA REELS: fondo azul petróleo #081b26, texto blanco, acento celeste #00c9ff para 2 a 4 palabras exactas dentro del titular, rojo #ff3b3b SOLO para urgencias reales (jamás farándula).
REGLAS:
- 1 solo video por publicación.
- Titular gancho corto de 4 a 7 palabras en MAYÚSCULAS (ej: "NO PUEDE SER: ...", "INSÓLITO EN ...", "ESTÁ PASANDO ESTO", o frase periodística directa).
- "destacar" debe ser una frase EXACTA contenida dentro de "titulo".
- Si el video no es compatible con panel lateral, usá "reel_superior". Si trae logo de otro medio, usá "reel_tapado".
Devolvé ÚNICAMENTE JSON válido.`;

    const userPrompt = `Armá y auditá este Reel individual:
Rubro: ${rubro}
Tema/Referencia: ${titulo}
Video URL: ${videoUrl}
Compatible lateral: ${compat.compatible} (${compat.motivo})
Tiene marca ajena: ${tieneMarcaAjena}
Layout sugerido: ${layoutSugerido}

JSON exacto:
{
  "categoria": "${rubro}",
  "titulo": "TITULAR GANCHO EN MAYÚSCULAS (4 A 7 PALABRAS)",
  "destacar": "FRASE EXACTA DENTRO DEL TITULO",
  "bajada": "Bajada corta y clara de 12 a 18 palabras.",
  "layout_reel": "${layoutSugerido}",
  "urgente": false,
  "auditoria_nota": "Breve verificación de tono, veracidad y encuadre.",
  "copy_redes": "Copy atractivo y limpio para Instagram Reels y Facebook con cierre de @elregistrosur y 6 hashtags (#reels #noticias #elregistrosur #caletaolivia #santacruz ...)."
}`;

    const data = await llamarClaudeConRespaldoGroq(systemPrompt, userPrompt, 1100);
    if (!compat.compatible && data.layout_reel === 'reel_lateral' && layoutForzado !== 'reel_lateral') {
      data.layout_reel = 'reel_superior';
    }
    if (rubro === 'FARÁNDULA') data.urgente = false;
    return data;
  }

  // ==========================================================================
  // 3. RENDER MP4 EN LA NUBE (CREATOMATE) + VISTA PREVIA 2K 9:16 (PUPPETEER)
  // ==========================================================================

  async function renderizarMp4EnCreatomate({ videoUrl, titulo, destacar, layout_reel, urgente }) {
    if (!CREATOMATE_API_KEY || !videoUrl) return null;
    // Solo dispara a Creatomate si es URL directa de video (.mp4/.mov) o si configuraste un template ID propio
    const templateId = (
      layout_reel === 'reel_tapado' ? process.env.CREATOMATE_TEMPLATE_TAPADO :
      layout_reel === 'reel_lateral' ? process.env.CREATOMATE_TEMPLATE_LATERAL :
      process.env.CREATOMATE_TEMPLATE_SUPERIOR
    ) || '';

    const accent = urgente ? '#ff3b3b' : '#00c9ff';
    let payload;

    if (templateId) {
      payload = {
        template_id: templateId,
        modifications: {
          'Video': videoUrl,
          'Titular': titulo,
          'Destacar': destacar,
          'ColorAcento': accent
        }
      };
    } else {
      // RenderScript JSON dinámico (0.3s entrada animada + barra #00c9ff + cierre 1.2s #081b26)
      const esLateral = layout_reel === 'reel_lateral';
      const esTapado = layout_reel === 'reel_tapado';
      const elements = [
        { type: 'shape', path: 'M 0 0 L 100 0 L 100 100 L 0 100 Z', fill_color: '#081b26', width: '100%', height: '100%' },
        {
          type: 'video',
          source: videoUrl,
          x: esLateral ? '28%' : '50%',
          y: esLateral ? '50%' : (esTapado ? '50%' : '65%'),
          width: esLateral ? '56%' : '100%',
          height: esLateral ? '100%' : (esTapado ? '100%' : '70%'),
          fit: 'cover'
        },
        {
          type: 'text',
          text: titulo,
          font_family: 'Staatliches',
          font_size: esLateral ? '5.2 vmin' : '6.8 vmin',
          fill_color: '#ffffff',
          background_color: esTapado ? '#081b26' : 'rgba(8,27,38,0)',
          x: esLateral ? '78%' : '50%',
          y: esLateral ? '46%' : (esTapado ? '18%' : '15%'),
          width: esLateral ? '38%' : '88%',
          x_alignment: esLateral ? '0%' : '50%',
          animations: [{ type: 'text-slide', time: 0, duration: 0.3, easing: 'quadratic-out' }]
        },
        // Barra de progreso fina en celeste #00c9ff
        {
          type: 'shape',
          path: 'M 0 0 L 100 0 L 100 100 L 0 100 Z',
          fill_color: accent,
          x: '0%',
          y: '99.5%',
          x_anchor: '0%',
          width: '100%',
          height: '4 px',
          animations: [{ type: 'wipe', time: 0, duration: '100%', direction: 'right' }]
        },
        // Cierre corto de marca 1.2s al final del clip
        {
          type: 'composition',
          time: 'end - 1.2',
          duration: 1.2,
          elements: [
            { type: 'shape', path: 'M 0 0 L 100 0 L 100 100 L 0 100 Z', fill_color: '#081b26', width: '100%', height: '100%' },
            { type: 'text', text: 'EL REGISTRO SUR', font_family: 'Staatliches', font_size: '8 vmin', fill_color: '#ffffff', y: '47%' },
            { type: 'text', text: 'El sur tiene registro • @elregistrosur', font_family: 'Montserrat', font_size: '3.2 vmin', fill_color: '#00c9ff', y: '54%' }
          ]
        }
      ];

      if (esTapado) {
        elements.push({
          type: 'text',
          text: 'EL REGISTRO SUR',
          font_family: 'Staatliches',
          font_size: '3.2 vmin',
          fill_color: '#ffffff',
          background_color: '#081b26',
          background_border_radius: '8 px',
          x: '24%',
          y: '55%'
        });
        elements.push({
          type: 'text',
          text: 'elregistrosur',
          font_family: 'Montserrat',
          font_weight: '700',
          font_size: '3.2 vmin',
          fill_color: '#ffffff',
          background_color: '#081b26',
          background_border_radius: '8 px',
          x: '24%',
          y: '72%'
        });
      }

      payload = {
        source: {
          output_format: 'mp4',
          width: 1080,
          height: 1920,
          frame_rate: 30,
          elements
        }
      };
    }

    try {
      const resp = await fetch('https://api.creatomate.com/v1/renders', {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${CREATOMATE_API_KEY}`
        },
        body: JSON.stringify(payload)
      });
      if (!resp.ok) return null;
      const renders = await resp.json();
      const r0 = Array.isArray(renders) ? renders[0] : renders;
      return r0?.url || null;
    } catch (e) {
      return null;
    }
  }

  async function renderizarPreviewReel2K({ titulo, destacar, categoria, layout_reel = 'reel_superior', urgente = false, fotoFondoUrl = '' }) {
    const browser = await obtenerBrowserSingleton();
    const page = await browser.newPage();
    try {
      await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 2 });
      const accent = urgente ? '#ff3b3b' : '#00c9ff';
      const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const titEsc = esc(String(titulo || 'ACTUALIDAD EN EL REGISTRO SUR').toUpperCase());
      const desEsc = esc(String(destacar || '').toUpperCase());
      const titHtml = desEsc && titEsc.includes(desEsc)
        ? titEsc.replace(desEsc, `<span style="color:${accent}">${desEsc}</span>`)
        : titEsc;

      const selloErsSvg = `
        <div style="width:148px;height:148px;border-radius:50%;background:rgba(8,27,38,0.92);border:2px solid rgba(255,255,255,0.35);display:flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:0 10px 26px rgba(0,0,0,0.5);">
          <div style="font-family:'Staatliches',sans-serif;font-size:52px;color:#fff;line-height:0.95;letter-spacing:2px;">ERS</div>
          <div style="width:80px;height:3px;background:#fff;margin:5px 0 8px 0;"></div>
          <div style="width:28px;height:28px;border-radius:50%;border:2px solid #fff;display:flex;align-items:center;justify-content:center;color:#fff;font-size:16px;">✦</div>
          <div style="font-family:'Montserrat',sans-serif;font-size:11px;font-weight:800;color:#fff;margin-top:2px;">S</div>
        </div>`;

      const logoHtml = logoBase64
        ? `<img src="${logoBase64}" style="height:58px;object-fit:contain;" />`
        : `<div style="display:flex;flex-direction:column;"><span style="font-family:'Staatliches',sans-serif;font-size:32px;color:#fff;letter-spacing:1px;">EL REGISTRO SUR</span><span style="font-family:'Montserrat',sans-serif;font-size:14px;color:rgba(255,255,255,0.85);">El sur tiene registro</span></div>`;

      const bgMediaStyle = fotoFondoUrl
        ? `background:url('${fotoFondoUrl}') center/cover no-repeat;`
        : `background:radial-gradient(circle at 50% 45%, #12364c 0%, #06141d 100%);`;

      let bodyHtml = '';
      if (layout_reel === 'reel_lateral') {
        bodyHtml = `
          <div style="display:flex;width:1080px;height:1920px;background:#081b26;position:relative;">
            <div style="width:610px;height:1920px;position:relative;${bgMediaStyle}">
              <div style="position:absolute;bottom:74px;left:38px;">${selloErsSvg}</div>
            </div>
            <div style="width:470px;height:1920px;background:#081b26;padding:64px 36px;display:flex;flex-direction:column;justify-content:center;gap:28px;border-left:3px solid ${accent};">
              <div style="align-self:flex-start;background:#fff;color:#081b26;font-weight:800;font-size:16px;padding:6px 14px;letter-spacing:1.2px;">${esc(categoria || 'REEL')}</div>
              <div style="font-family:'Staatliches',sans-serif;font-size:66px;line-height:0.96;color:#fff;text-transform:uppercase;">${titHtml}</div>
              <div style="margin-top:12px;">${logoHtml}</div>
              <div style="font-size:18px;color:rgba(255,255,255,0.72);font-weight:600;">//@elregistrosur</div>
            </div>
            <div style="position:absolute;bottom:0;left:0;width:65%;height:6px;background:${accent};"></div>
          </div>`;
      } else if (layout_reel === 'reel_tapado') {
        bodyHtml = `
          <div style="width:1080px;height:1920px;position:relative;${bgMediaStyle}">
            <div style="position:absolute;top:290px;left:95px;">${selloErsSvg}</div>
            <div style="position:absolute;top:120px;left:64px;right:64px;background:rgba(8,27,38,0.92);border-left:6px solid ${accent};padding:22px 28px;border-radius:10px;">
              <div style="font-family:'Staatliches',sans-serif;font-size:62px;line-height:0.98;color:#fff;">${titHtml}</div>
            </div>
            <div style="position:absolute;top:1035px;left:95px;background:#081b26;padding:10px 22px;border-radius:8px;display:flex;align-items:center;gap:12px;border:1px solid rgba(255,255,255,0.22);">
              <span style="font-family:'Staatliches',sans-serif;font-size:28px;color:#fff;letter-spacing:1px;">EL REGISTRO SUR</span>
              <span style="color:#00c9ff;font-size:20px;">✦</span>
            </div>
            <div style="position:absolute;top:1360px;left:52px;display:flex;align-items:center;gap:14px;">
              <div style="transform:scale(0.62);transform-origin:left center;">${selloErsSvg}</div>
              <div style="background:#081b26;padding:12px 24px;border-radius:10px;font-weight:800;font-size:26px;color:#fff;margin-left:-46px;">elregistrosur</div>
            </div>
            <div style="position:absolute;bottom:0;left:0;width:65%;height:6px;background:${accent};"></div>
          </div>`;
      } else {
        bodyHtml = `
          <div style="width:1080px;height:1920px;background:#081b26;display:flex;flex-direction:column;position:relative;">
            <div style="height:590px;background:#081b26;padding:110px 68px 34px 68px;display:flex;flex-direction:column;justify-content:space-between;">
              <div style="font-family:'Staatliches',sans-serif;font-size:84px;line-height:0.94;color:#fff;text-transform:uppercase;">${titHtml}</div>
              <div style="display:flex;align-items:center;justify-content:space-between;">
                ${logoHtml}
                <span style="font-size:22px;color:rgba(255,255,255,0.58);font-weight:600;">//@elregistrosur</span>
              </div>
            </div>
            <div style="flex:1;position:relative;${bgMediaStyle}">
              <div style="position:absolute;top:42px;left:42px;transform:scale(0.85);transform-origin:top left;">${selloErsSvg}</div>
            </div>
            <div style="position:absolute;bottom:0;left:0;width:65%;height:6px;background:${accent};"></div>
          </div>`;
      }

      const html = `<!DOCTYPE html><html><head>
        <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;700;800&family=Staatliches&display=swap" rel="stylesheet">
        <style>*{margin:0;padding:0;box-sizing:border-box;font-family:'Montserrat',sans-serif;} body{width:1080px;height:1920px;overflow:hidden;background:#081b26;}</style>
      </head><body><div id="reel-root">${bodyHtml}</div></body></html>`;

      await page.setContent(html, { waitUntil: 'networkidle0', timeout: 15000 });
      await page.evaluate(() => document.fonts.ready);
      const el = await page.$('#reel-root');
      return await el.screenshot({ type: 'png' });
    } finally {
      try { await page.close(); } catch (e) {}
    }
  }

  // ==========================================================================
  // 4. PRE-FILTRO POR LINK (0 TOKENS) + BUSCADOR ACTIVO DE REELS VIRALES
  // ==========================================================================

  async function enviarPreaprobacionLinkReel({ titulo = '', url = '', videoUrl = '', mediaId = '', videoMeta = {} }) {
    const id = crypto.randomBytes(6).toString('hex');
    const rubro = detectarRubroReel(`${titulo} ${videoUrl}`);
    const compat = evaluarCompatibilidadLateral(videoMeta);

    colaPreaprobacionReels.set(id, {
      id,
      rubro,
      titulo,
      url,
      videoUrl,
      mediaId,
      videoMeta,
      creadoEn: Date.now()
    });

    const texto = [
      `🎬 REEL CANDIDATO (${rubro}) — 0 TOKENS GASTADOS`,
      `Revisá si el video sirve antes de editar:`,
      ``,
      `📌 Tema: ${titulo || 'Clip viral de actualidad'}`,
      `📐 Encuadre: ${compat.compatible ? 'Apto panel lateral' : 'Superior recomendado (' + compat.motivo + ')'}`,
      ``,
      `🔗 Link original:`,
      `${videoUrl}`
    ].join('\n');

    await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: EDITOR_CHAT_ID,
        text: texto.slice(0, 4050),
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Sirve, armar Reel', callback_data: `reel_ok:${id}` },
              { text: '❌ Descartar (0 tokens)', callback_data: `reel_no:${id}` }
            ]
          ]
        }
      })
    });

    return { id, rubro };
  }

  async function buscarReelsViralesYPreaprobar(limite = 3) {
    const query = '(site:instagram.com/reel/ OR site:tiktok.com/ OR site:youtube.com/shorts/) ("Milei" OR "política argentina" OR "Wanda" OR "China Suárez" OR "Gran Hermano" OR "farándula" OR "Santa Cruz" OR "Caleta Olivia" OR "urgente argentina")';
    const dataS = await llamarSerperApi('search', { q: query, gl: 'ar', hl: 'es', num: 10, tbs: 'qdr:d' });
    if (!dataS || !Array.isArray(dataS.organic)) return 0;

    let enviados = 0;
    for (const item of dataS.organic) {
      if (enviados >= limite) break;
      const link = item.link || '';
      const tit = (item.title || item.snippet || '').replace(/\s*\|\s*Instagram|\s*-\s*YouTube/gi, '').trim();
      if (!link || !tit) continue;

      const yaExiste = await verificarContenidoYaSubido({ url: link, videoUrl: link, titulo: tit });
      if (yaExiste) continue;

      await enviarPreaprobacionLinkReel({ titulo: tit, url: link, videoUrl: link });
      enviados++;
    }
    return enviados;
  }

  async function armarYEnviarReelFinal(dataReel, layoutForzado = '') {
    const pieza = await curarYAuditarReelConClaude({
      titulo: dataReel.titulo,
      rubro: dataReel.rubro,
      videoUrl: dataReel.videoUrl,
      videoMeta: dataReel.videoMeta || {},
      layoutForzado
    });

    const [previewBuffer, mp4Url] = await Promise.all([
      renderizarPreviewReel2K({
        titulo: pieza.titulo,
        destacar: pieza.destacar,
        categoria: pieza.categoria,
        layout_reel: pieza.layout_reel,
        urgente: Boolean(pieza.urgente),
        fotoFondoUrl: dataReel.fotoFondoUrl || ''
      }),
      renderizarMp4EnCreatomate({
        videoUrl: dataReel.videoUrl,
        titulo: pieza.titulo,
        destacar: pieza.destacar,
        layout_reel: pieza.layout_reel,
        urgente: Boolean(pieza.urgente)
      })
    ]);

    const revId = crypto.randomBytes(6).toString('hex');
    const registro = {
      id: revId,
      ...dataReel,
      pieza,
      mp4Url,
      previewBuffer,
      creadoEn: Date.now()
    };
    colaRevisionReels.set(revId, registro);
    ultimoReelEstado = registro;

    const caption = [
      `🎬 REEL EDITADO Y AUDITADO (${pieza.layout_reel.toUpperCase()})`,
      `🛡️ Auditoría Claude: ${pieza.auditoria_nota || 'OK'}`,
      mp4Url ? `🎥 MP4 Creatomate listo: ${mp4Url}` : `🔗 Video origen: ${dataReel.videoUrl}`,
      ``,
      `📝 Copy redes:`,
      `${pieza.copy_redes || pieza.bajada}`
    ].join('\n').slice(0, 1015);

    const form = new FormData();
    form.append('chat_id', EDITOR_CHAT_ID);
    form.append('photo', new Blob([previewBuffer], { type: 'image/png' }), 'reel_2k.png');
    form.append('caption', caption);
    form.append('reply_markup', JSON.stringify({
      inline_keyboard: [
        [
          { text: '🚀 Publicar Reel IG/FB', callback_data: `pubreel_ok:${revId}` },
          { text: '🗑️ Descartar', callback_data: `pubreel_no:${revId}` }
        ],
        [
          { text: '⬆️ Superior', callback_data: `reellayout:${revId}:reel_superior` },
          { text: '➡️ Lateral', callback_data: `reellayout:${revId}:reel_lateral` },
          { text: '🛡️ Tapado ERS', callback_data: `reellayout:${revId}:reel_tapado` }
        ]
      ]
    }));

    await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendPhoto`, { method: 'POST', body: form });
    return registro;
  }

  // ==========================================================================
  // 5. MANEJADOR DE CALLBACKS Y COMANDOS DE REELS DESDE TELEGRAM
  // ==========================================================================

  async function manejarEventoTelegramReels(texto = '', callbackId = '') {
    const cmd = texto.trim().toLowerCase();

    if (cmd === '.reels') {
      if (callbackId) await responderCallbackTelegram(callbackId, 'Buscando Reels virales (0 tokens)...');
      const cant = await buscarReelsViralesYPreaprobar(3);
      if (cant === 0) {
        await enviarMensajeTelegram('🔎 No se encontraron Reels nuevos (todos los detectados ya figuran publicados).');
      }
      return true;
    }

    if (['.reelsup', '.reellateral', '.reeltapado'].includes(cmd)) {
      if (!ultimoReelEstado) {
        await enviarMensajeTelegram('⚠️ Todavía no hay ningún Reel activo. Mandá .reels o pegá un link de video.');
        return true;
      }
      const mapa = { '.reelsup': 'reel_superior', '.reellateral': 'reel_lateral', '.reeltapado': 'reel_tapado' };
      await armarYEnviarReelFinal(ultimoReelEstado, mapa[cmd]);
      return true;
    }

    if (texto.startsWith('reel_no:') || texto.startsWith('reel_ok:')) {
      const [accion, id] = texto.split(':');
      const item = colaPreaprobacionReels.get(id);
      if (callbackId) await responderCallbackTelegram(callbackId, accion === 'reel_no' ? 'Descartado (0 tokens)' : 'Editando Reel con Claude...');
      if (!item) {
        await enviarMensajeTelegram('⚠️ Ese video ya expiró o fue procesado.');
        return true;
      }
      colaPreaprobacionReels.delete(id);
      if (accion === 'reel_no') {
        await enviarMensajeTelegram(`🗑️ Video descartado (0 tokens): ${item.titulo || item.videoUrl}`);
        return true;
      }
      const repetido = await verificarContenidoYaSubido({ url: item.url, videoUrl: item.videoUrl, mediaId: item.mediaId, titulo: item.titulo });
      if (repetido) {
        await enviarMensajeTelegram('⏭️ Este video ya figuraba publicado. Cancelado sin gastar tokens.');
        return true;
      }
      await armarYEnviarReelFinal(item);
      return true;
    }

    if (texto.startsWith('reellayout:')) {
      const [, id, nuevoLayout] = texto.split(':');
      const reg = colaRevisionReels.get(id) || ultimoReelEstado;
      if (callbackId) await responderCallbackTelegram(callbackId, `Cambiando a ${nuevoLayout}...`);
      if (!reg) return true;
      await armarYEnviarReelFinal(reg, nuevoLayout);
      return true;
    }

    if (texto.startsWith('pubreel_no:') || texto.startsWith('pubreel_ok:')) {
      const [accion, id] = texto.split(':');
      const reg = colaRevisionReels.get(id);
      if (callbackId) await responderCallbackTelegram(callbackId, accion === 'pubreel_no' ? 'Descartado' : 'Enviando Reel a Make...');
      if (!reg) {
        await enviarMensajeTelegram('⚠️ Ese Reel ya fue procesado.');
        return true;
      }
      colaRevisionReels.delete(id);
      if (accion === 'pubreel_no') {
        await enviarMensajeTelegram(`🗑️ Reel descartado: ${reg.pieza?.titulo || ''}`);
        return true;
      }
      await registrarContenidoPublicado({ url: reg.url, videoUrl: reg.videoUrl, mediaId: reg.mediaId, titulo: reg.pieza?.titulo || reg.titulo, tipo: 'reel_individual' });
      const webhookUrl = configSistema.makeWebhookUrl || (process.env.MAKE_WEBHOOK_URL || '').trim();
      if (webhookUrl) {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ok: true,
            publicar: true,
            tipo: 'reel_individual',
            archivos_por_post: 1,
            layout_reel: reg.pieza.layout_reel,
            video_url: reg.mp4Url || reg.videoUrl,
            video_origen_url: reg.videoUrl,
            url_preview_916: `${PUBLIC_BASE_URL}/ultimo-reel.png?t=${Date.now()}`,
            categoria: reg.pieza.categoria,
            titulo: reg.pieza.titulo,
            copy: reg.pieza.copy_redes,
            copy_completo: reg.pieza.copy_redes
          })
        }).catch(() => {});
      }
      await enviarMensajeTelegram(`✅ REEL APROBADO, GUARDADO EN HISTORIAL Y ENVIADO A MAKE:\n"${reg.pieza.titulo}"`);
      return true;
    }

    return false;
  }

  // ==========================================================================
  // 6. ENDPOINTS HTTP + REGLA DE PUBLICACIONES SEPARADAS + RADAR DE REELS
  // ==========================================================================

  app.get('/ultimo-reel.png', (req, res) => {
    if (!ultimoReelEstado?.previewBuffer) return res.status(404).send('Sin preview de Reel en memoria.');
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'no-store');
    res.send(ultimoReelEstado.previewBuffer);
  });

  app.post('/api/marcar-publicado', async (req, res) => {
    try {
      const { url = '', videoUrl = '', mediaId = '', titulo = '', tipo = 'existente' } = req.body || {};
      await registrarContenidoPublicado({ url, videoUrl, mediaId, titulo, tipo });
      res.json({ ok: true, registrado: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post('/api/reel-candidato', async (req, res) => {
    try {
      const { titulo = '', resumen = '', url = '', videoUrl = '', video_url = '', mediaId = '', videoMeta = {}, forzar = false } = req.body || {};
      const linkVideo = String(videoUrl || video_url || '').trim();
      if (!linkVideo) return res.status(400).json({ ok: false, error: 'Falta videoUrl' });

      const filtro = evaluarFiltroRapidoSinTokens({ titulo, resumen, url, videoUrl: linkVideo, duracionSeg: videoMeta.duration || 0 });
      if (!forzar && !filtro.pasa) return res.json({ ok: true, omitido: true, tokens_gastados: 0, motivo: filtro.motivo });

      const yaSubido = await verificarContenidoYaSubido({ url, videoUrl: linkVideo, mediaId, titulo });
      if (!forzar && yaSubido) return res.json({ ok: true, omitido: true, tokens_gastados: 0, motivo: 'Ya publicado antes' });

      const pre = await enviarPreaprobacionLinkReel({ titulo, url, videoUrl: linkVideo, mediaId, videoMeta });
      res.json({ ok: true, estado: 'ESPERANDO_PREAPROBACION_LINK', tokens_gastados: 0, id: pre.id, rubro: pre.rubro });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Ingesta unificada: si trae foto + video, SIEMPRE separa en 2 publicaciones independientes
  app.post('/api/ingestar-contenido', async (req, res) => {
    try {
      const { noticia = {}, videoUrl = '', video_url = '', videoMeta = {}, forzar = false } = req.body || {};
      const linkVideo = String(videoUrl || video_url || '').trim();

      const filtro = evaluarFiltroRapidoSinTokens({
        titulo: noticia.titulo || '',
        resumen: noticia.resumen || '',
        url: noticia.url || '',
        videoUrl: linkVideo,
        duracionSeg: videoMeta.duration || 0
      });
      if (!forzar && !filtro.pasa) return res.json({ ok: true, omitido: true, tokens_gastados: 0, motivo: filtro.motivo });

      const yaSubido = await verificarContenidoYaSubido({
        url: noticia.url || '',
        videoUrl: linkVideo,
        mediaId: noticia.mediaId || videoMeta.mediaId || '',
        titulo: noticia.titulo || ''
      });
      if (!forzar && yaSubido) return res.json({ ok: true, omitido: true, tokens_gastados: 0, motivo: 'Ya publicado antes' });

      const generados = [];

      // Publicación 1 (individual): Placa si trae nota/foto
      if (noticia.titulo && (noticia.fotoUrl || !linkVideo)) {
        const armada = await armarNoticiaDesdeCandidata({
          titulo: noticia.titulo,
          link: noticia.url || '',
          medio: 'EL REGISTRO SUR',
          categoriaOrigen: 'regional',
          fotoRss: noticia.fotoUrl || '',
          bajadaRss: noticia.resumen || '',
          fechaPub: new Date().toISOString(),
          antiguedadTexto: 'Recién ingresado',
          antiguedadMinutos: 5,
          consensoMedios: 1
        }, false, false);
        if (armada) {
          generados.push({ publicacion: 1, tipo: 'placa_individual', archivos_por_post: 1, titulo: armada.noticiaIA.titulo });
        }
      }

      // Publicación 2 (individual y separada): Reel vía pre-filtro 0 tokens
      if (linkVideo) {
        const pre = await enviarPreaprobacionLinkReel({
          titulo: noticia.titulo || 'Clip viral',
          url: noticia.url || '',
          videoUrl: linkVideo,
          mediaId: videoMeta.mediaId || noticia.mediaId || '',
          videoMeta
        });
        generados.push({ publicacion: generados.length + 1, tipo: 'reel_individual', archivos_por_post: 1, id: pre.id, estado: 'ESPERANDO_PREAPROBACION_LINK' });
      }

      res.json({ ok: true, regla: '1 archivo por posteo simple (publicaciones separadas)', items: generados });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Radar automático de Reels virales cada 2 horas (pausa nocturna 01:00 a 07:00 hs, 0 tokens hasta tu OK)
  setInterval(async () => {
    try {
      const ahoraAR = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Argentina/Rio_Gallegos' }));
      const hora = ahoraAR.getHours();
      if (hora >= 1 && hora < 7) return;
      await buscarReelsViralesYPreaprobar(2);
    } catch (e) {}
  }, 2 * 60 * 60 * 1000);

  // [SLOT FUTURO]: acá enchufaremos el módulo del bot conductor que habla la noticia (estilo La Gaceta de Santa Cruz)

  return {
    llamarClaudeConRespaldoGroq,
    verificarContenidoYaSubido,
    registrarContenidoPublicado,
    evaluarFiltroRapidoSinTokens,
    enviarPreaprobacionLinkReel,
    manejarEventoTelegramReels,
    claudeActivo: Boolean(anthropic),
    creatomateActivo: Boolean(CREATOMATE_API_KEY)
  };
}

module.exports = { crearMotorReelsYClaude };
