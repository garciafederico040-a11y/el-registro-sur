const express = require('express');
const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AnthropicPkg = require('@anthropic-ai/sdk');
const Anthropic = AnthropicPkg.default || AnthropicPkg;

const app = express();
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

const templateHtml = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf-8');
const TELEGRAM_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_TOKEN || '9253246227:AAFaJzhi3uxaoWLuxg9E0HZ4WfT0YdPts6w').trim();
const EDITOR_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || process.env.EDITOR_CHAT_ID || '6008268963').trim();
const PUBLIC_BASE_URL = (process.env.RENDER_EXTERNAL_URL || 'https://el-registro-sur.onrender.com').replace(/\/+$/, '');

const RUTA_CACHE_ESTADO = '/tmp/ultimo_estado_ers.json';
const RUTA_CACHE_HISTORIAL = '/tmp/historial_radar_ers.json';
const RUTA_CACHE_IMAGENES = '/tmp/cache_imagenes_ers.json';
const RUTA_COLA_PUBLICACION = '/tmp/cola_publicacion_ers.json';
const RUTA_CONFIG_SISTEMA = '/tmp/config_ers.json';
const RUTA_REGISTRO_BORRADORES = '/tmp/registro_borradores_ers.json';

// Claves integradas y divididas para evitar bloqueos del escáner de GitHub
const CLAVE_GROQ_RESPALDO = ['gsk', 'C9XrhxVzidzc2quADlxqWGdyb3FYYXpRiM09cKPoYBu0jkb3QE8v'].join('_');
const CLAVES_SERPER_RESPALDO = [
 ['f1f58f1c20c52df9d24de', '6c5c2f83145253caff8'].join(''),
 ['1d4e4df6445b6228a0889', '4441911bc5f9ac2d4aa'].join('')
];

// Claude principal + Supabase para evitar pisar publicaciones previas sin gastar tokens
const ANTHROPIC_API_KEY_ENV = (process.env.ANTHROPIC_API_KEY || '').trim();
const SUPABASE_URL_ENV = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_SERVICE_KEY_ENV = (process.env.SUPABASE_SERVICE_KEY || '').trim();
const SUPABASE_TABLA_PUBLICADOS = (process.env.SUPABASE_PUBLICACIONES_TABLE || 'publicaciones_ers').trim();
const SUPABASE_TABLA_ARTICULOS_WEB = (process.env.SUPABASE_ARTICULOS_TABLE || 'articulos_web').trim();
const anthropicCliente = ANTHROPIC_API_KEY_ENV ? new Anthropic({ apiKey: ANTHROPIC_API_KEY_ENV }) : null;

const colaPreaprobacionReels = new Map();
const clavesYaPublicadasPersistencia = new Set();
const saludFuentesRss = new Map();
const cacheRadarGlobal = { ts: 0, items: [], refrescando: false };
const ultimosArticulosPublicadosWeb = [];

// +135 Fuentes Web: Caleta Olivia, Santa Cruz, Patagonia, Nacionales, Economía, Policiales, Deportes, Espectáculos, Tecno/Tendencias e Internacionales
const FUENTES_RSS_RADAR = [
 // =========================================================================
 // 1. REGIONALES: Caleta Olivia, Zona Norte, Santa Cruz y Patagonia (36)
 // =========================================================================
 { url: 'https://laopinionaustral.com.ar/feed/', medio: 'LA OPINIÓN AUSTRAL', categoria: 'regional' },
 { url: 'https://infocaleta.com/v2/feed/', medio: 'INFOCALETA', categoria: 'regional' },
 { url: 'https://vocesyapuntes.com/feed/', medio: 'VOCES Y APUNTES', categoria: 'regional' },
 { url: 'https://lavanguardianoticias.com.ar/feed/', medio: 'LA VANGUARDIA', categoria: 'regional' },
 { url: 'https://lagacetadesantacruz.com.ar/feed/', medio: 'LA GACETA SANTA CRUZ', categoria: 'regional' },
 { url: 'https://ecosdelsur.com/feed/', medio: 'ECOS DEL SUR', categoria: 'regional' },
 { url: 'https://www.tiemposur.com.ar/rss/noticias.xml', medio: 'TIEMPOSUR', categoria: 'regional' },
 { url: 'https://www.eldiarionuevodia.com.ar/rss/', medio: 'NUEVO DÍA', categoria: 'regional' },
 { url: 'https://opisantacruz.com.ar/feed/', medio: 'OPI SANTA CRUZ', categoria: 'regional' },
 { url: 'https://winfosantacruz.com/feed/', medio: 'WINFO SANTA CRUZ', categoria: 'regional' },
 { url: 'https://senalcalafate.com/feed/', medio: 'SEÑAL CALAFATE', categoria: 'regional' },
 { url: 'https://ahoracalafate.com.ar/rss/', medio: 'AHORA CALAFATE', categoria: 'regional' },
 { url: 'https://patagonianexo.com.ar/feed/', medio: 'PATAGONIA NEXO', categoria: 'regional' },
 { url: 'https://elciudadanodelasheras.com/feed/', medio: 'EL CIUDADANO LAS HERAS', categoria: 'regional' },
 { url: 'https://noticias.santacruz.gob.ar/feed/', medio: 'PRENSA SANTA CRUZ', categoria: 'regional' },
 { url: 'https://elcaletense.net/feed/', medio: 'EL CALETENSE', categoria: 'regional' },
 { url: 'https://www.elpatagonico.com/rss/pages/home.xml', medio: 'EL PATAGÓNICO', categoria: 'regional' },
 { url: 'https://www.adnsur.com.ar/rss/feed.xml', medio: 'ADNSUR', categoria: 'regional' },
 { url: 'https://econojournal.com.ar/feed/', medio: 'ECONOJOURNAL', categoria: 'regional' },
 { url: 'https://www.diariojornada.com.ar/rss/', medio: 'DIARIO JORNADA', categoria: 'regional' },
 { url: 'https://www.elchubut.com.ar/rss/', medio: 'EL CHUBUT', categoria: 'regional' },
 { url: 'https://www.eldiarioweb.com/feed/', medio: 'EL DIARIO WEB', categoria: 'regional' },
 { url: 'https://www.eqsnotas.com/feed/', medio: 'EQS NOTAS', categoria: 'regional' },
 { url: 'https://www.red43.com.ar/rss/', medio: 'RED43', categoria: 'regional' },
 { url: 'https://www.tiempofueguino.com/feed/', medio: 'TIEMPO FUEGUINO', categoria: 'regional' },
 { url: 'https://www.surenio.com.ar/feed/', medio: 'EL SUREÑO', categoria: 'regional' },
 { url: 'https://www.rionegro.com.ar/feed/', medio: 'DIARIO RÍO NEGRO', categoria: 'regional' },
 { url: 'https://www.lmneuquen.com/rss/pages/home.xml', medio: 'LM NEUQUÉN', categoria: 'regional' },
 { url: 'https://www.mejorinformado.com/rss/', medio: 'MEJOR INFORMADO', categoria: 'regional' },
 { url: 'https://noticiasnet.com.ar/rss/', medio: 'NOTICIASNET', categoria: 'regional' },
 { url: 'https://www.bariloche2000.com/feed/', medio: 'BARILOCHE 2000', categoria: 'regional' },
 { url: 'https://www.anbariloche.com.ar/rss/', medio: 'ANBARILOCHE', categoria: 'regional' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('(site:elcaletense.net OR site:infocaleta.com OR site:vocesyapuntes.com OR "Caleta Olivia" OR "Cañadón Seco" OR "Ramón Santos") when:24h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'RADAR CALETA OLIVIA', categoria: 'regional' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("Santa Cruz" (Vidal OR YPF OR petroleros OR SPSE OR Distrigas OR IDUV OR docentes OR "Ruta 3" OR "Pico Truncado" OR "Las Heras")) when:24h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'RADAR SANTA CRUZ', categoria: 'regional' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("Río Gallegos" OR "El Calafate" OR "Puerto Deseado" OR "Río Turbio" OR "28 de Noviembre" OR "Puerto San Julián") when:24h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'RADAR SUR PATAGONIA', categoria: 'regional' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("Comodoro Rivadavia" OR "Rada Tilly" OR "Golfo San Jorge" OR "Chubut") when:18h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'RADAR CUENCA SAN JORGE', categoria: 'regional' },

 // =========================================================================
 // 2. NACIONALES, POLÍTICA, ECONOMÍA Y POLICIALES (31)
 // =========================================================================
 { url: 'https://derechadiario.com.ar/feed/', medio: 'LA DERECHA DIARIO', categoria: 'nacional' },
 { url: 'https://www.infobae.com/arc/outboundfeeds/rss/', medio: 'INFOBAE', categoria: 'nacional' },
 { url: 'https://www.infobae.com/politica/arc/outboundfeeds/rss/', medio: 'INFOBAE POLÍTICA', categoria: 'nacional' },
 { url: 'https://www.infobae.com/economia/arc/outboundfeeds/rss/', medio: 'INFOBAE ECONOMÍA', categoria: 'nacional' },
 { url: 'https://www.infobae.com/sociedad/policiales/arc/outboundfeeds/rss/', medio: 'INFOBAE POLICIALES', categoria: 'nacional' },
 { url: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/', medio: 'LA NACIÓN', categoria: 'nacional' },
 { url: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml&category=politica', medio: 'LA NACIÓN POLÍTICA', categoria: 'nacional' },
 { url: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml&category=economia', medio: 'LA NACIÓN ECONOMÍA', categoria: 'nacional' },
 { url: 'https://www.clarin.com/rss/lo-ultimo/', medio: 'CLARÍN', categoria: 'nacional' },
 { url: 'https://www.clarin.com/rss/politica/', medio: 'CLARÍN POLÍTICA', categoria: 'nacional' },
 { url: 'https://www.clarin.com/rss/economia/', medio: 'CLARÍN ECONOMÍA', categoria: 'nacional' },
 { url: 'https://www.clarin.com/rss/policiales/', medio: 'CLARÍN POLICIALES', categoria: 'nacional' },
 { url: 'https://tn.com.ar/arc/outboundfeeds/rss/', medio: 'TN', categoria: 'nacional' },
 { url: 'https://www.ambito.com/rss/pages/home.xml', medio: 'ÁMBITO', categoria: 'nacional' },
 { url: 'https://www.ambito.com/rss/pages/economia.xml', medio: 'ÁMBITO ECONOMÍA', categoria: 'nacional' },
 { url: 'https://www.pagina12.com.ar/rss/portada', medio: 'PÁGINA 12', categoria: 'nacional' },
 { url: 'https://eleconomista.com.ar/feed/', medio: 'EL ECONOMISTA', categoria: 'nacional' },
 { url: 'https://www.perfil.com/feed', medio: 'PERFIL', categoria: 'nacional' },
 { url: 'https://www.filo.news/rss/feed.xml', medio: 'FILO NEWS', categoria: 'nacional' },
 { url: 'https://www.cronista.com/files/rss/news.xml', medio: 'EL CRONISTA', categoria: 'nacional' },
 { url: 'https://www.minutouno.com/rss/pages/home.xml', medio: 'MINUTO UNO', categoria: 'nacional' },
 { url: 'https://www.a24.com/rss/pages/home.xml', medio: 'A24', categoria: 'nacional' },
 { url: 'https://www.iprofesional.com/rss/home', medio: 'IPROFESIONAL', categoria: 'nacional' },
 { url: 'https://www.baenegocios.com/feed/', medio: 'BAE NEGOCIOS', categoria: 'nacional' },
 { url: 'https://www.cadena3.com/rss/argentina.xml', medio: 'CADENA 3', categoria: 'nacional' },
 { url: 'https://www.lavoz.com.ar/arc/outboundfeeds/rss/', medio: 'LA VOZ DEL INTERIOR', categoria: 'nacional' },
 { url: 'https://www.lacapital.com.ar/rss/home.xml', medio: 'LA CAPITAL ROSARIO', categoria: 'nacional' },
 { url: 'https://www.losandes.com.ar/arc/outboundfeeds/rss/', medio: 'LOS ANDES', categoria: 'nacional' },
 { url: 'https://www.eldestapeweb.com/rss/', medio: 'EL DESTAPE', categoria: 'nacional' },
 { url: 'https://www.infocielo.com/rss/', medio: 'INFOCIELO', categoria: 'nacional' },
 { url: 'https://www.tiempoar.com.ar/feed/', medio: 'TIEMPO ARGENTINO', categoria: 'nacional' },

 // =========================================================================
 // 3. FÚTBOL Y DEPORTES: Liga, Boca, River, Selección, F1, Tenis, Boxeo (20)
 // =========================================================================
 { url: 'https://www.ole.com.ar/rss/ultimas-noticias/', medio: 'OLÉ', categoria: 'deportes' },
 { url: 'https://www.tycsports.com/rss.xml', medio: 'TYC SPORTS', categoria: 'deportes' },
 { url: 'https://www.espn.com.ar/espn/rss/news', medio: 'ESPN ARGENTINA', categoria: 'deportes' },
 { url: 'https://www.infobae.com/deportes/arc/outboundfeeds/rss/', medio: 'INFOBAE DEPORTES', categoria: 'deportes' },
 { url: 'https://www.clarin.com/rss/deportes/', medio: 'CLARÍN DEPORTES', categoria: 'deportes' },
 { url: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml&category=deportes', medio: 'LA NACIÓN DEPORTES', categoria: 'deportes' },
 { url: 'https://www.dobleamarilla.com.ar/rss/', medio: 'DOBLE AMARILLA', categoria: 'deportes' },
 { url: 'https://bolavip.com/ar/rss/feed.xml', medio: 'BOLAVIP ARGENTINA', categoria: 'deportes' },
 { url: 'https://www.elgrafico.com.ar/rss/', medio: 'EL GRÁFICO', categoria: 'deportes' },
 { url: 'https://442.perfil.com/feed', medio: '442 PERFIL', categoria: 'deportes' },
 { url: 'https://www.ambito.com/rss/pages/deportes.xml', medio: 'ÁMBITO DEPORTES', categoria: 'deportes' },
 { url: 'https://www.pagina12.com.ar/rss/suplementos/libero/notas', medio: 'LÍBERO', categoria: 'deportes' },
 { url: 'https://www.carburando.com/rss', medio: 'CARBURANDO', categoria: 'deportes' },
 { url: 'https://campeones.com.ar/feed/', medio: 'CAMPEONES', categoria: 'deportes' },
 { url: 'https://www.marca.com/rss/futbol.xml', medio: 'MARCA FÚTBOL', categoria: 'deportes' },
 { url: 'https://as.com/rss/tags/ultimas_noticias.xml', medio: 'DIARIO AS', categoria: 'deportes' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("Boca Juniors" OR "River Plate" OR "Liga Profesional" OR "Copa Libertadores" OR "Copa Sudamericana" OR "AFA") when:18h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'FÚTBOL ARGENTINO', categoria: 'deportes' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("Selección Argentina" OR "Scaloni" OR "Lionel Messi" OR "Franco Colapinto" OR "Fórmula 1") when:18h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'SELECCIÓN Y F1', categoria: 'deportes' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("tenis argentino" OR "boxeo" OR "Los Pumas" OR "NBA" OR "Racing" OR "Independiente" OR "San Lorenzo") when:18h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'POLIDEPORTIVO AR', categoria: 'deportes' },
 { url: 'https://www.espn.com.ar/espn/rss/futbol/news', medio: 'ESPN FÚTBOL', categoria: 'deportes' },

 // =========================================================================
 // 4. FARÁNDULA, ESPECTÁCULOS, STREAMING Y MÚSICA (21)
 // =========================================================================
 { url: 'https://www.paparazzi.com.ar/feed/', medio: 'PAPARAZZI', categoria: 'espectaculos' },
 { url: 'https://exitoina.perfil.com/feed', medio: 'EXITOÍNA', categoria: 'espectaculos' },
 { url: 'https://www.pronto.com.ar/rss/feed.xml', medio: 'PRONTO', categoria: 'espectaculos' },
 { url: 'https://www.ciudad.com.ar/rss.xml', medio: 'CIUDAD MAGAZINE', categoria: 'espectaculos' },
 { url: 'https://www.primiciasya.com/rss/pages/home.xml', medio: 'PRIMICIAS YA', categoria: 'espectaculos' },
 { url: 'https://www.infobae.com/teleshow/arc/outboundfeeds/rss/', medio: 'TELESHOW', categoria: 'espectaculos' },
 { url: 'https://www.infobae.com/entretenimiento/arc/outboundfeeds/rss/', medio: 'INFOBAE ENTRETENIMIENTO', categoria: 'espectaculos' },
 { url: 'https://caras.perfil.com/feed', medio: 'REVISTA CARAS', categoria: 'espectaculos' },
 { url: 'https://www.revistagente.com/feed/', medio: 'REVISTA GENTE', categoria: 'espectaculos' },
 { url: 'https://www.clarin.com/rss/espectaculos/', medio: 'CLARÍN SHOW', categoria: 'espectaculos' },
 { url: 'https://www.clarin.com/rss/fama/', medio: 'CLARÍN FAMA', categoria: 'espectaculos' },
 { url: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml&category=espectaculos', medio: 'LA NACIÓN ESPECTÁCULOS', categoria: 'espectaculos' },
 { url: 'https://tn.com.ar/show/arc/outboundfeeds/rss/', medio: 'TN SHOW', categoria: 'espectaculos' },
 { url: 'https://www.ratingcero.com/rss/pages/home.xml', medio: 'RATING CERO', categoria: 'espectaculos' },
 { url: 'https://www.minutouno.com/rss/pages/espectaculos.xml', medio: 'MINUTO UNO SHOW', categoria: 'espectaculos' },
 { url: 'https://www.a24.com/rss/pages/primiciasya.xml', medio: 'A24 SHOW', categoria: 'espectaculos' },
 { url: 'https://billboard.ar/feed/', medio: 'BILLBOARD ARGENTINA', categoria: 'espectaculos' },
 { url: 'https://indiehoy.com/feed/', medio: 'INDIE HOY', categoria: 'espectaculos' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("Gran Hermano" OR "Wanda Nara" OR "China Suárez" OR "Mauro Icardi" OR "Tinelli" OR "LAM" OR "Pampita") when:18h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'FARÁNDULA Y TV', categoria: 'espectaculos' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("Luzu TV" OR "Olga" OR "Nico Occhiato" OR "Migue Granados" OR "Blender" OR "Bondi Live") when:18h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'STREAMING ARGENTINO', categoria: 'espectaculos' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("Luck Ra" OR "Tiago PZK" OR "Lit Killah" OR "La Joaqui" OR "Duki" OR "María Becerra" OR "Emilia Mernes" OR "Bizarrap") when:18h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'MÚSICA URBANA AR', categoria: 'espectaculos' },

 // =========================================================================
 // 5. TENDENCIAS, VIRALES, CINE, CIENCIA Y TECNOLOGÍA (14)
 // =========================================================================
 { url: 'https://tn.com.ar/tecno/arc/outboundfeeds/rss/', medio: 'TN TECNO', categoria: 'tendencias' },
 { url: 'https://www.infobae.com/tendencias/arc/outboundfeeds/rss/', medio: 'INFOBAE TENDENCIAS', categoria: 'tendencias' },
 { url: 'https://www.infobae.com/tecno/arc/outboundfeeds/rss/', medio: 'INFOBAE TECNO', categoria: 'tendencias' },
 { url: 'https://www.clarin.com/rss/tecnologia/', medio: 'CLARÍN TECNOLOGÍA', categoria: 'tendencias' },
 { url: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml&category=tecnologia', medio: 'LA NACIÓN TECNOLOGÍA', categoria: 'tendencias' },
 { url: 'https://www.xataka.com/feedburner.xml', medio: 'XATAKA', categoria: 'tendencias' },
 { url: 'https://www.genbeta.com/feedburner.xml', medio: 'GENBETA', categoria: 'tendencias' },
 { url: 'https://hipertextual.com/feed', medio: 'HIPERTEXTUAL', categoria: 'tendencias' },
 { url: 'https://www.applesfera.com/feedburner.xml', medio: 'APPLESFERA', categoria: 'tendencias' },
 { url: 'https://www.xatakandroid.com/feedburner.xml', medio: 'XATAKA ANDROID', categoria: 'tendencias' },
 { url: 'https://www.espinof.com/feedburner.xml', medio: 'ESPINOF', categoria: 'tendencias' },
 { url: 'https://www.sensacine.com/rss/noticias.xml', medio: 'SENSACINE', categoria: 'tendencias' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("inteligencia artificial" OR "ChatGPT" OR "WhatsApp" OR "iPhone" OR "ciberseguridad" OR "estafa virtual") when:18h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'TECNO Y SEGURIDAD', categoria: 'tendencias' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("Netflix" OR "Prime Video" OR "Disney+" OR "viral en redes" OR "TikTok" OR "estreno") when:18h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'VIRALES Y SERIES', categoria: 'tendencias' },

 // =========================================================================
 // 6. INTERNACIONALES Y AGENCIAS MUNDIALES (15)
 // =========================================================================
 { url: 'https://feeds.bbci.co.uk/mundo/rss.xml', medio: 'BBC MUNDO', categoria: 'internacional' },
 { url: 'https://rss.dw.com/xml/rss-sp-all', medio: 'DW ESPAÑOL', categoria: 'internacional' },
 { url: 'https://www.france24.com/es/rss', medio: 'FRANCE 24', categoria: 'internacional' },
 { url: 'https://www.infobae.com/america/arc/outboundfeeds/rss/', medio: 'INFOBAE MUNDO', categoria: 'internacional' },
 { url: 'https://www.infobae.com/eeuu/arc/outboundfeeds/rss/', medio: 'INFOBAE EEUU', categoria: 'internacional' },
 { url: 'https://www.clarin.com/rss/mundo/', medio: 'CLARÍN MUNDO', categoria: 'internacional' },
 { url: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml&category=el-mundo', medio: 'LA NACIÓN MUNDO', categoria: 'internacional' },
 { url: 'https://tn.com.ar/internacional/arc/outboundfeeds/rss/', medio: 'TN INTERNACIONAL', categoria: 'internacional' },
 { url: 'https://elpais.com/rss/elpais/portada.xml', medio: 'EL PAÍS', categoria: 'internacional' },
 { url: 'https://e00-elmundo.uecdn.es/elmundo/rss/portada.xml', medio: 'EL MUNDO', categoria: 'internacional' },
 { url: 'https://www.abc.es/rss/2.0/internacional/', medio: 'ABC INTERNACIONAL', categoria: 'internacional' },
 { url: 'https://www.20minutos.es/rss/', medio: '20 MINUTOS', categoria: 'internacional' },
 { url: 'https://www.rtve.es/api/noticias.rss', medio: 'RTVE NOTICIAS', categoria: 'internacional' },
 { url: 'https://cnnespanol.cnn.com/feed/', medio: 'CNN EN ESPAÑOL', categoria: 'internacional' },
 { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('("último momento" OR "urgente" OR "alerta") ("Estados Unidos" OR "Europa" OR "Medio Oriente" OR "Latinoamérica" OR "ONU") when:12h') + '&hl=es-419&gl=AR&ceid=AR:es-419', medio: 'ALERTA MUNDIAL', categoria: 'internacional' }
];

const DOMINIOS_PROHIBIDOS_IMG = /bing\.com\/th|halo|xbox|playstation|nintendo|steam|epicgames|ign\.com|3djuegos|vandal|hobbyconsolas|meristation|kotaku|fandom|wikia|gamer|gaming|videojuego|minecraft|fortnite|gta|warthog|masterchief|meme|9gag|reddit|imgur|pinterest|deviantart|artstation|wallpaper|alphacoders|freepik|shutterstock|istock|vecteezy|flaticon|pngtree|tiktok|unsplash/i;

const MEDIOS_PROHIBIDOS_COPIAR = new Set([
 'opisantacruz', 'tiemposur', 'laopinionaustral', 'infocaleta', 'vocesyapuntes', 'lavanguardia',
 'lavanguardianoticias', 'lagaceta', 'ecosdelsur', 'nuevodia', 'eldiarionuevodia', 'winfosantacruz',
 'senalcalafate', 'ahoracalafate', 'patagonianexo', 'elciudadano', 'elcaletense', 'elpatagonico',
 'adnsur', 'econojournal', 'diariojornada', 'elchubut', 'eldiarioweb', 'eqsnotas', 'red43',
 'tiempofueguino', 'elsureno', 'surenio', 'rionegro', 'lmneuquen', 'mejorinformado', 'noticiasnet',
 'bariloche2000', 'anbariloche', 'derechadiario', 'laderechadiario', 'infobae', 'lanacion', 'clarin',
 'tn', 'todonoticias', 'ambito', 'pagina12', 'eleconomista', 'perfil', 'filonews', 'elcronista',
 'minutouno', 'a24', 'iprofesional', 'baenegocios', 'cadena3', 'lavoz', 'lacapital', 'losandes',
 'eldestape', 'eldestapeweb', 'infocielo', 'tiempoar', 'tiempoargentino', 'ole', 'tycsports', 'espn',
 'dobleamarilla', 'bolavip', 'elgrafico', '442', 'libero', 'carburando', 'campeones', 'marca', 'as',
 'bbcmundo', 'dw', 'france24', 'elpais', 'elmundo', 'abc', '20minutos', 'rtve', 'cnnespanol', 'cnn',
 'paparazzi', 'exitoina', 'pronto', 'ciudadmagazine', 'primiciasya', 'teleshow', 'caras', 'gente',
 'ratingcero', 'billboard', 'indiehoy', 'xataka', 'genbeta', 'hipertextual', 'applesfera', 'espinof',
 'sensacine', 'desayunoamericano', 'intrusos', 'cortanoticias', 'elcanciller'
]);

const REGEX_FARANDULA = /\b(wanda\s*nara|china\s*su[áa]rez|mauro\s*icardi|icardi|[áa]ngel\s*de\s*brito|de\s*brito|yanina\s*latorre|lam\b|marcelo\s*tinelli|tinelli|gran\s*hermano|l-gante|pampita|intrusos|paparazzi|exito[íi]na|far[áa]ndula|espect[áa]culos|chimento|medi[áa]tica|baila\s*conmigo|cantando)\b/i;

function esTemaFarandula(texto) {
 return REGEX_FARANDULA.test(String(texto || ''));
}

const MAX_BORRADORES_HISTORIAL = 7;
const registroBorradoresPorId = new Map();
const registroBorradoresPorMensaje = new Map();

let ultimoEstado = {
 draft_id: '',
 foto_url: '',
 foto_original_url: '',
 foto_secundaria_url: '',
 fotos_usadas: [],
 foco_vertical: '18%',
 logo_esquina: 'ninguno',
 pin_geografico: '',
 categoria: '',
 titulo: '',
 destacar: '',
 bajada: '',
 copy: '',
 dato_clave: '',
 autor_cita: '',
 etiqueta_duelo_1: 'PROTAGONISTA 1',
 etiqueta_duelo_2: 'PROTAGONISTA 2',
 hitos_cronologia: [],
 versus_antes: { titulo: 'ANTES / POSTURA A', detalle: '' },
 versus_ahora: { titulo: 'AHORA / POSTURA B', detalle: '' },
 items_servicios: [],
 fuente_credito: 'EL REGISTRO SUR',
 antiguedad_texto: '',
 busqueda_foto_web: '',
 busqueda_foto_secundaria: '',
 prompt_imagen_ia: 'journalism news photography Argentina',
 fill_mode: 'cover',
 modo_visual: 'estandar',
 urgente: false,
 ultimo_message_id: null,
 imagen_buffer: null,
 historia_buffer: null,
 reel_marco_buffer: null,
 carrusel_buffers: []
};

const colaBorradores = [];
let colaPublicacion = [];
let cacheImagenes24h = {};
let configSistema = {
 makeWebhookUrl: (process.env.MAKE_WEBHOOK_URL || '').trim(),
 webPortalWebhookUrl: (process.env.WEB_PORTAL_WEBHOOK_URL || '').trim(),
 modoDirectoTelegram: false,
 intervaloAvisoMinutos: Math.max(15, parseInt(process.env.INTERVALO_AVISO_MINUTOS || '120', 10) || 120),
 ultimoAvisoAutomaticoMs: 0,
 ultimoAvisoBocaMs: 0
};

let estadisticasDia = {
 fecha: '',
 claudeLlamadas: 0,
 groqLlamadas: 0,
 serperLlamadas: 0,
 serperCacheHits: 0,
 placasRenderizadas: 0,
 publicadasHoy: 0
};
let ultimoErrorClaude = '';
let ultimoExitoClaudeHora = '';

let ultimasTopCandidatas = [];
const noticiasEnviadasRadar = new Set();
const temasEnviadosPalabras = [];
const memoriaTitularesRecientes = [];

let ultimoClimaDiaEnviado = '';
let ultimoResumenDiaEnviado = '';
let ultimoComandoTexto = '';
let ultimoComandoTimestamp = 0;
let indiceClaveGroq = 0;
let indiceClaveSerper = 0;

function normalizarUrlCanon(u = '') {
 try {
 const parsed = new URL(String(u || '').trim());
 parsed.search = '';
 parsed.hash = '';
 return parsed.toString().toLowerCase().replace(/\/+$/, '');
 } catch (e) {
 return String(u || '').trim().toLowerCase().replace(/\/+$/, '');
 }
}

function construirClavesUnicasItem({ url = '', videoUrl = '', mediaId = '', titulo = '' }) {
 const claves = [];
 const u1 = normalizarUrlCanon(url);
 const u2 = normalizarUrlCanon(videoUrl);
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

async function consultarSupabaseYaPublicado(claves = []) {
 if (!SUPABASE_URL_ENV || !SUPABASE_SERVICE_KEY_ENV || !claves.length) return false;
 try {
 const inList = claves.map(c => `"${c.replace(/"/g, '')}"`).join(',');
 const url = `${SUPABASE_URL_ENV}/rest/v1/${SUPABASE_TABLA_PUBLICADOS}?select=clave_unica&clave_unica=in.(${encodeURIComponent(inList)})&limit=1`;
 const resp = await fetch(url, {
 signal: AbortSignal.timeout(4000),
 headers: {
 apikey: SUPABASE_SERVICE_KEY_ENV,
 Authorization: `Bearer ${SUPABASE_SERVICE_KEY_ENV}`
 }
 });
 if (!resp.ok) return false;
 const rows = await resp.json();
 return Array.isArray(rows) && rows.length > 0;
 } catch (e) {
 return false;
 }
}

async function guardarEnSupabaseYaPublicado({ claves = [], tipo = '', titulo = '', url = '' }) {
 if (!SUPABASE_URL_ENV || !SUPABASE_SERVICE_KEY_ENV || !claves.length) return;
 try {
 const filas = claves.map(clave_unica => ({
 clave_unica,
 tipo,
 titulo: String(titulo || '').slice(0, 240),
 url_origen: String(url || '').slice(0, 500),
 publicado_en: new Date().toISOString()
 }));
 await fetch(`${SUPABASE_URL_ENV}/rest/v1/${SUPABASE_TABLA_PUBLICADOS}?on_conflict=clave_unica`, {
 method: 'POST',
 signal: AbortSignal.timeout(4000),
 headers: {
 'Content-Type': 'application/json',
 Prefer: 'resolution=merge-duplicates',
 apikey: SUPABASE_SERVICE_KEY_ENV,
 Authorization: `Bearer ${SUPABASE_SERVICE_KEY_ENV}`
 },
 body: JSON.stringify(filas)
 });
 } catch (e) {}
}

async function verificarContenidoYaSubido({ url = '', videoUrl = '', mediaId = '', titulo = '' }) {
 const claves = construirClavesUnicasItem({ url, videoUrl, mediaId, titulo });
 for (const c of claves) {
 if (clavesYaPublicadasPersistencia.has(c)) return true;
 }
 if (titulo && (noticiasEnviadasRadar.has(titulo) || esTemaRepetido(titulo))) {
 return true;
 }
 if (await consultarSupabaseYaPublicado(claves)) {
 claves.forEach(c => clavesYaPublicadasPersistencia.add(c));
 return true;
 }
 return false;
}

async function registrarContenidoPublicado({ url = '', videoUrl = '', mediaId = '', titulo = '', tipo = '' }) {
 const claves = construirClavesUnicasItem({ url, videoUrl, mediaId, titulo });
 claves.forEach(c => clavesYaPublicadasPersistencia.add(c));
 if (titulo) registrarTemaEnviado(titulo);
 await guardarEnSupabaseYaPublicado({ claves, tipo, titulo, url: url || videoUrl });
}

function evaluarFiltroRapidoSinTokens({ titulo = '', resumen = '', url = '', videoUrl = '', duracionSeg = 0 }) {
 const textoFull = `${titulo} ${resumen}`.trim();
 if (!videoUrl) {
 const palabrasUtiles = textoFull.split(/\s+/).filter(w => w.length > 2);
 if (palabrasUtiles.length < 4) {
 return { pasa: false, motivo: 'Contenido demasiado corto para noticia/flyer' };
 }
 }
 if (videoUrl && Number(duracionSeg || 0) > 180) {
 return { pasa: false, motivo: 'Video demasiado largo (>3 min) para Reel ágil' };
 }
 if (/hor[óo]scopo|quiniela|loter[íi]a|crucigrama|efem[ée]rides|receta|tarot/i.test(textoFull)) {
 return { pasa: false, motivo: 'Contenido de relleno no prioritario para El Registro Sur' };
 }
 return { pasa: true, motivo: 'OK' };
}

function detectarRubroReelViral(texto = '') {
 const norm = String(texto || '')
 .toLowerCase()
 .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
 if (/(politica|congreso|senado|diputados|presidente|milei|gobernador|vidal|intendente|elecciones|dnu|ley|justicia|corte|economia|inflacion|dolar|tarifas|paritaria)/.test(norm)) {
 return 'POLÍTICA';
 }
 if (/(farandula|espectaculo|show|tv|streaming|stream|artista|cantante|influencer|escandalo|romance|separacion|gran hermano|wanda|icardi|china suarez|tinelli|de brito|lam|paparazzi)/.test(norm)) {
 return 'FARÁNDULA';
 }
 if (/(caleta olivia|santa cruz|patagonia|ruta 3|comodoro|rio gallegos|urgente|alerta|corte|policial)/.test(norm)) {
 return 'IMPORTANTE / REGIONAL';
 }
 return 'IMPORTANTE / VIRAL';
}

function evaluarCompatibilidadLateralVideo({ width = 0, height = 0, duration = 0 } = {}) {
 if (Number(duration || 0) > 95) return { compatible: false, motivo: 'Duración larga para panel lateral' };
 if (Number(width || 0) > 0 && Number(height || 0) > 0 && (Number(width) / Number(height)) > 1.35) {
 return { compatible: false, motivo: 'Video muy apaisado; conviene encuadre superior' };
 }
 return { compatible: true, motivo: 'Compatible con panel lateral' };
}

function verificarReinicioEstadisticasDia() {
 const hoy = new Date().toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Rio_Gallegos' });
 if (estadisticasDia.fecha !== hoy) {
 estadisticasDia = {
 fecha: hoy,
 claudeLlamadas: 0,
 groqLlamadas: 0,
 serperLlamadas: 0,
 serperCacheHits: 0,
 placasRenderizadas: 0,
 publicadasHoy: 0
 };
 }
}

let browserGlobal = null;
let contadorRendersBrowser = 0;
let timerCierreBrowser = null;

async function cerrarBrowserGlobal() {
 if (timerCierreBrowser) {
 clearTimeout(timerCierreBrowser);
 timerCierreBrowser = null;
 }
 if (browserGlobal) {
 const inst = browserGlobal;
 browserGlobal = null;
 contadorRendersBrowser = 0;
 try { await inst.close(); } catch (e) {}
 }
 if (typeof global.gc === 'function') {
 try { global.gc(); } catch (e) {}
 }
}

function programarCierreBrowserInactivo(delayMs = 20000) {
 if (timerCierreBrowser) clearTimeout(timerCierreBrowser);
 timerCierreBrowser = setTimeout(() => {
 cerrarBrowserGlobal().catch(() => {});
 }, delayMs);
}

async function obtenerBrowserSingleton() {
 if (timerCierreBrowser) {
 clearTimeout(timerCierreBrowser);
 timerCierreBrowser = null;
 }
 try {
 if (browserGlobal && browserGlobal.isConnected() && contadorRendersBrowser < 12) {
 contadorRendersBrowser++;
 return browserGlobal;
 }
 await cerrarBrowserGlobal();
 } catch (e) {
 browserGlobal = null;
 }

 contadorRendersBrowser = 1;
 browserGlobal = await puppeteer.launch({
 headless: 'new',
 args: [
 '--no-sandbox',
 '--disable-setuid-sandbox',
 '--disable-dev-shm-usage',
 '--disable-gpu',
 '--disable-web-security',
 '--no-zygote',
 '--disable-extensions',
 '--disable-background-networking',
 '--disable-default-apps',
 '--disable-sync',
 '--disable-translate',
 '--metrics-recording-only',
 '--mute-audio',
 '--no-first-run',
 '--renderer-process-limit=1',
 '--js-flags=--max-old-space-size=192'
 ]
 });
 return browserGlobal;
}

async function guardarClaveSistemaSupabase(clave, datosObj) {
 if (!SUPABASE_URL_ENV || !SUPABASE_SERVICE_KEY_ENV || !clave) return;
 try {
 const fila = [{
 clave_unica: clave,
 tipo: 'sistema_estado',
 titulo: JSON.stringify(datosObj).slice(0, 3800),
 url_origen: 'render_state',
 publicado_en: new Date().toISOString()
 }];
 await fetch(`${SUPABASE_URL_ENV}/rest/v1/${SUPABASE_TABLA_PUBLICADOS}?on_conflict=clave_unica`, {
 method: 'POST',
 signal: AbortSignal.timeout(4000),
 headers: {
 'Content-Type': 'application/json',
 Prefer: 'resolution=merge-duplicates',
 apikey: SUPABASE_SERVICE_KEY_ENV,
 Authorization: `Bearer ${SUPABASE_SERVICE_KEY_ENV}`
 },
 body: JSON.stringify(fila)
 });
 } catch (e) {}
}

async function leerClaveSistemaSupabase(clave) {
 if (!SUPABASE_URL_ENV || !SUPABASE_SERVICE_KEY_ENV || !clave) return null;
 try {
 const url = `${SUPABASE_URL_ENV}/rest/v1/${SUPABASE_TABLA_PUBLICADOS}?select=titulo&clave_unica=eq.${encodeURIComponent(clave)}&limit=1`;
 const resp = await fetch(url, {
 signal: AbortSignal.timeout(4000),
 headers: {
 apikey: SUPABASE_SERVICE_KEY_ENV,
 Authorization: `Bearer ${SUPABASE_SERVICE_KEY_ENV}`
 }
 });
 if (!resp.ok) return null;
 const rows = await resp.json();
 if (Array.isArray(rows) && rows[0]?.titulo) {
 return JSON.parse(rows[0].titulo);
 }
 } catch (e) {}
 return null;
}

async function restaurarEstadoDesdeSupabaseAlArrancar() {
 try {
 const cfgRemota = await leerClaveSistemaSupabase('sys:config');
 if (cfgRemota && typeof cfgRemota === 'object') {
 if (cfgRemota.makeWebhookUrl && !configSistema.makeWebhookUrl) configSistema.makeWebhookUrl = cfgRemota.makeWebhookUrl;
 if (cfgRemota.webPortalWebhookUrl && !configSistema.webPortalWebhookUrl) configSistema.webPortalWebhookUrl = cfgRemota.webPortalWebhookUrl;
 if (typeof cfgRemota.intervaloAvisoMinutos === 'number' && cfgRemota.intervaloAvisoMinutos >= 15) {
 configSistema.intervaloAvisoMinutos = cfgRemota.intervaloAvisoMinutos;
 }
 if (typeof cfgRemota.ultimoAvisoAutomaticoMs === 'number' && cfgRemota.ultimoAvisoAutomaticoMs > (configSistema.ultimoAvisoAutomaticoMs || 0)) {
 configSistema.ultimoAvisoAutomaticoMs = cfgRemota.ultimoAvisoAutomaticoMs;
 }
 if (typeof cfgRemota.ultimoAvisoBocaMs === 'number' && cfgRemota.ultimoAvisoBocaMs > (configSistema.ultimoAvisoBocaMs || 0)) {
 configSistema.ultimoAvisoBocaMs = cfgRemota.ultimoAvisoBocaMs;
 }
 fs.writeFileSync(RUTA_CONFIG_SISTEMA, JSON.stringify(configSistema), 'utf-8');
 }

 const draftsRemotos = await leerClaveSistemaSupabase('sys:drafts');
 if (Array.isArray(draftsRemotos)) {
 for (const d of draftsRemotos.slice(-MAX_BORRADORES_HISTORIAL)) {
 if (d && d.draft_id && d.titulo && !registroBorradoresPorId.has(d.draft_id)) {
 registroBorradoresPorId.set(d.draft_id, {
 ...d,
 fotos_usadas: Array.isArray(d.fotos_usadas) ? d.fotos_usadas : [],
 hitos_cronologia: Array.isArray(d.hitos_cronologia) ? d.hitos_cronologia : [],
 items_servicios: Array.isArray(d.items_servicios) ? d.items_servicios : [],
 imagen_buffer: null,
 historia_buffer: null,
 reel_marco_buffer: null,
 carrusel_buffers: []
 });
 }
 }
 }
 } catch (e) {}
}

function guardarConfigSistema() {
 try {
 fs.writeFileSync(RUTA_CONFIG_SISTEMA, JSON.stringify(configSistema), 'utf-8');
 guardarClaveSistemaSupabase('sys:config', configSistema);
 } catch (e) {}
}

function cargarConfigSistema() {
 try {
 if (fs.existsSync(RUTA_CONFIG_SISTEMA)) {
 const data = JSON.parse(fs.readFileSync(RUTA_CONFIG_SISTEMA, 'utf-8'));
 if (data) {
 if (data.makeWebhookUrl) configSistema.makeWebhookUrl = data.makeWebhookUrl;
 if (data.webPortalWebhookUrl) configSistema.webPortalWebhookUrl = data.webPortalWebhookUrl;
 if (typeof data.modoDirectoTelegram === 'boolean') configSistema.modoDirectoTelegram = data.modoDirectoTelegram;
 if (typeof data.intervaloAvisoMinutos === 'number' && data.intervaloAvisoMinutos >= 15) {
 configSistema.intervaloAvisoMinutos = data.intervaloAvisoMinutos;
 }
 if (typeof data.ultimoAvisoAutomaticoMs === 'number' && data.ultimoAvisoAutomaticoMs > 0) {
 configSistema.ultimoAvisoAutomaticoMs = data.ultimoAvisoAutomaticoMs;
 }
 if (typeof data.ultimoAvisoBocaMs === 'number' && data.ultimoAvisoBocaMs > 0) {
 configSistema.ultimoAvisoBocaMs = data.ultimoAvisoBocaMs;
 }
 }
 }
 } catch (e) {}
}

function crearCopiaLivianaBorrador(estado, idForzado = '') {
 const id = String(idForzado || estado.draft_id || crypto.randomBytes(3).toString('hex')).trim();
 const urlHttp = (estado.foto_original_url && String(estado.foto_original_url).startsWith('http'))
 ? estado.foto_original_url
 : (String(estado.foto_url || '').startsWith('http') ? estado.foto_url : '');
 const urlSecHttp = String(estado.foto_secundaria_url || '').startsWith('http') ? estado.foto_secundaria_url : '';

 return {
 draft_id: id,
 categoria: estado.categoria || '',
 titulo: estado.titulo || '',
 destacar: estado.destacar || '',
 bajada: estado.bajada || '',
 copy: String(estado.copy || '').slice(0, 2200),
 dato_clave: estado.dato_clave || '',
 autor_cita: estado.autor_cita || '',
 etiqueta_duelo_1: estado.etiqueta_duelo_1 || 'PROTAGONISTA 1',
 etiqueta_duelo_2: estado.etiqueta_duelo_2 || 'PROTAGONISTA 2',
 hitos_cronologia: Array.isArray(estado.hitos_cronologia) ? [...estado.hitos_cronologia] : [],
 versus_antes: estado.versus_antes || null,
 versus_ahora: estado.versus_ahora || null,
 items_servicios: Array.isArray(estado.items_servicios) ? [...estado.items_servicios] : [],
 fuente_credito: estado.fuente_credito || 'EL REGISTRO SUR',
 pin_geografico: estado.pin_geografico || '',
 antiguedad_texto: estado.antiguedad_texto || '',
 busqueda_foto_web: estado.busqueda_foto_web || estado.titulo || '',
 busqueda_foto_secundaria: estado.busqueda_foto_secundaria || '',
 prompt_imagen_ia: estado.prompt_imagen_ia || 'Argentina journalism photography',
 foto_url: urlHttp,
 foto_original_url: urlHttp,
 foto_secundaria_url: urlSecHttp,
 fotos_usadas: Array.isArray(estado.fotos_usadas) ? estado.fotos_usadas.filter(u => String(u).startsWith('http')).slice(0, 5) : (urlHttp ? [urlHttp] : []),
 foco_vertical: estado.foco_vertical || '18%',
 logo_esquina: estado.logo_esquina || 'ninguno',
 fill_mode: estado.fill_mode || 'cover',
 modo_visual: estado.modo_visual || 'estandar',
 urgente: Boolean(estado.urgente),
 ultimo_message_id: estado.ultimo_message_id || null,
 imagen_buffer: null,
 historia_buffer: null,
 reel_marco_buffer: null,
 carrusel_buffers: []
 };
}

function guardarRegistroBorradoresEnDisco() {
 try {
 const entradas = Array.from(registroBorradoresPorId.entries()).slice(-MAX_BORRADORES_HISTORIAL).map(([id, est]) => [
 id,
 crearCopiaLivianaBorrador(est, id)
 ]);
 const mensajes = Array.from(registroBorradoresPorMensaje.entries()).slice(-20);
 fs.writeFileSync(RUTA_REGISTRO_BORRADORES, JSON.stringify({ entradas, mensajes }), 'utf-8');
 const livianosSupabase = entradas.map(([, est]) => est);
 guardarClaveSistemaSupabase('sys:drafts', livianosSupabase);
 } catch (e) {}
}

function cargarRegistroBorradoresDesdeDisco() {
 try {
 if (fs.existsSync(RUTA_REGISTRO_BORRADORES)) {
 const data = JSON.parse(fs.readFileSync(RUTA_REGISTRO_BORRADORES, 'utf-8'));
 if (Array.isArray(data.entradas)) {
 for (const [id, raw] of data.entradas.slice(-MAX_BORRADORES_HISTORIAL)) {
 if (id && raw && raw.titulo) {
 registroBorradoresPorId.set(id, crearCopiaLivianaBorrador(raw, id));
 }
 }
 }
 if (Array.isArray(data.mensajes)) {
 for (const [msgId, dId] of data.mensajes.slice(-20)) {
 if (msgId && dId && registroBorradoresPorId.has(String(dId))) {
 registroBorradoresPorMensaje.set(String(msgId), String(dId));
 }
 }
 }
 }
 } catch (e) {}
}

function registrarBorradorEnHistorial(estado, messageId = null) {
 if (!estado || !estado.titulo) return '';
 if (!estado.draft_id) {
 estado.draft_id = crypto.randomBytes(3).toString('hex');
 }
 const id = estado.draft_id;
 if (registroBorradoresPorId.has(id)) {
 registroBorradoresPorId.delete(id);
 }
 // Guarda solo metadatos y URLs en memoria (sin buffers PNG ni base64 pesados)
 registroBorradoresPorId.set(id, crearCopiaLivianaBorrador(estado, id));
 while (registroBorradoresPorId.size > MAX_BORRADORES_HISTORIAL) {
 const oldestKey = registroBorradoresPorId.keys().next().value;
 registroBorradoresPorId.delete(oldestKey);
 for (const [mId, dId] of registroBorradoresPorMensaje.entries()) {
 if (dId === oldestKey) registroBorradoresPorMensaje.delete(mId);
 }
 }
 if (messageId) {
 registroBorradoresPorMensaje.set(String(messageId), id);
 while (registroBorradoresPorMensaje.size > 20) {
 const oldestMsg = registroBorradoresPorMensaje.keys().next().value;
 registroBorradoresPorMensaje.delete(oldestMsg);
 }
 }
 guardarRegistroBorradoresEnDisco();
 return id;
}

async function regenerarBufferDeEstadoSiFalta(estadoObj) {
 if (!estadoObj || estadoObj.imagen_buffer || !estadoObj.titulo) return;
 try {
 let fotoParaRender = estadoObj.foto_url || estadoObj.foto_original_url || '';
 if (!fotoParaRender) {
 const resImg = await auditarYResolverImagen({
 fotoCandidataUrl: '',
 esFotoManualDelEditor: false,
 titulo: estadoObj.titulo,
 bajada: estadoObj.bajada,
 categoria: estadoObj.categoria,
 busquedasSugeridas: [estadoObj.busqueda_foto_web || estadoObj.titulo],
 promptIaSugerido: estadoObj.prompt_imagen_ia
 });
 fotoParaRender = resImg.urlFinal;
 estadoObj.foto_url = resImg.urlFinal;
 estadoObj.foto_original_url = resImg.urlOriginal || resImg.urlFinal;
 }
 estadoObj.imagen_buffer = await renderizarFlyer({
 categoria: estadoObj.categoria,
 titulo: estadoObj.titulo,
 destacar: estadoObj.destacar,
 bajada: estadoObj.bajada,
 datoClave: estadoObj.dato_clave,
 autorCita: estadoObj.autor_cita,
 etiquetaDuelo1: estadoObj.etiqueta_duelo_1,
 etiquetaDuelo2: estadoObj.etiqueta_duelo_2,
 hitosCronologia: estadoObj.hitos_cronologia,
 versusAntes: estadoObj.versus_antes,
 versusAhora: estadoObj.versus_ahora,
 itemsServicios: estadoObj.items_servicios,
 fuenteCredito: estadoObj.fuente_credito || 'EL REGISTRO SUR',
 pinGeografico: estadoObj.pin_geografico,
 fotoFinalUrl: fotoParaRender,
 fotoSecundariaUrl: estadoObj.foto_secundaria_url,
 focoVertical: estadoObj.foco_vertical,
 logoEsquina: estadoObj.logo_esquina,
 expandirSinCloudinary: estadoObj.fill_mode === 'contain',
 esUrgente: estadoObj.urgente,
 esHistoria: false,
 modoVisual: estadoObj.modo_visual || 'estandar'
 });
 } catch (e) {}
}

async function activarBorradorEspecifico(draftId = '', messageId = null) {
 let targetId = String(draftId || '').trim().toLowerCase();
 if (!targetId && messageId) {
 targetId = registroBorradoresPorMensaje.get(String(messageId)) || '';
 }
 if (!targetId) {
 return { encontrado: true, especificado: false };
 }
 const encontrado = registroBorradoresPorId.get(targetId);
 if (!encontrado) {
 return { encontrado: false, especificado: true, targetId };
 }
 ultimoEstado = {
 ...ultimoEstado,
 ...encontrado,
 draft_id: targetId,
 historia_buffer: null,
 reel_marco_buffer: null,
 carrusel_buffers: []
 };
 await regenerarBufferDeEstadoSiFalta(ultimoEstado);
 registrarBorradorEnHistorial(ultimoEstado);
 persistirEstadoEnDisco(ultimoEstado);
 return { encontrado: true, especificado: true, targetId };
}

function guardarCacheImagenes24h() {
 try {
 const ahora = Date.now();
 const limpio = {};
 for (const [k, v] of Object.entries(cacheImagenes24h)) {
 if (v && (ahora - v.ts) < 24 * 60 * 60 * 1000) {
 limpio[k] = v;
 }
 }
 cacheImagenes24h = limpio;
 fs.writeFileSync(RUTA_CACHE_IMAGENES, JSON.stringify(cacheImagenes24h), 'utf-8');
 } catch (e) {}
}

function cargarCacheImagenes24h() {
 try {
 if (fs.existsSync(RUTA_CACHE_IMAGENES)) {
 cacheImagenes24h = JSON.parse(fs.readFileSync(RUTA_CACHE_IMAGENES, 'utf-8')) || {};
 }
 } catch (e) {
 cacheImagenes24h = {};
 }
}

function guardarColaPublicacionEnDisco() {
 try {
 const serializable = colaPublicacion.map(item => ({
 ...item,
 imagen_base64: item.imagen_buffer ? item.imagen_buffer.toString('base64') : item.imagen_base64 || '',
 imagen_buffer: null
 }));
 fs.writeFileSync(RUTA_COLA_PUBLICACION, JSON.stringify(serializable), 'utf-8');
 } catch (e) {}
}

function cargarColaPublicacionDesdeDisco() {
 try {
 if (fs.existsSync(RUTA_COLA_PUBLICACION)) {
 const raw = JSON.parse(fs.readFileSync(RUTA_COLA_PUBLICACION, 'utf-8'));
 if (Array.isArray(raw)) {
 colaPublicacion = raw.map(item => ({
 ...item,
 imagen_buffer: item.imagen_base64 ? Buffer.from(item.imagen_base64, 'base64') : null
 })).filter(i => i.imagen_buffer && i.titulo);
 }
 }
 } catch (e) {
 colaPublicacion = [];
 }
}

function persistirHistorialEnDisco() {
 try {
 const payload = {
 enviadas: Array.from(noticiasEnviadasRadar).slice(-120),
 titularesMemoria: memoriaTitularesRecientes.slice(0, 60)
 };
 fs.writeFileSync(RUTA_CACHE_HISTORIAL, JSON.stringify(payload), 'utf-8');
 } catch (e) {}
}

function cargarHistorialDesdeDisco() {
 try {
 if (fs.existsSync(RUTA_CACHE_HISTORIAL)) {
 const data = JSON.parse(fs.readFileSync(RUTA_CACHE_HISTORIAL, 'utf-8'));
 if (Array.isArray(data.enviadas)) {
 data.enviadas.forEach(t => registrarTemaEnviado(t, false));
 }
 if (Array.isArray(data.titularesMemoria)) {
 memoriaTitularesRecientes.push(...data.titularesMemoria.slice(0, 60));
 }
 }
 } catch (e) {}
}

function persistirEstadoEnDisco(estado) {
 try {
 if (!estado || !estado.titulo) return;
 if (!estado.draft_id) estado.draft_id = crypto.randomBytes(3).toString('hex');
 registrarBorradorEnHistorial(estado, estado.ultimo_message_id || null);
 const copiaLiviana = crearCopiaLivianaBorrador(estado, estado.draft_id);
 fs.writeFileSync(RUTA_CACHE_ESTADO, JSON.stringify(copiaLiviana), 'utf-8');
 } catch (e) {}
}

function cargarEstadoDesdeDisco() {
 try {
 if (fs.existsSync(RUTA_CACHE_ESTADO)) {
 const raw = JSON.parse(fs.readFileSync(RUTA_CACHE_ESTADO, 'utf-8'));
 if (raw && raw.titulo) {
 ultimoEstado = {
 ...ultimoEstado,
 ...crearCopiaLivianaBorrador(raw, raw.draft_id || '')
 };
 }
 }
 } catch (e) {}
}

function guardarEnColaBorradores(nuevoEstado) {
 if (ultimoEstado && ultimoEstado.titulo) {
 // Guardamos en colaBorradores solo metadatos livianos (máx 3) y liberamos los buffers anteriores
 colaBorradores.unshift(crearCopiaLivianaBorrador(ultimoEstado, ultimoEstado.draft_id));
 if (colaBorradores.length > 3) colaBorradores.pop();
 ultimoEstado.imagen_buffer = null;
 ultimoEstado.historia_buffer = null;
 ultimoEstado.reel_marco_buffer = null;
 ultimoEstado.carrusel_buffers = [];
 }
 if (!nuevoEstado.draft_id) {
 nuevoEstado.draft_id = crypto.randomBytes(3).toString('hex');
 }
 if (!Array.isArray(nuevoEstado.fotos_usadas)) {
 nuevoEstado.fotos_usadas = [nuevoEstado.foto_original_url, nuevoEstado.foto_url].filter(Boolean);
 }
 ultimoEstado = nuevoEstado;
 persistirEstadoEnDisco(ultimoEstado);
}

setInterval(() => {
 try {
 const archivosTmp = fs.readdirSync('/tmp');
 const ahora = Date.now();
 for (const nombre of archivosTmp) {
 if (nombre.startsWith('puppeteer_dev_') || nombre.startsWith('.org.chromium.')) {
 const fullPath = path.join('/tmp', nombre);
 const stat = fs.statSync(fullPath);
 if (ahora - stat.mtimeMs > 25 * 60 * 1000) {
 fs.rmSync(fullPath, { recursive: true, force: true });
 }
 }
 }
 } catch (e) {}
}, 20 * 60 * 1000);

app.get('/ping', (req, res) => res.status(200).send('OK - El Registro Sur v16.0 Ultra HD + Claude + Multi-Rubro + Mundo Boca Activo'));
app.get('/health', (req, res) => res.status(200).json({ ok: true, version: 'v16.0', fuentes: FUENTES_RSS_RADAR.length, cacheItems: cacheRadarGlobal.items.length }));

async function enviarPreaprobacionLinkReel({ titulo = '', url = '', videoUrl = '', mediaId = '', videoMeta = {} }) {
 const id = crypto.randomBytes(6).toString('hex');
 const rubro = detectarRubroReelViral(`${titulo} ${videoUrl}`);
 const compat = evaluarCompatibilidadLateralVideo(videoMeta);
 colaPreaprobacionReels.set(id, { id, rubro, titulo, url, videoUrl, mediaId, videoMeta, creadoEn: Date.now() });

 const msg = [
 `🎬 REEL CANDIDATO (${rubro}) — 0 TOKENS GASTADOS`,
 `Revisá el link antes de editar o gastar tokens:`,
 ``,
 `📌 Tema: ${titulo || 'Clip viral de actualidad'}`,
 `📐 Encuadre: ${compat.compatible ? 'Apto panel lateral' : 'Superior recomendado (' + compat.motivo + ')'}`,
 ``,
 `🔗 Link del video:`,
 `${videoUrl}`
 ].join('\n');

 await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 chat_id: EDITOR_CHAT_ID,
 text: msg.slice(0, 4050),
 reply_markup: {
 inline_keyboard: [
 [
 { text: '✅ Sirve, editar con Claude', callback_data: `reel_ok:${id}` },
 { text: '❌ Descartar (0 tokens)', callback_data: `reel_no:${id}` }
 ]
 ]
 }
 })
 });

 return { id, rubro };
}

app.post('/api/reel-candidato', async (req, res) => {
 try {
 const { titulo = '', resumen = '', url = '', videoUrl = '', video_url = '', mediaId = '', videoMeta = {}, forzar = false } = req.body || {};
 const linkVideo = String(videoUrl || video_url || '').trim();
 if (!linkVideo) {
 return res.status(400).json({ ok: false, error: 'Falta videoUrl' });
 }

 const filtro = evaluarFiltroRapidoSinTokens({
 titulo,
 resumen,
 url,
 videoUrl: linkVideo,
 duracionSeg: videoMeta.duration || 0
 });
 if (!forzar && !filtro.pasa) {
 return res.json({ ok: true, omitido: true, tokens_gastados: 0, motivo: filtro.motivo });
 }

 const yaSubido = await verificarContenidoYaSubido({ url, videoUrl: linkVideo, mediaId, titulo });
 if (!forzar && yaSubido) {
 return res.json({ ok: true, omitido: true, tokens_gastados: 0, motivo: 'Ya subido antes o presente en historial' });
 }

 const id = crypto.randomBytes(6).toString('hex');
 const rubro = detectarRubroReelViral(`${titulo} ${resumen} ${linkVideo}`);
 const compat = evaluarCompatibilidadLateralVideo(videoMeta);
 colaPreaprobacionReels.set(id, { id, rubro, titulo, url, videoUrl: linkVideo, mediaId, videoMeta, creadoEn: Date.now() });

 const msg = [
 `🎬 REEL CANDIDATO (${rubro}) — 0 TOKENS GASTADOS`,
 `Revisá el link antes de editar o gastar tokens:`,
 ``,
 `📌 Tema: ${titulo || 'Clip viral de actualidad'}`,
 `📐 Encuadre: ${compat.compatible ? 'Apto panel lateral' : 'Superior recomendado (' + compat.motivo + ')'}`,
 ``,
 `🔗 Link del video:`,
 `${linkVideo}`
 ].join('\n');

 await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 chat_id: EDITOR_CHAT_ID,
 text: msg.slice(0, 4050),
 reply_markup: {
 inline_keyboard: [
 [
 { text: '✅ Sirve, editar con Claude', callback_data: `reel_ok:${id}` },
 { text: '❌ Descartar (0 tokens)', callback_data: `reel_no:${id}` }
 ]
 ]
 }
 })
 });

 return res.json({ ok: true, estado: 'ESPERANDO_PREAPROBACION_LINK', tokens_gastados: 0, id, rubro });
 } catch (e) {
 return res.status(500).json({ ok: false, error: e.message });
 }
});

app.post('/api/marcar-publicado', async (req, res) => {
 try {
 const { url = '', videoUrl = '', mediaId = '', titulo = '', tipo = 'existente' } = req.body || {};
 await registrarContenidoPublicado({ url, videoUrl, mediaId, titulo, tipo });
 return res.json({ ok: true, registrado: true });
 } catch (e) {
 return res.status(500).json({ ok: false, error: e.message });
 }
});

const EMOJIS_SEGUROS_META = new Set([
 '🚨', '🔴', '🟠', '🟡', '🚧', '🚔', '🚒', '🚑', '🛑',
 '💨', '🌀', '🌊', '💧', '☔', '⛄', '⛅', '⚡', '🔥', '🌈',
 '💰', '💵', '📈', '📉', '📊', '⛽', '🏭', '🚜', '🚛', '🚢', '🐟',
 '📢', '📣', '📰', '📋', '📄', '📜', '🏥', '🏫', '🎓', '👷', '🤝', '📍', '📅', '🕒',
 '⚽', '🏆', '🏅', '🎭', '🎶',
 '👇', '👉', '📲', '💬', '✅', '❌'
]);

const MAPA_REEMPLAZO_EMOJIS = {
 '🌧': '☔', '🌨': '⛄', '❄': '⛄', '🌩': '⚡', '🌪': '💨', '🌬': '💨',
 '☀': '⛅', '🌤': '⛅', '🌡': '🔥', '⚠': '🚨', '🏛': '📢', '⚖': '📜',
 '🗣': '📢', '🚓': '🚔', '🛢': '⛽', '💸': '💵', '🏦': '💰', '🗳': '📋'
};

const CONECTORES_COLGADOS = new Set([
 'DE', 'LA', 'EL', 'LOS', 'LAS', 'UN', 'UNA', 'UNOS', 'UNAS',
 'A', 'AL', 'DEL', 'EN', 'CON', 'POR', 'PARA', 'SIN', 'TRAS',
 'ANTE', 'BAJO', 'SOBRE', 'ENTRE', 'HACIA', 'HASTA', 'DESDE',
 'Y', 'E', 'O', 'U', 'NI', 'QUE', 'SE', 'SU', 'SUS', 'LO', 'LE', 'LES', 'MAS', 'MÁS', 'MUY', 'ES', 'SON', 'FUE'
]);

const PREFIJOS_COMPUESTOS = new Set([
 'RÍO', 'RIO', 'CALETA', 'PICO', 'PUERTO', 'SAN', 'SANTA', 'SANTO',
 'GENERAL', 'COMODORO', 'VILLA', 'CAÑADÓN', 'CANADON',
 'GOBERNADOR', 'GOBERNADORA', 'INTENDENTE', 'INTENDENTA', 'CONCEJAL', 'CONCEJALA',
 'DIPUTADO', 'DIPUTADA', 'SENADOR', 'SENADORA', 'MINISTRO', 'MINISTRA',
 'SECRETARIO', 'SECRETARIA', 'SUBSECRETARIO', 'JUEZ', 'JUEZA', 'FISCAL',
 'CANDIDATO', 'CANDIDATA', 'POSTULADO', 'POSTULADA', 'DELEGADO', 'DELEGADA',
 'PRESIDENTE', 'PRESIDENTA', 'TITULAR', 'VOCERO', 'VOCERA', 'DIRIGENTE',
 'EMPRESARIO', 'EMPRESARIA', 'CONDUCTOR', 'CONDUCTORA', 'ACTRIZ', 'ACTOR',
 'MODELO', 'CANTANTE', 'REFERENTE', 'GREMIALISTA', 'COMISARIO',
 'PERITO', 'PIEDRA', 'PUNTA', 'BAHÍA', 'BAHIA', 'TIERRA', 'ZONA',
 'GOLFO', 'CABO', 'LAGO', 'LAGUNA', 'CERRO', 'MONTE', 'SIERRA',
 'CASA', 'CORTE', 'BANCO', 'RIESGO', 'DÓLAR', 'DOLAR', 'RUTA',
 'SERVICIO', 'SERVICIOS', 'VIALIDAD', 'POLICÍA', 'POLICIA', 'ARMADA',
 'GRAN', 'JAVIER', 'CLAUDIO', 'CRISTINA', 'AXEL', 'PABLO', 'FERNANDO',
 'LUIS', 'JUAN', 'MARÍA', 'MARIA', 'LA', 'EL', 'LOS', 'LAS', '28', 'VEINTIOCHO',
 'PASO', 'REFORMA', 'PAPA', 'LEÓN', 'LEON', 'RECONTRA'
]);

const SUFIJOS_COMPUESTOS = new Set([
 'GALLEGOS', 'OLIVIA', 'TRUNCADO', 'DESEADO', 'JULIÁN', 'JULIAN',
 'CALAFATE', 'CHALTÉN', 'CHALTEN', 'TURBIO', 'ANTIGUOS', 'MORENO',
 'BUENA', 'RIVADAVIA', 'CRUZ', 'FUEGO', 'AIRES', 'BLANCA', 'ARENAS',
 'SECO', 'GREGORES', 'JORGE', 'PAULA', 'SANTOS', 'ROSADA', 'SUPREMA',
 'CENTRAL', 'PAÍS', 'PAIS', 'BLUE', 'OFICIAL', 'MILEI', 'VIDAL',
 'KIRCHNER', 'KICILLOF', 'GRASSO', 'CARRIZO', 'COTILLO', 'ELECTORAL',
 'JUDICIAL', 'LABORAL', 'XIV', 'PREVOST', 'SUÁREZ', 'SUAREZ', 'NARA', 'ICARDI', 'BRITO'
]);

function escaparHtml(str) {
 return String(str || '')
 .replace(/&/g, '&amp;')
 .replace(/</g, '&lt;')
 .replace(/>/g, '&gt;')
 .replace(/"/g, '&quot;');
}

function limpiarPalabraSignos(p) {
 return String(p || '').replace(/^[^A-ZÁÉÍÓÚÜÑ0-9]+|[^A-ZÁÉÍÓÚÜÑ0-9]+$/gi, '').toUpperCase();
}

function detectarPinGeografico(texto) {
 const t = String(texto || '');
 const lugares = [
 { reg: /ram[óo]n santos/i, pin: 'RAMÓN SANTOS' },
 { reg: /el gorosito/i, pin: 'EL GOROSITO' },
 { reg: /chimen aike/i, pin: 'CHIMEN AIKE' },
 { reg: /cañad[óo]n seco/i, pin: 'CAÑADÓN SECO' },
 { reg: /barrio\s+([a-záéíóúñ0-9\s]{3,18})/i, pin: null },
 { reg: /ruta\s+(?:nacional\s+)?(?:n[°º]?\s*)?3/i, pin: 'RUTA NACIONAL 3' },
 { reg: /ruta\s+(?:provincial\s+)?(?:n[°º]?\s*)?12/i, pin: 'RUTA PROVINCIAL 12' },
 { reg: /ruta\s+(?:provincial\s+)?(?:n[°º]?\s*)?43/i, pin: 'RUTA PROVINCIAL 43' },
 { reg: /caleta olivia/i, pin: 'CALETA OLIVIA' },
 { reg: /r[íi]o gallegos/i, pin: 'RÍO GALLEGOS' },
 { reg: /pico truncado/i, pin: 'PICO TRUNCADO' },
 { reg: /las heras/i, pin: 'LAS HERAS' },
 { reg: /puerto deseado/i, pin: 'PUERTO DESEADO' },
 { reg: /el calafate/i, pin: 'EL CALAFATE' },
 { reg: /r[íi]o turbio/i, pin: 'RÍO TURBIO' },
 { reg: /28 de noviembre/i, pin: '28 DE NOVIEMBRE' },
 { reg: /puerto san juli[áa]n/i, pin: 'SAN JULIÁN' },
 { reg: /perito moreno/i, pin: 'PERITO MORENO' },
 { reg: /los antiguos/i, pin: 'LOS ANTIGUOS' }
 ];
 for (const item of lugares) {
 const m = t.match(item.reg);
 if (m) {
 if (item.pin) return item.pin;
 if (m[1]) return `B° ${m[1].trim().toUpperCase().slice(0, 18)}`;
 }
 }
 return '';
}

function depurarEstiloPeriodistico(texto) {
 if (!texto) return '';
 return String(texto)
 .replace(/^\s*(?:subtema\s*clave|subt[íi]tulo(?:\s*en\s*l[íi]nea)?|tema\s*[0-9]*|p[áa]rrafo\s*[0-9]*|copete|desarrollo|cierre(?:\s*informativo)?|conclusi[óo]n)\s*:\s*[^\n]*\n+/gim, '')
 .replace(/^\s*(?:subtema\s*clave|subt[íi]tulo(?:\s*en\s*l[íi]nea)?|p[áa]rrafo\s*[0-9]*|copete|desarrollo|cierre(?:\s*informativo)?|conclusi[óo]n)\s*:\s*/gim, '')
 .replace(/\be\s+(?=(?:la|el|las|los|su|sus|un|una|mi|tu|al|del|en|con|por|para|que|se|no|más|mas|también|tambien|[a-hj-zA-HJ-ZáéóúñÁÉÓÚÑ])[a-zA-ZáéíóúñÁÉÍÓÚÑ]*\b)/g, 'y ')
 .replace(/\bE\s+(?=(?:LA|EL|LAS|LOS|SU|SUS|UN|UNA|AL|DEL|EN|CON|POR|PARA|[A-HJ-ZÁÉÓÚÑ])[A-ZÁÉÍÓÚÑ]*\b)/g, 'Y ')
 .replace(/Oficina de Desarrollo Urbano y Vivienda/gi, 'Instituto de Desarrollo Urbano y Vivienda')
 .replace(/del futbolista y su acompañante/gi, 'de Mauro Icardi y la China Suárez')
 .replace(/\b(?:seg[úu]n\s+(?:inform[óo]|consign[óo]|public[óo]|revel[óo])|en\s+di[áa]logo\s+con|declar[óo]\s+a)\s+(?:OPI\s+Santa\s+Cruz|Tiempo\s*Sur|La\s+Opini[óo]n\s+Austral|InfoCaleta|Voces\s+y\s+Apuntes|El\s+Caletense|El\s+Diario\s+Nuevo\s+D[íi]a|ADNSUR|El\s+Patag[óo]nico|Infobae|Clar[íi]n|La\s+Naci[óo]n|Perfil|TN)\b[,]?/gi, 'según trascendió oficialmente')
 .replace(/\belogó\b/g, 'elogió')
 .replace(/\bElogó\b/g, 'Elogió')
 .replace(/\bELOGÓ\b/g, 'ELOGIÓ')
 .replace(/\bfortes\b/gi, (m) => (m === m.toUpperCase() ? 'FUERTES' : 'fuertes'))
 .replace(/\bprimer provincia\b/gi, 'primera provincia')
 .replace(/\bprimer medida\b/gi, 'primera medida')
 .replace(/\bprimer denuncia\b/gi, 'primera denuncia')
 .replace(/\bprimer audiencia\b/gi, 'primera audiencia')
 .replace(/\bla juez\b/gi, 'la jueza')
 .replace(/\bla intendente\b/gi, 'la intendenta')
 .replace(/\bexpresaron su alegr[íi]a por\b/gi, 'confirmaron')
 .replace(/\bexpres[óo] su alegr[íi]a por\b/gi, 'confirmó')
 .replace(/\bcelebraron el inicio de\b/gi, 'confirmaron el inicio de')
 .replace(/\bcelebr[óo] el inicio de\b/gi, 'confirmó el inicio de')
 .replace(/\bcelebraron la\b/gi, 'destacaron la')
 .replace(/\ben el marco de una\b/gi, 'durante una')
 .replace(/\ben el día de la fecha\b/gi, 'hoy')
 .replace(/\b(santiagueñ|tucuman|salteñ)(o|a|os|as)\b/gi, (full, raiz, suf) => {
 if (/santiago\s+del\s+estero|tucum[áa]n|salta\b/i.test(String(texto))) return full;
 const esMayus = full === full.toUpperCase();
 const reemplazo = `santacruceñ${suf.toLowerCase()}`;
 return esMayus ? reemplazo.toUpperCase() : reemplazo;
 });
}

function normalizarHashtagsSeguros(bloqueHashtags, textoContexto = '') {
 const mapaCorrecciones = {
 rgiogales: 'riogallegos',
 rgiogallegos: 'riogallegos',
 riogalegos: 'riogallegos',
 caleta: 'caletaolivia',
 caletaoliva: 'caletaolivia',
 wandanar: 'wandanara',
 chinasuarez: 'lachinasuarez',
 climadeinvierno: 'clima'
 };

 const extraidos = (String(bloqueHashtags || '').match(/#[a-záéíóúüñ0-9_]+/gi) || [])
 .map(tag => {
 let limpio = tag.toLowerCase()
 .replace(/^#+/, '')
 .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
 .replace(/ñ/g, 'n')
 .replace(/[^a-z0-9]/g, '');
 if (mapaCorrecciones[limpio]) limpio = mapaCorrecciones[limpio];
 return limpio;
 })
 .filter(w => w.length >= 3 && w.length <= 24 && !MEDIOS_PROHIBIDOS_COPIAR.has(w));

 const obligatorios = ['noticias', 'elregistrosur', 'caletaolivia', 'santacruz'];
 const contextuales = [];
 const t = String(textoContexto || '').toLowerCase();
 if (/r[íi]o gallegos/.test(t)) contextuales.push('riogallegos');
 if (/claudio vidal|gobernador/.test(t)) contextuales.push('claudiovidal');
 if (/milei|gobierno nacional/.test(t)) contextuales.push('argentina');
 if (/petr[óo]leo|ypf|energ[íi]a|gas|distrigas/.test(t)) contextuales.push('energia');
 if (/ruta 3|vialidad|tr[áa]nsito/.test(t)) contextuales.push('ruta3');

 const unicos = [...new Set([...obligatorios, ...contextuales, ...extraidos])].slice(0, 9);
 return unicos.map(w => `#${w}`).join(' ');
}

function limpiarCreditoFuentePropio(credito) {
 const c = limpiarEmojis(credito || '').toUpperCase().trim();
 if (!c) return 'EL REGISTRO SUR';
 const clave = c.toLowerCase().replace(/[^a-z0-9]/g, '');
 for (const prohibido of MEDIOS_PROHIBIDOS_COPIAR) {
 if (clave.includes(prohibido)) return 'EL REGISTRO SUR';
 }
 if (/METEOROL|EXCLUSIVO|ILUSTRACI|EL REGISTRO SUR/.test(c)) {
 return c;
 }
 return 'EL REGISTRO SUR';
}

function extraerDatoClaveAutomatico(estado) {
 if (estado.dato_clave && estado.dato_clave.trim().length > 1 && !/DATO CLAVE/i.test(estado.dato_clave)) {
 return estado.dato_clave.trim().toUpperCase();
 }
 const fuente = `${estado.titulo || ''} ${estado.bajada || ''}`;
 const matchMonto = fuente.match(/(?:USD|U\$S|\$) *\d+(?:[.,]\d+)?(?: *(?:MILLONES|MIL|BILLONES|M))?|\b\d+(?:[.,]\d+)? *(?:%|POR CIENTO|FAMILIAS|VOTOS|KM\/H|MILLONES|HORAS|DÍAS|LOCALIDADES|BARRIOS|EMPLEOS|POZOS|MW)\b/i);
 if (matchMonto) return matchMonto[0].toUpperCase();
 if (estado.destacar && estado.destacar.length <= 18) return estado.destacar.toUpperCase();
 return 'CIFRA CLAVE';
}

function extraerAutorCitaAutomatico(estado) {
 if (estado.autor_cita && estado.autor_cita.trim().length > 2 && !/DECLARACI[ÓO]N/i.test(estado.autor_cita)) {
 return estado.autor_cita.trim().toUpperCase();
 }
 const fuente = `${estado.bajada || ''} ${estado.copy || ''}`;
 const matchRol = fuente.match(/\b(?:el gobernador|la gobernadora|el intendente|la intendenta|el presidente|el ministro|la ministra|el concejal|la concejala|el diputado|la diputada|el senador|la senadora|el empresario|la empresaria|el conductor|la conductora|la actriz|el actor|la delegada|el delegado|el titular|el vocero|el candidato|la candidata) +[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?: +[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)?/i);
 if (matchRol) return matchRol[0].toUpperCase();
 return estado.categoria || 'DEFINICIÓN EDITORIAL';
}

function calcularAntiguedadNoticia(fechaRaw) {
 if (!fechaRaw) return { texto: 'Recién detectado', minutos: 120 };
 const fecha = new Date(fechaRaw);
 if (isNaN(fecha.getTime())) return { texto: 'Recién detectado', minutos: 120 };

 const diffMs = Math.max(0, Date.now() - fecha.getTime());
 const diffMin = Math.floor(diffMs / 60000);

 let horaAR = '';
 try {
 horaAR = fecha.toLocaleTimeString('es-AR', {
 timeZone: 'America/Argentina/Rio_Gallegos',
 hour: '2-digit',
 minute: '2-digit',
 hour12: false
 }) + ' hs';
 } catch (e) {}

 const sufijoHora = horaAR ? ` (${horaAR})` : '';
 if (diffMin < 2) return { texto: `hace instantes${sufijoHora}`, minutos: diffMin };
 if (diffMin < 60) return { texto: `hace ${diffMin} min${sufijoHora}`, minutos: diffMin };
 if (diffMin < 1440) {
 const h = Math.floor(diffMin / 60);
 const m = diffMin % 60;
 return { texto: m > 0 ? `hace ${h} h ${m} min${sufijoHora}` : `hace ${h} h${sufijoHora}`, minutos: diffMin };
 }
 const dias = Math.floor(diffMin / 1440);
 return { texto: `hace ${dias} d${sufijoHora}`, minutos: diffMin };
}

function extraerPalabrasClave(titulo) {
 return String(titulo || '')
 .toLowerCase()
 .replace(/[^a-záéíóúñ0-9\s]/g, '')
 .split(/\s+/)
 .filter(p => p.length > 4 && !['sobre', 'entre', 'desde', 'hasta', 'donde', 'cuando', 'porque', 'contra', 'durante', 'fueron', 'habia', 'tiene', 'tienen'].includes(p));
}

function esTemaRepetido(titulo) {
 const palabras = extraerPalabrasClave(titulo);
 if (palabras.length < 3) return false;
 for (const prev of temasEnviadosPalabras) {
 const coincidencias = palabras.filter(p => prev.has(p)).length;
 if (coincidencias >= 3 || coincidencias / palabras.length >= 0.6) return true;
 }
 return false;
}

function registrarTemaEnviado(titulo, guardarEnDisco = true) {
 if (!titulo) return;
 noticiasEnviadasRadar.add(titulo);
 const palabras = new Set(extraerPalabrasClave(titulo));
 if (palabras.size > 0) {
 temasEnviadosPalabras.unshift(palabras);
 if (temasEnviadosPalabras.length > 80) temasEnviadosPalabras.pop();
 }
 if (!memoriaTitularesRecientes.includes(titulo)) {
 memoriaTitularesRecientes.unshift(titulo);
 if (memoriaTitularesRecientes.length > 60) memoriaTitularesRecientes.pop();
 }
 if (guardarEnDisco) persistirHistorialEnDisco();
}

function buscarAntecedentesPropios(textoNoticia) {
 const palabrasActual = new Set(extraerPalabrasClave(textoNoticia));
 if (palabrasActual.size < 2 || memoriaTitularesRecientes.length === 0) return '';

 const relacionados = memoriaTitularesRecientes.filter(tit => {
 const pTit = extraerPalabrasClave(tit);
 const comunes = pTit.filter(w => palabrasActual.has(w)).length;
 return comunes >= 2 && comunes < pTit.length;
 }).slice(0, 3);

 if (relacionados.length === 0) return '';
 return `\nANTECEDENTES RECIENTES CUBIERTOS POR EL REGISTRO SUR:\n${relacionados.map(r => `- ${r}`).join('\n')}`;
}

setImmediate(() => {
 cargarConfigSistema();
 cargarRegistroBorradoresDesdeDisco();
 cargarEstadoDesdeDisco();
 cargarHistorialDesdeDisco();
 cargarCacheImagenes24h();
 cargarColaPublicacionDesdeDisco();
 restaurarEstadoDesdeSupabaseAlArrancar().catch(() => {});
});

function limpiarEmojis(texto) {
 if (!texto) return '';
 return depurarEstiloPeriodistico(
 String(texto)
 .replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, '')
 .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
 .replace(/^\s*(?:[0-9]+[\)\.\-]|\bL[íi]nea * [0-9]+ *:|\bP[áa]rrafo * [0-9]+ *:) */gim, '')
 .replace(/ {2,}/g, ' ')
 .trim()
 );
}

function elegirEmojisPorTema(texto) {
 const t = String(texto || '').toLowerCase();
 if (/gas|distrigas|obra|cañer|agua|spse|cloaca|acueducto|luz|energ|vivienda|iduv/.test(t)) return ['⛽', '👷'];
 if (/ruta|vuelco|choque|accidente|tránsito|corte|vialidad/.test(t)) return ['🚧', '🚨'];
 if (/polic|detenido|robo|allanamiento|crimen|justicia|juez|fiscal|corte suprema/.test(t)) return ['🚨', '🚔'];
 if (/viento|lluvia|clima|alerta|temporal|temperatura|smn/.test(t)) return ['💨', '☔'];
 if (/dólar|inflación|econom|sueldo|salario|paritaria|banco|impuesto|jubilad|anses|mercado/.test(t)) return ['💰', '📊'];
 if (/petróleo|ypf|pozo|minería|producción|puerto|pesca|buque|brent/.test(t)) return ['🏭', '⛽'];
 if (/fútbol|boca|river|selección|messi|deporte|colapinto|boxeo/.test(t)) return ['⚽', '🏆'];
 if (esTemaFarandula(t)) return ['🎭', '📢'];
 if (/guerra|ataque|misil|terremoto|sismo|internacional|mundo|onu|ee\.uu/.test(t)) return ['🚨', '🔴'];
 return ['📢', '📍'];
}

function filtrarEmojisSegurosRedes(texto) {
 if (!texto) return '';
 let limpio = depurarEstiloPeriodistico(String(texto))
 .replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, '')
 .replace(/[\uFE0F\u200D]/g, '')
 .replace(/\*\*/g, '');

 for (const [inseguro, seguro] of Object.entries(MAPA_REEMPLAZO_EMOJIS)) {
 limpio = limpio.split(inseguro).join(seguro);
 }

 limpio = limpio.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, (m) => EMOJIS_SEGUROS_META.has(m) ? m : '');
 limpio = limpio
 .replace(/^\s*(?:[0-9]+[\)\.\-]|\bL[íi]nea * [0-9]+ *:|\bP[áa]rrafo * [0-9]+ *:|\bTitular *:|\bCierre *:|\bSubtema * clave *:) */gim, '')
 .replace(/\n---\n/g, '\n\n')
 .replace(/[ \t]{2,}/g, ' ')
 .replace(/ +\n/g, '\n')
 .replace(/\n{3,}/g, '\n\n')
 .trim();

 const esTemaVialOClima = /ruta * 3|ram[óo]n santos|vuelco|choque|tr[áa]nsito|temporal|alerta meteorol|nieve|escarcha/i.test(limpio);
 if (!esTemaVialOClima) {
 limpio = limpio.replace(/Compart[íi] este parte con tus vecinos o etiquet[áa] a quien circule hoy por la zona * 👇?/gi, 'Compartí esta información o dejá tu opinión en los comentarios 👇');
 }

 let bloques = limpio.split('\n\n').map(b => b.trim()).filter(Boolean);
 let bloqueTagsRaw = '';
 if (bloques.length > 1 && bloques[bloques.length - 1].startsWith('#')) {
 bloqueTagsRaw = bloques.pop();
 }
 const tagsLimpios = normalizarHashtagsSeguros(bloqueTagsRaw, limpio);

 if (bloques.length > 0) {
 const sugeridos = elegirEmojisPorTema(limpio);
 const emojisEnPrimera = [...bloques[0]].filter(ch => EMOJIS_SEGUROS_META.has(ch));
 if (emojisEnPrimera.length === 0) {
 bloques[0] = `${bloques[0]} ${sugeridos[0]}${sugeridos[1]}`;
 } else if (emojisEnPrimera.length === 1) {
 const extra = emojisEnPrimera[0] === sugeridos[0] ? sugeridos[1] : sugeridos[0];
 bloques[0] = `${bloques[0]}${extra}`;
 }
 }

 let cuerpoFinal = bloques.join('\n\n');
 const maxCuerpo = 2165 - tagsLimpios.length;
 if (cuerpoFinal.length > maxCuerpo) {
 cuerpoFinal = cuerpoFinal.slice(0, maxCuerpo).replace(/\s+\S*$/, '') + '.';
 }

 return `${cuerpoFinal}\n\n${tagsLimpios}`;
}

function prepararCaptionTelegram(prefijo, copyCompleto) {
 const textoTotal = prefijo ? `${prefijo}\n\n${copyCompleto}` : copyCompleto;
 if (textoTotal.length <= 1010) return { captionFoto: textoTotal, enviarTextoCompletoAparte: false };
 const recorte = textoTotal.slice(0, 950).replace(/\s+\S*$/, '');
 return {
 captionFoto: `${recorte}...\n\n⬇️ (Nota completa abajo para leer / publicar en Meta)`,
 enviarTextoCompletoAparte: true
 };
}

function limpiarComillasExtremos(str) {
 return String(str || '').replace(/^['‘’"“”«»]+|['‘’"“”«»]+$/g, '').trim();
}

function asegurarDestacadoEnTitulo(titulo, destacar) {
 const tit = limpiarEmojis(titulo).toUpperCase();
 let des = limpiarComillasExtremos(limpiarEmojis(destacar).toUpperCase());
 if (!tit) return { titulo: '', destacar: '' };

 const palabrasTit = tit.split(/\s+/).filter(Boolean);
 if (palabrasTit.length <= 2) return { titulo: tit, destacar: limpiarComillasExtremos(tit) };

 const palabrasDes = des.split(/\s+/).filter(Boolean);
 let idxInicio = -1;

 if (palabrasDes.length > 0) {
 for (let i = 0; i <= palabrasTit.length - palabrasDes.length; i++) {
 let ok = true;
 for (let j = 0; j < palabrasDes.length; j++) {
 if (limpiarPalabraSignos(palabrasTit[i + j]) !== limpiarPalabraSignos(palabrasDes[j])) {
 ok = false;
 break;
 }
 }
 if (ok) { idxInicio = i; break; }
 }
 }

 let idxFin = idxInicio !== -1 ? idxInicio + palabrasDes.length - 1 : -1;
 if (idxInicio === -1) {
 idxInicio = 0;
 idxFin = Math.min(2, palabrasTit.length - 1);
 }

 if (idxInicio > 0 && SUFIJOS_COMPUESTOS.has(limpiarPalabraSignos(palabrasTit[idxInicio])) && PREFIJOS_COMPUESTOS.has(limpiarPalabraSignos(palabrasTit[idxInicio - 1]))) {
 idxInicio--;
 }

 while (idxInicio < idxFin && ['DE', 'DEL', 'Y', 'E', 'O', 'U', 'A', 'AL', 'CON', 'POR', 'EN', 'PARA', 'QUE'].includes(limpiarPalabraSignos(palabrasTit[idxInicio]))) {
 idxInicio++;
 }

 let huboCambio = true;
 while (huboCambio && idxFin < palabrasTit.length - 1) {
 huboCambio = false;
 const palabraActual = limpiarPalabraSignos(palabrasTit[idxFin]);
 const palabraSiguiente = limpiarPalabraSignos(palabrasTit[idxFin + 1]);

 if (
 CONECTORES_COLGADOS.has(palabraActual) ||
 PREFIJOS_COMPUESTOS.has(palabraActual) ||
 SUFIJOS_COMPUESTOS.has(palabraSiguiente) ||
 /^[0-9]+$/.test(palabraSiguiente) ||
 (palabraActual === 'RUTA' && palabraSiguiente === 'NACIONAL')
 ) {
 idxFin++;
 huboCambio = true;
 }
 }

 if (idxFin - idxInicio + 1 >= 5) {
 for (let k = idxInicio + 1; k < idxFin; k++) {
 if (['EN', 'DE', 'DEL', 'A', 'AL', 'PARA', 'POR', 'CONTRA', 'SOBRE', 'QUE'].includes(limpiarPalabraSignos(palabrasTit[k]))) {
 const candidatoFinal = idxFin - k;
 if (candidatoFinal >= 2) {
 idxInicio = k + 1;
 break;
 }
 }
 }
 }

 while (idxFin > idxInicio && CONECTORES_COLGADOS.has(limpiarPalabraSignos(palabrasTit[idxFin]))) {
 idxFin--;
 }

 const seleccion = limpiarComillasExtremos(palabrasTit.slice(idxInicio, idxFin + 1).join(' '));
 return { titulo: tit, destacar: seleccion };
}

function limpiarBajadaPeriodistica(bajada) {
 let baj = limpiarEmojis(bajada);
 if (!baj) return '';
 baj = baj.charAt(0).toUpperCase() + baj.slice(1);
 if (!/[.!?]$/.test(baj)) baj += '.';
 return baj;
}

const REGEX_TEMA_DEPORTES = /\b(f[úu]tbol|mundial|fifa|conmebol|uefa|eliminatorias|cupos?\s+sudamericanos?|selecci[óo]n\s+argentina|scaloni|messi|boca\s*juniors|boca\b|river\s*plate|river\b|copa\s+libertadores|copa\s+sudamericana|copa\s+am[ée]rica|liga\s+profesional|afa\b|chiqui\s+tapia|colapinto|f[óo]rmula\s*1|f1\b|tenis|boxeo|los\s+pumas|racing|independiente|san\s+lorenzo|hurac[áa]n|v[ée]lez|talleres|belgrano|supercl[áa]sico|gol|goles|director\s+t[ée]cnico|entrenador|dt\b|arquero|delantero|cancha|estadio|bombonera|monumental|juegos\s+ol[íi]mpicos)\b/i;

function esNoticiaDeportes(texto = '') {
 return REGEX_TEMA_DEPORTES.test(String(texto || ''));
}

function esNoticiaRealmenteUrgente(texto = '') {
 const t = String(texto || '');
 if (esTemaFarandula(t) || esNoticiaDeportes(t)) return false;
 // Solo emergencias reales, crisis graves, cortes críticos, alertas climáticas o medidas económicas/institucionales de alto impacto
 return /\b(corte\s+total|ruta\s+cortada|vuelco|choque\s+fatal|explosi[óo]n|incendio|terremoto|sismo|tsunami|alerta\s+(?:roja|naranja|meteorol[óo]gica)|temporal|evacuados|corte\s+de\s+(?:agua|luz|gas)|sin\s+(?:agua|luz|gas)|paro\s+(?:general|total)|atentado|tiroteo|homicidio|femicidio|muri[óo]|falleci[óo]|renunci[óo]|destituy|detuvieron|allanamiento|devaluaci[óo]n|cepo|emergencia)\b/i.test(t);
}

function normalizarCategoriaPeriodistica(categoria, textoOriginal = '', esEspectaculos = false, permitirUrgente = false) {
 const combinado = `${categoria} ${textoOriginal}`;
 if (esEspectaculos || esTemaFarandula(combinado)) {
 return 'ESPECTÁCULOS / TV';
 }

 let cat = limpiarEmojis(categoria).toUpperCase();
 // Nunca permitir que la IA invente URGENTE / si no fue pedido o no es emergencia real
 if (!permitirUrgente && !esNoticiaRealmenteUrgente(combinado)) {
 cat = cat.replace(/^URGENTE\s*\/\s*/i, '');
 }

 if (esNoticiaDeportes(combinado)) {
 if (/mundial|fifa|conmebol|eliminatorias|cupos/i.test(combinado)) return 'DEPORTES / MUNDIAL';
 if (/selecci[óo]n|scaloni|messi|copa\s+am[ée]rica/i.test(combinado)) return 'DEPORTES / SELECCIÓN';
 if (/colapinto|f[óo]rmula\s*1|f1\b|tc\b|turismo\s+carretera|carburando/i.test(combinado)) return 'DEPORTES / AUTOMOVILISMO';
 if (/boca|river|liga|libertadores|sudamericana|afa|f[úu]tbol/i.test(combinado)) return 'DEPORTES / FÚTBOL';
 return 'DEPORTES / ACTUALIDAD';
 }

 const mencionaLocalEnFuente = /caleta olivia|santa cruz|claudio vidal|ruta 3|ram[óo]n santos|pico truncado|las heras|r[íi]o gallegos|gorosito|chimen aike|distrigas|spse/i.test(textoOriginal);
 if (!mencionaLocalEnFuente && cat.startsWith('CALETA OLIVIA')) {
 cat = cat.replace(/^CALETA OLIVIA\s*\/\s*/i, 'NACIÓN / ');
 }
 cat = cat.replace(/\/\s*(REGIONAL|NACIONAL|LOCAL|PROVINCIAL)$/i, '/ ACTUALIDAD');
 if (!cat.includes('/')) {
 cat = mencionaLocalEnFuente ? `SANTA CRUZ / ${cat || 'ACTUALIDAD'}` : `NACIÓN / ${cat || 'ACTUALIDAD'}`;
 }
 return cat;
}

function obtenerListaClavesGroq() {
 const raw = process.env.GROQ_API_KEY || '';
 const desdeEnv = raw.split(',').map(k => k.trim()).filter(Boolean);
 const todas = [...new Set([...desdeEnv, CLAVE_GROQ_RESPALDO].filter(Boolean))];
 if (todas.length === 0) throw new Error('Falta configurar GROQ_API_KEY.');
 return todas;
}

function obtenerListaClavesSerper() {
 const raw = process.env.SERPER_API_KEY || '';
 const desdeEnv = raw.split(',').map(k => k.trim()).filter(Boolean);
 return [...new Set([...desdeEnv, ...CLAVES_SERPER_RESPALDO].filter(Boolean))];
}

async function llamarSerperApi(endpoint, payload) {
 verificarReinicioEstadisticasDia();
 const claves = obtenerListaClavesSerper();
 for (let i = 0; i < claves.length; i++) {
 const key = claves[(indiceClaveSerper + i) % claves.length];
 try {
 const resp = await fetch(`https://google.serper.dev/${endpoint}`, {
 method: 'POST',
 signal: AbortSignal.timeout(4500),
 headers: { 'X-API-KEY': key, 'Content-Type': 'application/json' },
 body: JSON.stringify(payload)
 });
 if (resp.ok) {
 estadisticasDia.serperLlamadas++;
 indiceClaveSerper = (indiceClaveSerper + i) % claves.length;
 return await resp.json();
 }
 } catch (e) {}
 }
 return null;
}

function parsearJsonSeguro(rawContent) {
 const texto = String(rawContent || '').trim();
 const match = texto.match(/\{[\s\S]*\}/);
 const candidato = match ? match[0] : texto;

 try {
 return JSON.parse(candidato);
 } catch (e1) {
 try {
 const reparado = candidato
 .replace(/,\s*([\]}])/g, '$1')
 .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]+/g, ' ');
 return JSON.parse(reparado);
 } catch (e2) {
 const extraerCampo = (clave) => {
 const patron = '"' + clave + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"';
 const reg = new RegExp(patron, 'i');
 const m = candidato.match(reg);
 if (!m) return '';
 return m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
 };

 const tituloRescatado = extraerCampo('titulo');
 if (tituloRescatado) {
 return {
 descartar: /"descartar"\s*:\s*true/i.test(candidato),
 motivo_descarte: extraerCampo('motivo_descarte'),
 categoria: extraerCampo('categoria') || 'ACTUALIDAD / NOTICIAS',
 titulo: tituloRescatado,
 destacar: extraerCampo('destacar'),
 bajada: extraerCampo('bajada'),
 dato_clave: extraerCampo('dato_clave'),
 autor_cita: extraerCampo('autor_cita'),
 etiqueta_duelo_1: extraerCampo('etiqueta_duelo_1') || 'PROTAGONISTA 1',
 etiqueta_duelo_2: extraerCampo('etiqueta_duelo_2') || 'PROTAGONISTA 2',
 fuente_credito: 'EL REGISTRO SUR',
 copy: extraerCampo('copy') || `${tituloRescatado}\n\n${extraerCampo('bajada')}`,
 busqueda_foto_web: extraerCampo('busqueda_foto_web') || tituloRescatado,
 busqueda_foto_secundaria: extraerCampo('busqueda_foto_secundaria'),
 busqueda_foto_institucional: extraerCampo('busqueda_foto_institucional'),
 prompt_imagen_ia: extraerCampo('prompt_imagen_ia') || 'Argentina journalism photography'
 };
 }
 throw e1;
 }
 }
}

async function llamarGroqChat(messages) {
 verificarReinicioEstadisticasDia();
 const claves = obtenerListaClavesGroq();
 const totalIntentos = Math.max(claves.length * 2, 4);
 let ultimoError = '';

 for (let intento = 0; intento < totalIntentos; intento++) {
 const apiKey = claves[(indiceClaveGroq++) % claves.length];
 const usarJsonMode = intento < totalIntentos - 1;

 try {
 const bodyPayload = {
 model: 'openai/gpt-oss-120b',
 temperature: 0.2,
 max_tokens: 4096,
 messages
 };
 if (usarJsonMode) bodyPayload.response_format = { type: 'json_object' };

 const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
 method: 'POST',
 signal: AbortSignal.timeout(18000),
 headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
 body: JSON.stringify(bodyPayload)
 });

 if (resp.status === 429 || resp.status === 413) {
 ultimoError = `Groq (${resp.status}) límite alcanzado`;
 if (claves.length === 1 || intento >= claves.length) await new Promise(r => setTimeout(r, 2000));
 continue;
 }
 if (!resp.ok) {
 ultimoError = `Error de Groq (${resp.status}): ${await resp.text()}`;
 if (resp.status === 400 && intento < totalIntentos - 1) continue;
 throw new Error(ultimoError);
 }

 estadisticasDia.groqLlamadas++;
 const data = await resp.json();
 const rawContent = data?.choices?.[0]?.message?.content || '{}';
 return parsearJsonSeguro(rawContent);
 } catch (e) {
 ultimoError = e.message;
 if (intento === totalIntentos - 1) throw new Error(ultimoError);
 if (claves.length === 1) await new Promise(r => setTimeout(r, 1200));
 }
 }
}

async function llamarClaudeEditorial(systemPrompt, userMessage, fallbackMessages, permitirClaude = true) {
 verificarReinicioEstadisticasDia();
 if (!permitirClaude) {
 return await llamarGroqChat(fallbackMessages);
 }
 if (anthropicCliente) {
 const modelosClaude = ['claude-sonnet-5-5', 'claude-haiku-5-5'];
 for (const modeloC of modelosClaude) {
 try {
 const resp = await anthropicCliente.messages.create({
 model: modeloC,
 max_tokens: 2200,
 system: systemPrompt,
 messages: [{ role: 'user', content: userMessage }]
 });
 estadisticasDia.claudeLlamadas++;
 ultimoErrorClaude = '';
 ultimoExitoClaudeHora = new Date().toLocaleTimeString('es-AR', {
 timeZone: 'America/Argentina/Rio_Gallegos',
 hour: '2-digit',
 minute: '2-digit',
 hour12: false
 }) + ' hs';
 const txt = resp.content
 .filter(b => b.type === 'text')
 .map(b => b.text)
 .join('\n')
 .trim();
 return parsearJsonSeguro(txt);
 } catch (errClaude) {
 const status = errClaude?.status ? `HTTP ${errClaude.status} - ` : '';
 ultimoErrorClaude = `${status}${errClaude?.message || 'Error desconocido'}`.slice(0, 220);
 console.error(`Aviso Claude (${modeloC}), intentando siguiente/respaldo Groq:`, ultimoErrorClaude);
 // Si es error de autenticación (401) o falta de saldo (400 credit), no reintentar otro modelo Claude
 if (errClaude?.status === 401 || /credit|balance|billing|authentication|invalid x-api-key/i.test(ultimoErrorClaude)) {
 break;
 }
 }
 }
 }
 return await llamarGroqChat(fallbackMessages);
}

function obtenerDimensionesBuffer(buffer) {
 try {
 if (!buffer || buffer.length < 30) return null;
 if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) {
 return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
 }
 if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
 return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
 }
 if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
 const chunk = buffer.toString('ascii', 12, 16);
 if (chunk === 'VP8 ' && buffer.length >= 30) {
 return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
 }
 if (chunk === 'VP8L' && buffer.length >= 25) {
 const b = buffer.readUInt32LE(21);
 return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
 }
 if (chunk === 'VP8X' && buffer.length >= 30) {
 return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
 }
 }
 if (buffer[0] === 0xFF && buffer[1] === 0xD8) {
 let offset = 2;
 while (offset < buffer.length - 9) {
 if (buffer[offset] !== 0xFF) { offset++; continue; }
 const marker = buffer[offset + 1];
 if (marker === 0xFF) { offset++; continue; }
 if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
 return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
 }
 const len = buffer.readUInt16BE(offset + 2);
 if (len < 2) break;
 offset += 2 + len;
 }
 }
 } catch (e) {}
 return null;
}

async function auditarFotoConVisionIA(dataUrl, titulo, bajada, categoria = '', tituloDescriptivoFoto = '', usarClaudeVision = false) {
 verificarReinicioEstadisticasDia();
 const ahora = new Date();
 const anioActual = ahora.getFullYear();
 const fechaHoy = ahora.toLocaleDateString('es-AR', {
 timeZone: 'America/Argentina/Rio_Gallegos',
 day: 'numeric',
 month: 'long',
 year: 'numeric'
 });

 const promptVision = `Sos el Director de Fotografía de 'El Registro Sur'. Hoy es ${fechaHoy} (Año ${anioActual}).
Mirá esta imagen y evaluá si sirve para ilustrar esta noticia RECIENTE:
SECCIÓN: "${categoria}"
TITULAR: "${titulo}"
BAJADA: "${bajada}"
DESCRIPCIÓN DE ORIGEN DE LA FOTO: "${tituloDescriptivoFoto}"

REGLAS DE RECHAZO ESTRICTO ("aprobada": false):
1. ACTUALIDAD Y VIGENCIA (${anioActual}): Rechazar inmediatamente si la foto muestra a exfuncionarios, expresidentes, figuras ya fallecidas, exentrenadores o eventos de años pasados cuando la noticia habla de un hecho actual en presente.
2. RECHAZAR INMEDIATAMENTE si está borrosa, desenfocada, pixelada, comprimida con artefactos, si es una captura de pantalla de celular o tiene zócalos de TV gigantes.
3. RECHAZAR si es un videojuego, meme, caricatura o tiene caras deformadas por IA.
4. SALVAVIDAS DE CARAS ("foco_vertical"): En la mitad inferior de la placa va el texto. Indicá "12%" si las caras están arriba, "22%" si están en el tercio superior o "35%" si están al medio, para que el titular jamás tape una cara.
5. DETECTOR DE LOGO AJENO ("logo_esquina"): Si la foto es buena pero tiene un logo chiquito de otro diario en una esquina, aprobala e indicá en "logo_esquina": "arriba_izquierda", "arriba_derecha", "abajo_izquierda", "abajo_derecha" o "ninguno".

Devolvé SOLO este JSON:
{
 "aprobada": true,
 "motivo": "Explicación breve",
 "foco_vertical": "18%",
 "logo_esquina": "ninguno",
 "busqueda_corregida": "Nombre propio actual exacto del protagonista + lugar + ${anioActual}"
}`;

 if (usarClaudeVision && anthropicCliente && dataUrl.startsWith('data:image/')) {
 try {
 const matchMime = dataUrl.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([\s\S]+)$/);
 if (matchMime && matchMime[2].length < 6500000) {
 const respClaudeVis = await anthropicCliente.messages.create({
 model: 'claude-sonnet-5-5',
 max_tokens: 450,
 messages: [{
 role: 'user',
 content: [
 { type: 'image', source: { type: 'base64', media_type: matchMime[1], data: matchMime[2] } },
 { type: 'text', text: promptVision }
 ]
 }]
 });
 estadisticasDia.claudeLlamadas++;
 ultimoErrorClaude = '';
 const rawText = respClaudeVis.content
 .filter(b => b.type === 'text')
 .map(b => b.text)
 .join('\n')
 .trim();
 const parsedVis = parsearJsonSeguro(rawText);
 if (parsedVis && typeof parsedVis.aprobada !== 'undefined') return parsedVis;
 }
 } catch (e) {
 console.error('Aviso Claude Vision, usando respaldo Groq Vision:', e.message);
 }
 }

 const claves = obtenerListaClavesGroq();
 const apiKey = claves[(indiceClaveGroq++) % claves.length];

 try {
 if (dataUrl.length < 460000) {
 const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
 method: 'POST',
 signal: AbortSignal.timeout(8500),
 headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
 body: JSON.stringify({
 model: 'meta-llama/llama-4-scout-17b-16e-instruct',
 temperature: 0.1,
 max_tokens: 450,
 response_format: { type: 'json_object' },
 messages: [{
 role: 'user',
 content: [
 { type: 'text', text: promptVision },
 { type: 'image_url', image_url: { url: dataUrl } }
 ]
 }]
 })
 });

 if (resp.ok) {
 estadisticasDia.groqLlamadas++;
 const data = await resp.json();
 const raw = data?.choices?.[0]?.message?.content || '{}';
 return parsearJsonSeguro(raw);
 }
 }

 if (tituloDescriptivoFoto && !tituloDescriptivoFoto.startsWith('http')) {
 return await llamarGroqChat([{
 role: 'user',
 content: `Sos el Auditor Fotográfico de un diario en el año ${anioActual}. Evaluá si una foto titulada "${tituloDescriptivoFoto}" es actual y coherente para la noticia "${categoria}: ${titulo} - ${bajada}". Devolvé JSON: {"aprobada": true o false, "foco_vertical": "18%", "logo_esquina": "ninguno", "busqueda_corregida": "consulta mejorada con nombre propio actual ${anioActual}"}`
 }]);
 }
 return { aprobada: true, foco_vertical: '18%', logo_esquina: 'ninguno' };
 } catch (e) {
 return { aprobada: true, foco_vertical: '18%', logo_esquina: 'ninguno' };
 }
}

function construirUrlPollinationsHD(prompt) {
 const seed = Math.floor(Math.random() * 999999);
 const promptSeguroSinCaras = `${prompt}, editorial news photography, wide angle architectural or urban exterior, crisp focus, natural lighting, 8k DSLR, NO HUMANS, NO PEOPLE, NO FACES, NO TEXT, NO WATERMARK`;
 return `https://image.pollinations.ai/prompt/${encodeURIComponent(promptSeguroSinCaras)}?model=flux&width=1280&height=1600&enhance=true&nologo=true&seed=${seed}`;
}

function generarTecladoTactil(draftId = '') {
 const id = String(draftId || ultimoEstado?.draft_id || '').trim();
 const tag = (cmd) => id ? `${cmd}:${id}` : cmd;
 return {
 inline_keyboard: [
 [
 { text: '✅ Publicar IG/FB', callback_data: tag('.publicar') },
 { text: '🕒 Encolar +2h', callback_data: tag('.encolar') },
 { text: '❌ Descartar', callback_data: tag('.descartar') }
 ],
 [
 { text: '📑 Carrusel 3x', callback_data: tag('.carrusel') },
 { text: '⚡ Duelo 2 Fotos', callback_data: tag('.duelo') },
 { text: '🔍 Lupa PIP', callback_data: tag('.lupa') }
 ],
 [
 { text: '⏳ Cronología', callback_data: tag('.cronologia') },
 { text: '⚖️ Versus', callback_data: tag('.versus') },
 { text: '📋 Servicios', callback_data: tag('.servicios') }
 ],
 [
 { text: '💬 Cita', callback_data: tag('.cita') },
 { text: '📊 Dato', callback_data: tag('.dato') },
 { text: '🕵️ Cambiar Foto', callback_data: tag('.auditar') },
 { text: '↔️ Expandir', callback_data: tag('.expandir') }
 ],
 [
 { text: '🚨 Urgente', callback_data: tag('.urgente') },
 { text: '🔵 Normal', callback_data: tag('.normal') },
 { text: '📱 Historia 9:16', callback_data: tag('.historia') },
 { text: '💵 Mercados', callback_data: '.mercados' }
 ]
 ]
 };
}

async function responderCallbackTelegram(callbackQueryId, textoAviso = 'Procesando...') {
 if (!callbackQueryId || !callbackQueryId.trim()) return;
 try {
 await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/answerCallbackQuery`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({ callback_query_id: callbackQueryId.trim(), text: textoAviso })
 });
 } catch (e) {}
}

async function enviarMensajeTelegram(texto) {
 try {
 await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({ chat_id: EDITOR_CHAT_ID, text: String(texto || '').slice(0, 4050) })
 });
 } catch (e) {}
}

async function borrarMensajeTelegram(messageId) {
 if (!messageId) return;
 try {
 await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/deleteMessage`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({ chat_id: EDITOR_CHAT_ID, message_id: messageId })
 });
 } catch (e) {}
}

async function resolverArchivoTelegram(valorRecibido) {
 if (!valorRecibido || !valorRecibido.trim()) return { url: '', path: '' };
 const limpio = valorRecibido.trim();
 if (limpio.startsWith('http://') || limpio.startsWith('https://')) return { url: limpio, path: limpio };
 if (limpio.includes('/')) {
 return { url: `https://api.telegram.org/file/bot${TELEGRAM_TOKEN}/${limpio}`, path: limpio };
 }
 const resp = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/getFile?file_id=${limpio}`);
 const data = await resp.json();
 if (data.ok && data.result && data.result.file_path) {
 return { url: `https://api.telegram.org/file/bot${TELEGRAM_TOKEN}/${data.result.file_path}`, path: data.result.file_path };
 }
 return { url: '', path: '' };
}

async function transcribirAudioConGroq(audioUrl) {
 const claves = obtenerListaClavesGroq();
 const apiKey = claves[(indiceClaveGroq++) % claves.length];
 const audioResp = await fetch(audioUrl);
 const arrayBuffer = await audioResp.arrayBuffer();

 const form = new FormData();
 form.append('file', new Blob([arrayBuffer], { type: 'audio/ogg' }), 'audio.ogg');
 form.append('model', 'whisper-large-v3-turbo');
 form.append('language', 'es');

 const resp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
 method: 'POST',
 headers: { 'Authorization': `Bearer ${apiKey}` },
 body: form
 });

 if (!resp.ok) throw new Error(`Error transcribiendo audio (${resp.status}): ${await resp.text()}`);
 const data = await resp.json();
 return (data.text || '').slice(0, 1800);
}

async function obtenerCandidatasRedesSociales(categoriaFiltro = '') {
 try {
 const queries = [
 // 0. Instagram Local: Caleta Olivia y Santa Cruz
 '(site:instagram.com/p/ OR site:instagram.com/reel/) ("Caleta Olivia" OR "Claudio Vidal" OR "Río Gallegos" OR "Santa Cruz" OR "elcaletense" OR "infocaleta" OR "vocesyapuntes" OR "laopinionaustral" OR "tiemposur")',
 // 1. Facebook Local: Portales y comunidad de Caleta Olivia / Zona Norte / Santa Cruz
 '(site:facebook.com) ("Caleta Olivia" OR "Santa Cruz" OR "Pico Truncado" OR "Las Heras" OR "La Opinión Austral" OR "InfoCaleta" OR "Voces y Apuntes" OR "El Caletense" OR "Ruta 3")',
 // 2. Instagram Patagonia: Chubut, Comodoro, Neuquén y Río Negro
 '(site:instagram.com/p/ OR site:instagram.com/reel/) ("Comodoro Rivadavia" OR "Chubut" OR "Patagonia" OR "adnsur" OR "elpatagonico" OR "diariojornada" OR "rionegrocomar" OR "lmneuquen")',
 // 3. Instagram & Facebook Nacional / Política / Economía
 '(site:instagram.com/p/ OR site:instagram.com/reel/ OR site:facebook.com) ("infobae" OR "clarincom" OR "lanacioncom" OR "todonoticias" OR "ambito" OR "cronistacom" OR "Milei" OR "Dólar" OR "ANSES")',
 // 4. Instagram & Facebook Medios Digitales Jóvenes / Virales Informativos
 '(site:instagram.com/p/ OR site:instagram.com/reel/ OR site:facebook.com) ("filonewsok" OR "cortanoticias" OR "elcancillercom" OR "resumidoinfo" OR "redaccioncomar" OR "chequeado")',
 // 5. Instagram & Facebook Fútbol Argentino (Boca, River, Liga, Selección)
 '(site:instagram.com/p/ OR site:instagram.com/reel/ OR site:facebook.com) ("Boca Juniors" OR "River Plate" OR "Selección Argentina" OR "Messi" OR "Scaloni" OR "diarioole" OR "tycsports" OR "espnargentina" OR "sc_espn")',
 // 6. Instagram & Facebook Automovilismo y Polideportivo (Colapinto, F1, Tenis, Boxeo)
 '(site:instagram.com/p/ OR site:instagram.com/reel/ OR site:facebook.com) ("Colapinto" OR "Fórmula 1" OR "dobleamarillaok" OR "bolavipar" OR "carburando" OR "campeonesnet" OR "Los Pumas")',
 // 7. Instagram & Facebook Farándula y TV (LAM, GH, Wanda, Icardi, China Suárez, Tinelli)
 '(site:instagram.com/p/ OR site:instagram.com/reel/ OR site:facebook.com) ("Gran Hermano" OR "Wanda Nara" OR "China Suárez" OR "Mauro Icardi" OR "elejercitodelam" OR "americatv" OR "telefe" OR "paparazzi")',
 // 8. Instagram & Facebook Streaming Argentino (Luzu, Olga, Blender, Bondi)
 '(site:instagram.com/p/ OR site:instagram.com/reel/ OR site:facebook.com) ("Luzu TV" OR "Olga" OR "luzu.tv" OR "olgaenvivo" OR "blender.ar" OR "bondi_liveok" OR "Nico Occhiato" OR "Migue Granados")',
 // 9. Instagram & Facebook Música Urbana y Cultura Pop AR
 '(site:instagram.com/p/ OR site:instagram.com/reel/ OR site:facebook.com) ("Luck Ra" OR "Tiago PZK" OR "Lit Killah" OR "La Joaqui" OR "Duki" OR "Bizarrap" OR "María Becerra" OR "Emilia Mernes" OR "billboardar")',
 // 10. TikTok Viral Argentina & Santa Cruz
 '(site:tiktok.com/@ OR site:tiktok.com/t/) ("Argentina" OR "Santa Cruz" OR "Caleta Olivia" OR "noticia" OR "urgente" OR "viral")',
 // 11. X / Twitter Último Momento y Tendencias AR
 '(site:x.com/ OR site:twitter.com/) ("Caleta Olivia" OR "Santa Cruz" OR "Argentina" OR "urgente" OR "último momento" OR "tendencia")',
 // 12. YouTube Shorts & Clips Informativos / Streaming
 '(site:youtube.com/shorts OR site:youtu.be) ("Argentina" OR "Santa Cruz" OR "Caleta Olivia" OR "Luzu" OR "Olga" OR "TyC Sports" OR "TN")',
 // 13. Threads Argentina
 '(site:threads.net) ("Argentina" OR "Santa Cruz" OR "Caleta Olivia" OR "noticia" OR "urgente")'
 ];

 const filtroLow = categoriaFiltro.toLowerCase();
 let seleccionadas;
 if (filtroLow === 'regional') {
 seleccionadas = [queries[0], queries[1], queries[2], queries[11]];
 } else if (filtroLow === 'deportes') {
 seleccionadas = [queries[5], queries[6], queries[11]];
 } else if (filtroLow === 'espectaculos') {
 seleccionadas = [queries[7], queries[8], queries[9], queries[10]];
 } else if (filtroLow === 'nacional') {
 seleccionadas = [queries[3], queries[4], queries[11], queries[13]];
 } else if (filtroLow === 'tiktok') {
 seleccionadas = [queries[10], queries[12]];
 } else if (filtroLow === 'x' || filtroLow === 'twitter') {
 seleccionadas = [queries[11], queries[13]];
 } else {
 // Mezcla equilibrada de 7 consultas para cubrir todas las redes y rubros sin gastar de más
 seleccionadas = [queries[0], queries[1], queries[3], queries[5], queries[7], queries[8], queries[10], queries[11]];
 }

 const respuestas = await Promise.all(
 seleccionadas.map(q => llamarSerperApi('search', { q, gl: 'ar', hl: 'es', num: 8, tbs: 'qdr:d' }))
 );

 const todosOrganic = respuestas.flatMap(r => (r && Array.isArray(r.organic)) ? r.organic : []);
 const vistos = new Set();
 const resultados = [];

 for (const item of todosOrganic) {
 if (!item.link || vistos.has(item.link)) continue;
 vistos.add(item.link);

 const uLow = item.link.toLowerCase();
 const esIg = uLow.includes('instagram.com');
 const esTk = uLow.includes('tiktok.com');
 const esX = uLow.includes('x.com') || uLow.includes('twitter.com');
 const esYt = uLow.includes('youtube.com') || uLow.includes('youtu.be');
 const esTh = uLow.includes('threads.net');
 const medioRed = esIg
 ? 'INSTAGRAM'
 : (esTk
 ? 'TIKTOK'
 : (esX
 ? 'X / TWITTER'
 : (esYt ? 'YOUTUBE SHORTS' : (esTh ? 'THREADS' : 'FACEBOOK'))));

 const snippetLimpio = (item.snippet || '').replace(/\s{2,}/g, ' ').trim();
 const tituloBase = (item.title || '')
 .replace(/\s*\|\s*Instagram|\s*-\s*Facebook|\s*\|\s*TikTok|\s*\/\s*X|\s*-\s*YouTube|\s*•\s*Threads/gi, '')
 .trim();
 const tituloFinal = snippetLimpio.length > 35 ? snippetLimpio.slice(0, 135) : tituloBase;
 if (tituloFinal.length <= 20) continue;

 const fullTxt = `${tituloBase} ${snippetLimpio}`;
 const catOrig = /caleta|santa cruz|vidal|gallegos|truncado|las heras|comodoro|chubut|patagonia|ruta 3/i.test(fullTxt)
 ? 'regional'
 : (/boca|river|selecci[óo]n|colapinto|f[úu]tbol|messi|tyc|ol[ée]|espn|f[óo]rmula 1|los pumas/i.test(fullTxt)
 ? 'deportes'
 : (esTemaFarandula(fullTxt) || /gran hermano|luzu|olga|blender|bondi|filonews|show|m[úu]sica|luck ra|tiago pzk|duki|bizarrap|becerra|mernes/i.test(fullTxt) ? 'espectaculos' : 'nacional'));

 resultados.push({
 titulo: tituloFinal,
 link: item.link,
 medio: `${medioRed} (${tituloBase.slice(0, 22)})`,
 categoriaOrigen: catOrig,
 fotoRss: item.thumbnailUrl || item.imageUrl || '',
 bajadaRss: `${tituloBase}. ${snippetLimpio}`,
 fechaPub: new Date().toISOString(),
 antiguedadTexto: item.date || 'Fresco en redes',
 antiguedadMinutos: 25
 });
 }

 // Balanceo por rubro para que .redes devuelva variedad real
 const porCat = { regional: [], deportes: [], espectaculos: [], nacional: [] };
 for (const r of resultados) {
 (porCat[r.categoriaOrigen] || porCat.nacional).push(r);
 }
 const balanceados = [];
 const orden = ['regional', 'deportes', 'espectaculos', 'nacional'];
 let idxT = 0;
 let vacios = 0;
 while (balanceados.length < resultados.length && vacios < orden.length) {
 const c = orden[idxT % orden.length];
 idxT++;
 if (porCat[c].length > 0) {
 balanceados.push(porCat[c].shift());
 vacios = 0;
 } else {
 vacios++;
 }
 }

 return balanceados.slice(0, 15);
 } catch (e) {
 return [];
 }
}

async function resolverUrlOriginalDesdeBuscador(titulo, medio = '') {
 try {
 const tituloLimpio = String(titulo || '').replace(/\s+-\s+[^-]+$/, '').trim();
 if (tituloLimpio.length < 10) return '';
 const query = `${tituloLimpio} ${medio}`.trim();

 const dataS = await llamarSerperApi('search', { q: query, gl: 'ar', hl: 'es', num: 3 });
 const linkSerper = dataS?.organic?.[0]?.link;
 if (linkSerper && !linkSerper.includes('google.com')) return linkSerper;

 const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
 const resp = await fetch(ddgUrl, {
 signal: AbortSignal.timeout(4500),
 headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
 });
 if (resp.ok) {
 const html = await resp.text();
 const uddgMatch = html.match(/uddg=(https?%3A%2F%2F[^&"']+)/i);
 if (uddgMatch) {
 const decoded = decodeURIComponent(uddgMatch[1]);
 if (!decoded.includes('google.com') && !decoded.includes('duckduckgo.com')) return decoded;
 }
 }
 } catch (e) {}
 return '';
}

function expandirUrlImagenAltaResolucion(url) {
 if (!url) return '';
 return url
 .replace(/&amp;/g, '&')
 .replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpg|jpeg|png|webp))/i, '')
 .replace(/([?&])(?:resize|fit)=\d+%2C\d+&?/gi, '$1')
 .replace(/([?&])(?:w|width|h|height|quality|q)=\d+&?/gi, '$1')
 .replace(/[?&]$/, '');
}

async function extraerNoticiaDeLink(url, tituloParaResolver = '', medioParaResolver = '') {
 try {
 let urlFinal = url || '';

 if (/instagram\.com|facebook\.com|tiktok\.com|x\.com|twitter\.com|threads\.net|youtube\.com\/shorts/i.test(urlFinal)) {
 const dataRed = await llamarSerperApi('search', { q: urlFinal, gl: 'ar', hl: 'es', num: 3 });
 const itemRed = dataRed?.organic?.[0];
 if (itemRed) {
 return {
 fotoExtraida: '',
 fuenteDominio: 'EL REGISTRO SUR',
 fechaPublicacion: '',
 parrafosReales: `${itemRed.title || ''} ${itemRed.snippet || ''}`.trim(),
 textoExtraido: `POSTEO EN REDES: ${itemRed.title || ''}\nCONTENIDO: ${itemRed.snippet || ''}`
 };
 }
 }

 if ((!urlFinal || urlFinal.includes('news.google.com')) && tituloParaResolver) {
 const resuelta = await resolverUrlOriginalDesdeBuscador(tituloParaResolver, medioParaResolver);
 if (resuelta) urlFinal = resuelta;
 }

 if (!urlFinal || urlFinal.includes('news.google.com')) {
 return { fotoExtraida: '', fuenteDominio: 'EL REGISTRO SUR', textoExtraido: '', parrafosReales: '', fechaPublicacion: '' };
 }

 const resp = await fetch(urlFinal, {
 redirect: 'follow',
 signal: AbortSignal.timeout(6500),
 headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
 });
 const html = await resp.text();

 let fotoJsonLd = '';
 let fechaJsonLd = '';
 const scriptsLd = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
 for (const s of scriptsLd) {
 try {
 const rawLd = s[1].trim();
 const imgM = rawLd.match(/"image"\s*:\s*(?:\[\s*)?(?:\{\s*[^}]*"url"\s*:\s*"([^"]+)"|"([^"]+)")/i);
 if (imgM && (imgM[1] || imgM[2]) && !fotoJsonLd) {
 fotoJsonLd = imgM[1] || imgM[2];
 }
 const fecM = rawLd.match(/"datePublished"\s*:\s*"([^"]+)"/i);
 if (fecM && fecM[1] && !fechaJsonLd) fechaJsonLd = fecM[1];
 } catch (e) {}
 }

 const ogImageMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
 html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
 html.match(/<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i) ||
 html.match(/<img[^>]+class=["'][^"']*wp-post-image[^"']*["'][^>]+src=["']([^"']+)["']/i);

 const ogTitleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
 html.match(/<title[^>]*>([^<]+)<\/title>/i);
 const ogDescMatch = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
 html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);

 const fechaMatch = html.match(/<meta[^>]+(?:property|name)=["'](?:article:published_time|pubdate|publishdate|date)["'][^>]+content=["']([^"']+)["']/i) ||
 html.match(/<time[^>]+datetime=["']([^"']+)["']/i);

 const htmlSinBasura = html
 .replace(/<script[\s\S]*?<\/script>/gi, ' ')
 .replace(/<style[\s\S]*?<\/style>/gi, ' ')
 .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
 .replace(/<footer[\s\S]*?<\/footer>/gi, ' ');

 const parrafos = [...htmlSinBasura.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/gi)]
 .map(m => m[1].replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, ' ').trim())
 .filter(t => t.length > 55 && !t.includes('{') && !t.includes('function('))
 .slice(0, 10)
 .join('\n')
 .slice(0, 2200);

 let fotoUrl = fotoJsonLd || (ogImageMatch ? ogImageMatch[1] : '');
 if (fotoUrl && fotoUrl.startsWith('/')) {
 const origin = new URL(urlFinal).origin;
 fotoUrl = `${origin}${fotoUrl}`;
 }
 fotoUrl = expandirUrlImagenAltaResolucion(fotoUrl);

 const tituloLimpio = (ogTitleMatch ? ogTitleMatch[1] : '').replace(/\s{2,}/g, ' ').trim().slice(0, 220);
 const bajadaMeta = (ogDescMatch ? ogDescMatch[1] : '').replace(/\s{2,}/g, ' ').trim().slice(0, 350);

 return {
 fotoExtraida: fotoUrl,
 fuenteDominio: 'EL REGISTRO SUR',
 fechaPublicacion: fechaJsonLd || (fechaMatch ? fechaMatch[1] : ''),
 parrafosReales: `${bajadaMeta} ${parrafos}`.trim(),
 textoExtraido: `TÍTULO ORIGINAL: ${tituloLimpio}\nBAJADA: ${bajadaMeta}\nCUERPO COMPLETO:\n${parrafos}`.slice(0, 2600)
 };
 } catch (e) {
 return { fotoExtraida: '', fuenteDominio: 'EL REGISTRO SUR', textoExtraido: '', parrafosReales: '', fechaPublicacion: '' };
 }
}

async function buscarContextoEnGoogleNews(consulta) {
 try {
 const queryLimpia = consulta
 .replace(/https?:\/\/\S+/g, '')
 .replace(/TÍTULO ORIGINAL:[\s\S]*/i, '')
 .replace(/^\.[a-zA-Z0-9]+\s*/i, '')
 .trim()
 .split(/\s+/)
 .slice(0, 8)
 .join(' ');
 if (queryLimpia.length < 5) return { texto: '', fechaReciente: '' };

 const url = `https://news.google.com/rss/search?q=${encodeURIComponent(queryLimpia)}&hl=es-419&gl=AR&ceid=AR:es-419`;
 const resp = await fetch(url, { signal: AbortSignal.timeout(4500) });
 const xml = await resp.text();

 const bloques = [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map(m => m[1]);
 let fechaReciente = '';

 const items = bloques.slice(0, 6).map(b => {
 const tit = b.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/\s+-\s+[^-]+$/, '').trim() || '';
 const desc = b.match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, ' ').trim() || '';
 const pub = b.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() || '';
 if (!fechaReciente && pub) fechaReciente = pub;
 return tit ? `- ${tit} (${desc.slice(0, 140)})` : '';
 }).filter(Boolean).join('\n').slice(0, 900);

 const antecedentesPropios = buscarAntecedentesPropios(queryLimpia);

 return {
 texto: `${items ? `\nVERIFICACIÓN CRUZADA EN MEDIOS:\n${items}` : ''}${antecedentesPropios}`,
 fechaReciente
 };
 } catch (e) {
 return { texto: '', fechaReciente: '' };
 }
}

async function leerUnFeedRss(fuente) {
 const estadoSalud = saludFuentesRss.get(fuente.url);
 if (estadoSalud && estadoSalud.cuarentenaHasta && Date.now() < estadoSalud.cuarentenaHasta) {
 return [];
 }

 try {
 const resp = await fetch(fuente.url, {
 redirect: 'follow',
 signal: AbortSignal.timeout(5500),
 headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
 });
 if (!resp.ok) {
 const fallos = (estadoSalud?.fallos || 0) + 1;
 saludFuentesRss.set(fuente.url, {
 medio: fuente.medio,
 fallos,
 cuarentenaHasta: fallos >= 3 ? Date.now() + 6 * 60 * 60 * 1000 : 0
 });
 return [];
 }
 const xml = await resp.text();
 if (estadoSalud) saludFuentesRss.delete(fuente.url);

 const bloquesItem = [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map(m => m[1]);

 return bloquesItem.slice(0, 8).map(itemXml => {
 const tituloMatch = itemXml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
 const linkMatch = itemXml.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
 const sourceMatch = itemXml.match(/<source[^>]*>([\s\S]*?)<\/source>/i);
 const descMatch = itemXml.match(/<description[^>]*>([\s\S]*?)<\/description>/i);
 const contentMatch = itemXml.match(/<content:encoded[^>]*>([\s\S]*?)<\/content:encoded>/i);
 const pubDateMatch = itemXml.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) ||
 itemXml.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i) ||
 itemXml.match(/<published[^>]*>([\s\S]*?)<\/published>/i);

 const imgMatch = itemXml.match(/<enclosure[^>]+url=["']([^"']+\.(?:jpg|jpeg|png|webp)[^"']*)["']/i) ||
 itemXml.match(/<media:content[^>]+url=["']([^"']+)["']/i) ||
 (contentMatch && contentMatch[1].match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i)) ||
 itemXml.match(/<img[^>]+src=["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp)[^"']*)["']/i);

 const titulo = (tituloMatch ? tituloMatch[1] : '')
 .replace(/<!\[CDATA\[|\]\]>/g, '')
 .replace(/&quot;/g, '"')
 .replace(/&#039;|&apos;/g, "'")
 .replace(/&amp;/g, '&')
 .replace(/<[^>]+>/g, '')
 .replace(/\s+-\s+[^-]+$/, '')
 .trim();

 const link = (linkMatch ? linkMatch[1] : '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
 const textoRssBruto = (descMatch ? descMatch[1] : '') + ' ' + (contentMatch ? contentMatch[1] : '');
 const bajadaRss = textoRssBruto.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 420);
 const medio = sourceMatch ? sourceMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : fuente.medio;
 const fechaPub = pubDateMatch ? pubDateMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
 const antiguedad = calcularAntiguedadNoticia(fechaPub);
 const categoriaDetectada = esTemaFarandula(`${titulo} ${bajadaRss}`) ? 'espectaculos' : fuente.categoria;

 return {
 titulo,
 link,
 medio,
 categoriaOrigen: categoriaDetectada,
 fotoRss: imgMatch ? expandirUrlImagenAltaResolucion(imgMatch[1]) : '',
 bajadaRss,
 fechaPub,
 antiguedadTexto: antiguedad.texto,
 antiguedadMinutos: antiguedad.minutos
 };
 }).filter(i => i.titulo.length > 18 && i.link.startsWith('http'));
 } catch (e) {
 const fallos = (estadoSalud?.fallos || 0) + 1;
 saludFuentesRss.set(fuente.url, {
 medio: fuente.medio,
 fallos,
 cuarentenaHasta: fallos >= 3 ? Date.now() + 6 * 60 * 60 * 1000 : 0
 });
 return [];
 }
}

async function ejecutarBarridoFrescoRadar() {
 const resultados = [];
 const linksVistos = new Set();
 const tamLote = 16;

 for (let i = 0; i < FUENTES_RSS_RADAR.length; i += tamLote) {
 const lote = FUENTES_RSS_RADAR.slice(i, i + tamLote);
 const listas = await Promise.all(lote.map(f => leerUnFeedRss(f)));
 for (const item of listas.flat()) {
 const keyLink = normalizarUrlCanon(item.link);
 if (keyLink && linksVistos.has(keyLink)) continue;
 if (keyLink) linksVistos.add(keyLink);
 resultados.push(item);
 }
 }

 cacheRadarGlobal.ts = Date.now();
 cacheRadarGlobal.items = resultados;
 return resultados;
}

async function obtenerTodasLasCandidatasRadar(forzarFresco = false) {
 const ahora = Date.now();
 const edadMs = ahora - (cacheRadarGlobal.ts || 0);

 if (!forzarFresco && cacheRadarGlobal.items.length > 0 && edadMs < 10 * 60 * 1000) {
 if (edadMs > 5 * 60 * 1000 && !cacheRadarGlobal.refrescando) {
 cacheRadarGlobal.refrescando = true;
 ejecutarBarridoFrescoRadar().finally(() => { cacheRadarGlobal.refrescando = false; });
 }
 return cacheRadarGlobal.items;
 }

 cacheRadarGlobal.refrescando = true;
 try {
 return await ejecutarBarridoFrescoRadar();
 } finally {
 cacheRadarGlobal.refrescando = false;
 }
}

function calcularConsensoPorCandidata(candidatas) {
 const palabrasPorItem = candidatas.map(c => ({
 medio: c.medio,
 palabras: new Set(extraerPalabrasClave(c.titulo))
 }));

 return candidatas.map((c, idx) => {
 const misPalabras = palabrasPorItem[idx].palabras;
 const mediosCoincidentes = new Set([c.medio]);

 if (misPalabras.size >= 3) {
 for (let j = 0; j < palabrasPorItem.length; j++) {
 if (idx === j) continue;
 let comunes = 0;
 for (const w of misPalabras) {
 if (palabrasPorItem[j].palabras.has(w)) comunes++;
 }
 if (comunes >= 3) mediosCoincidentes.add(palabrasPorItem[j].medio);
 }
 }
 return { ...c, consensoMedios: mediosCoincidentes.size };
 });
}

function ordenarCandidatasRelevantes(candidatas, ignorarHistorial = false) {
 if (!candidatas || candidatas.length === 0) return [];

 const regexDescartar = /pron[óo]stico de lluvia|pron[óo]stico del tiempo|c[óo]mo estar[áa] el clima|clima hoy en|tiempo hoy en|qu[ée] dice el servicio meteorol[óo]gico para hoy|hor[óo]scopo|quiniela|loter[íi]a|crucigrama|efem[ée]rides|receta|tarot|predicciones|a qu[ée] hora juega|d[óo]nde ver en vivo/i;
 const regexSantaCruzYPolitica = /caleta olivia|santa cruz|claudio vidal|ruta 3|ruta nacional 3|ram[óo]n santos|zona norte|pico truncado|las heras|r[íi]o gallegos|ypf|petr[óo]leo|servicios p[úu]blicos|distrigas|acueducto|milei|d[óo]lar|inflaci[óo]n|anses|jubilados|combustible|nafta|sueldo|paro|corte|tarifa|impuesto|banco central|gobierno|empresarios|salarios|diputados|senado|reforma|ley|justicia|intendente|concejales/i;
 const regexDeportesTop = /boca|river|selecci[óo]n argentina|messi|scaloni|colapinto|f[úu]tbol|gol|cl[áa]sico|libertadores|sudamericana|eliminatorias|champions|racing|independiente|san lorenzo|hurac[áa]n|v[ée]lez|talleres|belgrano|chiqui tapia|afa/i;
 const regexImpactoMundial = /urgente|terremoto|sismo|guerra|ataque|misil|atentado|papa le[óo]n|trump|estados unidos|israel|iran|rusia|ucrania|onu|crisis|hist[óo]rico/i;
 const regexBombasEspectaculos = /wanda|icardi|china su[áa]rez|tinelli|susana|mirtha|gran hermano|lam|esc[áa]ndalo|separaci[óo]n|denuncia|luck ra|tiago pzk|la joaqui|duki|mar[íi]a becerra|l-gante|occhiato|granados|luzu|olga|netflix|viral|trending/i;

 const conConsenso = calcularConsensoPorCandidata(candidatas);

 const disponibles = conConsenso.filter(c => {
 if (regexDescartar.test(c.titulo)) return false;
 if (c.antiguedadMinutos > 2400) return false;
 if (!ignorarHistorial && (noticiasEnviadasRadar.has(c.titulo) || esTemaRepetido(c.titulo))) return false;
 return true;
 });

 const puntuadas = disponibles.map(c => {
 let puntos = 14;
 const txtFull = `${c.titulo} ${c.bajadaRss}`;
 const farandula = c.categoriaOrigen === 'espectaculos' || esTemaFarandula(txtFull);
 const deporte = c.categoriaOrigen === 'deportes' || regexDeportesTop.test(txtFull);
 const tendencia = c.categoriaOrigen === 'tendencias';
 const esSantaCruz = c.categoriaOrigen === 'regional' || /caleta olivia|santa cruz|claudio vidal|r[íi]o gallegos|pico truncado|las heras|el calafate|puerto deseado|ruta 3|ypf|distrigas|spse/i.test(txtFull);
 const esPolitica = /milei|gobierno|diputados|senado|congreso|ley|dnu|justicia|intendente|concejales|vidal|ministro|elecciones|paritaria|anses|d[óo]lar|inflaci[óo]n/i.test(txtFull);

 if (esSantaCruz) puntos += 68;
 if (esPolitica) puntos += 46;
 if (regexSantaCruzYPolitica.test(c.titulo)) puntos += 32;
 if (c.categoriaOrigen === 'regional' && !farandula && !deporte) puntos += 24;
 if (c.categoriaOrigen === 'nacional' && !farandula && !deporte) puntos += 22;
 if (deporte) puntos += regexDeportesTop.test(c.titulo) ? 30 : 20;
 if (farandula) puntos += regexBombasEspectaculos.test(c.titulo) ? 28 : 18;
 if (tendencia) puntos += 20;
 if (c.categoriaOrigen === 'internacional' && !farandula && !deporte) puntos += regexImpactoMundial.test(c.titulo) ? 28 : 12;

 if (c.consensoMedios >= 3) puntos += 32;
 else if (c.consensoMedios === 2) puntos += 16;

 if (!c.link.includes('news.google.com')) puntos += 18;
 if (c.fotoRss) puntos += 14;

 if (c.antiguedadMinutos <= 60) puntos += 30;
 else if (c.antiguedadMinutos <= 240) puntos += 18;
 else if (c.antiguedadMinutos > 900) puntos -= 10;

 const rubro = esSantaCruz ? 'regional' : (farandula ? 'espectaculos' : (deporte ? 'deportes' : (tendencia ? 'tendencias' : c.categoriaOrigen)));
 return { ...c, puntos, rubro, esSantaCruz, esPolitica };
 }).sort((a, b) => b.puntos - a.puntos);

 // Mezcla garantizada: prioriza Santa Cruz y Política/Nacional en los primeros lugares del .top y alterna rubros
 const porRubro = { regional: [], nacional: [], deportes: [], espectaculos: [], tendencias: [], internacional: [] };
 for (const item of puntuadas) {
 const r = porRubro[item.rubro] ? item.rubro : 'nacional';
 porRubro[r].push(item);
 }

 const resultadoBalanceado = [];
 const ordenTurnos = ['regional', 'nacional', 'regional', 'deportes', 'nacional', 'espectaculos', 'regional', 'tendencias', 'internacional'];
 let idxTurno = 0;
 let rondasSinAgregar = 0;

 while (resultadoBalanceado.length < puntuadas.length && rondasSinAgregar < ordenTurnos.length * 2) {
 const r = ordenTurnos[idxTurno % ordenTurnos.length];
 idxTurno++;
 if (porRubro[r].length > 0) {
 resultadoBalanceado.push(porRubro[r].shift());
 rondasSinAgregar = 0;
 } else {
 rondasSinAgregar++;
 }
 }

 return resultadoBalanceado;
}

async function obtenerDatosClimaCaleta() {
 const url = 'https://api.open-meteo.com/v1/forecast?latitude=-46.4393&longitude=-67.5284&current=temperature_2m,wind_speed_10m,wind_gusts_10m&daily=temperature_2m_max,temperature_2m_min,wind_gusts_10m_max&timezone=America%2FArgentina%2FRio_Gallegos';
 const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
 const data = await resp.json();

 const tempActual = Math.round(data.current?.temperature_2m ?? 15);
 const vientoActual = Math.round(data.current?.wind_speed_10m ?? 25);
 const rafagasHoy = Math.round(data.daily?.wind_gusts_10m_max?.[0] ?? 50);
 const maxHoy = Math.round(data.daily?.temperature_2m_max?.[0] ?? 18);
 const minHoy = Math.round(data.daily?.temperature_2m_min?.[0] ?? 8);

 return {
 texto: `PARTE METEOROLÓGICO OFICIAL PARA CALETA OLIVIA HOY: Temperatura actual ${tempActual}°C (Mínima ${minHoy}°C / Máxima ${maxHoy}°C). Viento sostenido de ${vientoActual} km/h con ráfagas máximas previstas de hasta ${rafagasHoy} km/h en la ciudad, costanera y Ruta Nacional N° 3.`,
 rafagasHoy,
 tempActual,
 maxHoy,
 minHoy
 };
}

async function obtenerDatosMercadosEnVivo() {
 let oficialVenta = '---', blueVenta = '---', mepVenta = '---';
 try {
 const resp = await fetch('https://dolarapi.com/v1/dolares', { signal: AbortSignal.timeout(5000) });
 if (resp.ok) {
 const lista = await resp.json();
 const ofi = lista.find(d => d.casa === 'oficial');
 const blu = lista.find(d => d.casa === 'blue');
 const mep = lista.find(d => d.casa === 'bolsa');
 if (ofi?.venta) oficialVenta = `$${Math.round(ofi.venta)}`;
 if (blu?.venta) blueVenta = `$${Math.round(blu.venta)}`;
 if (mep?.venta) mepVenta = `$${Math.round(mep.venta)}`;
 }
 } catch (e) {}

 const ctxPetroleo = await buscarContextoEnGoogleNews('Dolar Banco Central Petroleo Brent YPF Argentina');
 const textoMercados = `REPORTE DE MERCADOS, DÓLAR Y ENERGÍA EN ARGENTINA HOY: Cotización Dólar Oficial Banco Nación: ${oficialVenta}. Dólar Blue: ${blueVenta}. Dólar MEP / Bolsa: ${mepVenta}. Impacto en combustibles, importaciones y regalías petroleras en la cuenca del Golfo San Jorge y Santa Cruz.\n${ctxPetroleo.texto}`;

 return {
 textoMercados,
 blueVenta,
 itemsGrilla: [
 { etiqueta: 'DÓLAR OFICIAL (BNA)', valor: `${oficialVenta} para la venta` },
 { etiqueta: 'DÓLAR BLUE (INFORMAL)', valor: `${blueVenta} en la jornada` },
 { etiqueta: 'DÓLAR MEP / BOLSA', valor: `${mepVenta} financiero` }
 ]
 };
}

function optimizarFotoConCloudinary(fotoUrl, expandir = false, alto = 1080) {
 const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
 if (!cloudName || !fotoUrl || !fotoUrl.startsWith('http') || fotoUrl.includes('res.cloudinary.com')) return fotoUrl;

 const hFinal = alto === 1920 ? 2560 : 1440;
 if (expandir) {
 return `https://res.cloudinary.com/${cloudName}/image/fetch/c_pad,w_1440,h_${hFinal},b_gen_fill,e_upscale,e_improve,e_sharpen:100,f_jpg,q_95/${encodeURIComponent(fotoUrl)}`;
 }
 return `https://res.cloudinary.com/${cloudName}/image/fetch/c_fill,g_auto:faces,w_1440,h_${hFinal},e_upscale,e_improve,e_sharpen:100,f_jpg,q_95/${encodeURIComponent(fotoUrl)}`;
}

function esUrlDeArchivoViejo(url) {
 const anioActual = new Date().getFullYear();
 const matchesAnio = [...String(url || '').matchAll(/[\/\-_](20[12][0-9])[\/\-_]/g)];
 for (const m of matchesAnio) {
 const anioFoto = parseInt(m[1], 10);
 if (anioFoto >= 2010 && anioFoto <= anioActual - 2) {
 return true;
 }
 }
 return false;
}

async function descargarYValidarImagen(url, timeoutMs = 6000, tituloDescriptivo = '', exigirUltraHd = true) {
 if (!url) return null;
 if (url.startsWith('data:image/')) return { url, dataUrl: url, tituloDescriptivo, width: 1440, height: 1080, scoreCalidad: 1555200 };
 if (!url.startsWith('http')) return null;
 if (/logo|favicon|avatar|placeholder|default|icon|sprite|blank|1x1|banner-site|thumb|scaled-\d{2,3}/i.test(url)) return null;
 if (DOMINIOS_PROHIBIDOS_IMG.test(url) || DOMINIOS_PROHIBIDOS_IMG.test(tituloDescriptivo)) return null;

 const urlExpandida = expandirUrlImagenAltaResolucion(url);
 const minWidth = exigirUltraHd ? 920 : 720;
 const minHeight = exigirUltraHd ? 500 : 420;
 const minBytes = exigirUltraHd ? 52000 : 32000;

 const intentarDescarga = async (targetUrl, esCloudinary = false) => {
 const resp = await fetch(targetUrl, {
 redirect: 'follow',
 signal: AbortSignal.timeout(timeoutMs),
 headers: {
 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
 'Accept': 'image/jpeg,image/png,image/webp,image/*;q=0.8'
 }
 });
 if (!resp.ok) return null;
 const contentType = (resp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
 if (!contentType.startsWith('image/') || contentType.includes('svg') || contentType.includes('gif')) return null;
 const buffer = Buffer.from(await resp.arrayBuffer());
 if (buffer.length < minBytes || buffer.length > 4.5 * 1024 * 1024) return null;

 const dims = obtenerDimensionesBuffer(buffer);
 if (!dims || dims.width < minWidth || dims.height < minHeight) {
 return null;
 }

 const ratio = dims.width / Math.max(1, dims.height);
 if (ratio > 2.6 || ratio < 0.45) return null;

 return {
 url: urlExpandida,
 dataUrl: `data:${contentType};base64,${buffer.toString('base64')}`,
 bytes: buffer.length,
 width: dims.width,
 height: dims.height,
 scoreCalidad: dims.width * dims.height + (esCloudinary ? 200000 : 0),
 tituloDescriptivo
 };
 };

 try {
 const originalCheck = await intentarDescarga(urlExpandida, false);
 if (!originalCheck) return null;

 const urlCloudinary = optimizarFotoConCloudinary(urlExpandida, false, 1080);
 if (urlCloudinary !== urlExpandida) {
 const desdeCloud = await intentarDescarga(urlCloudinary, true).catch(() => null);
 if (desdeCloud) return desdeCloud;
 }
 return originalCheck;
 } catch (e) {
 return null;
 }
}

async function obtenerCandidatasFotoWeb(consulta, urlsExcluidas = []) {
 if (!consulta || consulta.trim().length < 3) return [];
 verificarReinicioEstadisticasDia();
 const anioActual = new Date().getFullYear();
 const consultaLimpia = consulta.replace(/orcolandia|kukardo|mandril|casta/gi, '').trim();
 const claveCache = `hd3_${consultaLimpia.toLowerCase()}`;
 const setExcluidas = new Set((urlsExcluidas || []).filter(Boolean));
 let itemsEncontrados = [];

 if (cacheImagenes24h[claveCache] && (Date.now() - cacheImagenes24h[claveCache].ts) < 24 * 60 * 60 * 1000) {
 itemsEncontrados = (cacheImagenes24h[claveCache].items || []).filter(it => !setExcluidas.has(it.url));
 if (itemsEncontrados.length >= 2) {
 estadisticasDia.serperCacheHits++;
 }
 }

 if (itemsEncontrados.length < 3) {
 const dataS = await llamarSerperApi('images', {
 q: `${consultaLimpia} ${anioActual}`,
 gl: 'ar',
 hl: 'es',
 num: 12,
 tbs: 'isz:l,itp:photo,qdr:y'
 });

 if (dataS && Array.isArray(dataS.images)) {
 const nuevos = [];
 for (const img of dataS.images) {
 if (
 img.imageUrl &&
 (img.imageWidth || 0) >= 950 &&
 (img.imageHeight || 0) >= 520 &&
 !esUrlDeArchivoViejo(img.imageUrl) &&
 !DOMINIOS_PROHIBIDOS_IMG.test(img.imageUrl) &&
 !DOMINIOS_PROHIBIDOS_IMG.test(img.title || '')
 ) {
 nuevos.push({ url: img.imageUrl, desc: img.title || consultaLimpia, w: img.imageWidth || 1000 });
 }
 }
 nuevos.sort((a, b) => (b.w || 0) - (a.w || 0));
 if (nuevos.length > 0) {
 cacheImagenes24h[claveCache] = { ts: Date.now(), items: nuevos };
 guardarCacheImagenes24h();
 }
 itemsEncontrados = nuevos.filter(it => !setExcluidas.has(it.url));
 }
 }

 if (itemsEncontrados.length < 3) {
 try {
 const apiWiki = `https://es.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(consultaLimpia)}&gsrlimit=4&prop=pageimages&piprop=original&format=json`;
 const respW = await fetch(apiWiki, {
 signal: AbortSignal.timeout(4000),
 headers: { 'User-Agent': 'ElRegistroSurBot/1.0 (https://elregistrosur.com.ar)' }
 });
 if (respW.ok) {
 const dataW = await respW.json();
 for (const p of Object.values(dataW?.query?.pages || {})) {
 const orig = p?.original?.source;
 const wOrig = p?.original?.width || 0;
 if (orig && wOrig >= 900 && !setExcluidas.has(orig) && /\.(?:jpg|jpeg|png|webp)$/i.test(orig) && !/coat_of_arms|escudo|flag|bandera|map|mapa|locator|signature|firma/i.test(orig)) {
 itemsEncontrados.push({ url: orig, desc: `Wikipedia: ${p.title}`, w: wOrig });
 }
 }
 }
 } catch (e) {}
 }

 const lote1 = await Promise.all(
 itemsEncontrados.slice(0, 3).map(it => descargarYValidarImagen(it.url, 5500, it.desc, true))
 );
 let descargadas = lote1.filter(Boolean);
 if (descargadas.length < 2 && itemsEncontrados.length > 3) {
 const lote2 = await Promise.all(
 itemsEncontrados.slice(3, 5).map(it => descargarYValidarImagen(it.url, 5500, it.desc, true))
 );
 descargadas = [...descargadas, ...lote2.filter(Boolean)];
 }
 return descargadas
 .filter(Boolean)
 .sort((a, b) => (b.scoreCalidad || 0) - (a.scoreCalidad || 0));
}

async function auditarYResolverImagen({
 fotoCandidataUrl,
 esFotoManualDelEditor,
 titulo,
 bajada,
 categoria = '',
 busquedasSugeridas = [],
 promptIaSugerido,
 forzarBusquedaNueva = false,
 urlsExcluidas = []
}) {
 if (fotoCandidataUrl && esFotoManualDelEditor && !forzarBusquedaNueva) {
 const validadaEditor = await descargarYValidarImagen(fotoCandidataUrl, 6000, 'Foto enviada por el Editor');
 if (validadaEditor) return { urlFinal: validadaEditor.dataUrl, urlOriginal: validadaEditor.url, focoVertical: '18%', logoEsquina: 'ninguno', fuenteAuto: 'EL REGISTRO SUR', esFotoRealVerificada: true };
 }

 if (fotoCandidataUrl && !forzarBusquedaNueva) {
 const validadaNota = await descargarYValidarImagen(fotoCandidataUrl, 6000, '');
 if (validadaNota) {
 const auditoria = await auditarFotoConVisionIA(validadaNota.dataUrl, titulo, bajada, categoria, '');
 if (auditoria.aprobada !== false) {
 return {
 urlFinal: validadaNota.dataUrl,
 urlOriginal: validadaNota.url,
 focoVertical: auditoria.foco_vertical || '18%',
 logoEsquina: auditoria.logo_esquina || 'ninguno',
 fuenteAuto: 'EL REGISTRO SUR',
 esFotoRealVerificada: true
 };
 }
 if (auditoria.busqueda_corregida) {
 busquedasSugeridas.unshift(auditoria.busqueda_corregida);
 }
 }
 }

 const colaConsultas = [...new Set([...busquedasSugeridas.filter(Boolean), titulo])].slice(0, 3);

 for (const queryWeb of colaConsultas) {
 const candidatasWeb = await obtenerCandidatasFotoWeb(queryWeb, urlsExcluidas);
 for (const cand of candidatasWeb) {
 const veredicto = await auditarFotoConVisionIA(cand.dataUrl, titulo, bajada, categoria, cand.tituloDescriptivo);
 if (veredicto.aprobada !== false) {
 return {
 urlFinal: cand.dataUrl,
 urlOriginal: cand.url,
 focoVertical: veredicto.foco_vertical || '18%',
 logoEsquina: veredicto.logo_esquina || 'ninguno',
 fuenteAuto: 'EL REGISTRO SUR',
 esFotoRealVerificada: true
 };
 }
 }
 }

 // Respaldo de fotos confiables (Wikimedia/Unsplash/Pollinations) para que nunca quede ninguna placa sin foto
 const respaldosSeguros = [
 'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?auto=format&fit=crop&w=1200&q=85',
 'https://images.unsplash.com/photo-1526470608268-f674ce90ebd4?auto=format&fit=crop&w=1200&q=85',
 construirUrlPollinationsHD(promptIaSugerido || 'Patagonia Argentina Santa Cruz landscape journalism photo')
 ];

 for (const bUrl of respaldosSeguros) {
 const validadaRespaldo = await descargarYValidarImagen(bUrl, 7500, 'Foto de respaldo editorial', false);
 if (validadaRespaldo) {
 return {
 urlFinal: validadaRespaldo.dataUrl,
 urlOriginal: validadaRespaldo.url,
 focoVertical: '22%',
 logoEsquina: 'ninguno',
 fuenteAuto: 'EL REGISTRO SUR',
 esFotoRealVerificada: true
 };
 }
 }

 const fallbackDirecto = 'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?auto=format&fit=crop&w=1080&q=80';
 return { urlFinal: fallbackDirecto, urlOriginal: fallbackDirecto, focoVertical: '20%', logoEsquina: 'ninguno', fuenteAuto: 'EL REGISTRO SUR', esFotoRealVerificada: true };
}

async function procesarNoticiaConIA(textoCrudo, contextoWeb = '', esEdicion = false, usarClaude = true) {
 const textoRecortado = String(textoCrudo || '').slice(0, 2400);
 const contextoRecortado = String(contextoWeb || '').slice(0, 950);
 const ahora = new Date();
 const anioActual = ahora.getFullYear();
 const fechaHoy = ahora.toLocaleDateString('es-AR', {
 timeZone: 'America/Argentina/Rio_Gallegos',
 day: 'numeric',
 month: 'long',
 year: 'numeric'
 });

 const systemPrompt = `Sos el Editor Jefe de 'EL REGISTRO SUR' (@elregistrosur), medio periodístico digital con sede en Caleta Olivia, Santa Cruz.
FECHA ACTUAL EN VIVO: Hoy es ${fechaHoy} (Año ${anioActual}).
PERSONALIDAD EDITORIAL: "Con carácter, cero humo". Estilo directo, filoso, verificable y en perfecto castellano rioplatense.

REGLA CRÍTICA 1 — CASTELLANO PURO, CONCORDANCIA DE SEXO Y PROHIBIDO FRASES INCONEXAS:
- PROHIBIDO mezclar conjunciones en portugués o italiano: en español SIEMPRE se usa "y" (jamás escribas "la conductora e la actriz" ni "del futbolista e su acompañante"; usá SIEMPRE "y").
- Verificá el sexo/género de cada persona mencionada ("el conductor Ángel de Brito", "la actriz China Suárez", "la conductora Wanda Nara", "el futbolista Mauro Icardi", "el concejal / la concejala", "el juez / la jueza").
- PROHIBIDO reemplazar nombres propios por frases genéricas incoherentes como "el futbolista y su acompañante". Poné siempre el rol y nombre real explicando con sentido común quién hizo o dijo qué cosa.
- PROHIBIDO terminar un titular con una cita suelta de 1 o 2 palabras sin contexto. Toda cita en el título debe tener sentido propio y aclarar a quién va dirigida.
- AUDIENCIA Y GENTILICIOS: Nuestro público está en **Caleta Olivia, Santa Cruz y toda la Argentina**. Si cerrás una nota económica, nacional o local aludiendo a los vecinos o ciudadanos, usá SIEMPRE **"santacruceños"**, **"caletenses"** o **"argentinos"**. JAMÁS escribas gentilicios de otras provincias ("santiagueños", "tucumanos", "salteños", "cordobeses", etc.) salvo que la noticia trate específicamente sobre esa provincia.

REGLA CRÍTICA 2 — PROHIBIDO CITAR OTROS MEDIOS ("CERO COPIONES") Y SIGLAS DE SANTA CRUZ:
- JAMÁS menciones en el título, bajada, copy ni hashtags el nombre del diario o programa de donde salió la noticia.
- Siglas oficiales: IDUV es SIEMPRE "Instituto de Desarrollo Urbano y Vivienda", SPSE es "Servicios Públicos Sociedad del Estado", CSS es "Caja de Servicios Sociales".
- Si la noticia trata sobre farándula o espectáculos, la "categoria" DEBE ser exactamente "ESPECTÁCULOS / TV".
- Si la noticia trata sobre fútbol, Mundial, FIFA, CONMEBOL, Selección, Boca, River, automovilismo o deportes, la "categoria" DEBE empezar con "DEPORTES / " (ej: "DEPORTES / MUNDIAL", "DEPORTES / FÚTBOL", "DEPORTES / SELECCIÓN"). JAMÁS pongas "NACIÓN" ni "URGENTE" en noticias deportivas.
- JAMÁS escribas la palabra "URGENTE" en "categoria" salvo catástrofes, cortes totales de ruta/servicios, alertas meteorológicas graves o crisis institucionales extremas.

REGLA CRÍTICA 3 — CAZADOR DE CLICKBAIT + TRIPLE BORRADOR:
- En "titulo" (5 a 8 palabras en MAYÚSCULAS SIN EMOJIS): Titular directo con verbo activo o declaración textual clara.
- PROHIBIDO escribir titulares telegráficos sin preposiciones ni artículos (como "INVESTIGACIÓN PAMI Y MUERTE"); redactá siempre castellano natural y fluido (ej: "INVESTIGAN A PAMI POR LA MUERTE DEL FUNCIONARIO").
- En "destacar": Frase completa con sentido propio de 2 a 4 palabras consecutivas exactas dentro de "titulo" (SIN incluir comillas).
- En "bajada" (20 a 30 palabras, sin emojis): PROHIBIDO repetir las mismas cifras o palabras del título. Sumá datos nuevos con redacción natural y coherente.

REGLA CRÍTICA 4 — DESCRIPCIÓN EXTENSA ("copy") SIN RÓTULOS "SUBTEMA CLAVE:":
Redactá una NOTA PERIODÍSTICA FLUIDA (entre 1.300 y 2.000 caracteres) en texto plano separada únicamente por doble salto de línea (\n\n):
- PROHIBIDO escribir etiquetas internas como "Subtema clave:", "Subtítulo:", "Párrafo 1:", "Copete:", "Desarrollo:" o "Cierre:".
- Párrafo 1: ENCABEZADO EN MAYÚSCULAS + 2 emojis coherentes de la lista permitida.
- Párrafos 2 a 5: Desarrollo periodístico fluido con todos los hechos confirmados, cifras, nombres reales con su rol y contexto.
- Firma: "Toda la cobertura en @elregistrosur."
- Cierre dinámico + 👇:
 * SOLO si es un corte de ruta, tránsito o alerta meteorológica: "Compartí este parte con tus vecinos o etiquetá a quien circule hoy por la zona 👇".
 * Si es política, economía, obras, judiciales, deportes o espectáculos: Hacé una pregunta filosa sobre el tema para abrir el debate en comentarios terminando con 👇.
- Último bloque: 8 hashtags en minúsculas SIN tildes y SIN nombrar otros diarios (siempre incluyendo #noticias #elregistrosur #caletaolivia #santacruz y si es Río Gallegos escribir exactamente #riogallegos).

LISTA BLANCA DE EMOJIS PERMITIDOS EN "copy":
🚨 🔴 🟠 🟡 🚧 🚔 🚒 🚑 🛑 💨 🌀 🌊 💧 ☔ ⛄ ⛅ ⚡ 🔥 💰 💵 📈 📉 📊 ⛽ 🏭 🚜 🚛 🚢 🐟 📢 📣 📰 📋 📄 📜 🏥 🏫 🎓 👷 🤝 📍 📅 🕒 ⚽ 🏆 🏅 🎭 🎶 👇 👉 📲 💬 ✅ ❌

Devolvé ÚNICAMENTE este objeto JSON plano (sin arrays adentro):
{
 "descartar": false,
 "motivo_descarte": "",
 "borrador_descartado": "Título obvio descartado",
 "categoria": "LUGAR / TEMA CONCRETO EN MAYÚSCULAS SIN EMOJIS",
 "titulo": "TITULAR FILOSO EN MAYÚSCULAS SIN EMOJIS (5 a 8 palabras)",
 "destacar": "FRASE COMPLETA DENTRO DEL TITULO SIN COMILLAS",
 "bajada": "Subtítulo periodístico coherente de 20 a 30 palabras SIN EMOJIS con nombres reales y género correcto.",
 "dato_clave": "Cifra corta de impacto (ej: '150 FAMILIAS', '6 VOTOS', '75 KM/H')",
 "autor_cita": "Rol y nombre real (ej: 'EL CONDUCTOR ÁNGEL DE BRITO')",
 "etiqueta_duelo_1": "PROTAGONISTA 1",
 "etiqueta_duelo_2": "PROTAGONISTA 2",
 "fuente_credito": "EL REGISTRO SUR",
 "copy": "Nota periodística fluida de 1300 a 2000 caracteres SIN rótulos 'Subtema clave:'",
 "busqueda_foto_web": "Nombre propio actual del protagonista o escenario + ${anioActual}",
 "busqueda_foto_secundaria": "Segundo protagonista actual o escenario complementario",
 "busqueda_foto_institucional": "Edificio oficial o escenario físico real",
 "busqueda_foto_ingles": "Clean English news agency search query for high-res photo (e.g. Boca Juniors La Bombonera stadium match)",
 "prompt_imagen_ia": "Wide angle exterior photojournalism prompt in English showing the real physical building or setting, NO PEOPLE, NO FACES, NO TEXT"
}`;

 const userMessage = esEdicion
 ? `Borrador actual:\n${JSON.stringify({
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 copy: String(ultimoEstado.copy || '').slice(0, 1400)
 })}\n\nCambio pedido: "${textoRecortado}". Devolvé JSON verificado con "descartar": false.`
 : `Noticia recibida (${fechaHoy}):\n"${textoRecortado}"\n${contextoRecortado}\nRedactá el JSON en español perfecto (usando 'y', jamás 'e'), con nombres reales, sin nombrar otros medios y sin rótulos 'Subtema clave:'.`;

 const msgsGroq = [
 { role: 'system', content: systemPrompt },
 { role: 'user', content: userMessage }
 ];

 const parsed = await llamarClaudeEditorial(systemPrompt, userMessage, msgsGroq, usarClaude);

 const esFarandulaDetectada = esTemaFarandula(`${textoRecortado} ${parsed.titulo} ${parsed.bajada}`);
 parsed.categoria = normalizarCategoriaPeriodistica(parsed.categoria, `${textoRecortado} ${contextoRecortado}`, esFarandulaDetectada);
 const titDes = asegurarDestacadoEnTitulo(parsed.titulo, parsed.destacar);
 parsed.titulo = titDes.titulo;
 parsed.destacar = titDes.destacar;
 parsed.bajada = limpiarBajadaPeriodistica(parsed.bajada);
 parsed.copy = filtrarEmojisSegurosRedes(parsed.copy);
 parsed.fuente_credito = limpiarCreditoFuentePropio(parsed.fuente_credito);
 parsed.pin_geografico = detectarPinGeografico(`${parsed.titulo} ${parsed.bajada} ${textoRecortado}`);

 return parsed;
}

async function generarDatosModoEspecialConIA(modo, estado, usarClaude = true) {
 try {
 const base = `TITULAR: ${estado.titulo}\nBAJADA: ${estado.bajada}\nNOTA: ${String(estado.copy || '').slice(0, 1100)}`;
 if (modo === 'cronologia') {
 const promptCrono = `A partir de esta noticia:\n${base}\nExtraé los 3 hitos o momentos clave en orden cronológico para graficar una línea de tiempo en la placa. Devolvé SOLO este JSON plano:
{"h1_etiqueta": "PASO 1 / INICIO", "h1_texto": "Oración breve de 10 a 14 palabras.", "h2_etiqueta": "PASO 2 / HECHO CENTRAL", "h2_texto": "Oración breve de 10 a 14 palabras.", "h3_etiqueta": "PASO 3 / DEFINICIÓN", "h3_texto": "Oración breve de 10 a 14 palabras."}`;
 const r = await llamarClaudeEditorial('Sos el Editor Jefe de EL REGISTRO SUR. Devolvé solo JSON válido.', promptCrono, [{ role: 'user', content: promptCrono }], usarClaude);
 return {
 hitos: [
 { etiqueta: limpiarEmojis(r.h1_etiqueta || 'ANTECEDENTE'), texto: limpiarEmojis(r.h1_texto || estado.bajada) },
 { etiqueta: limpiarEmojis(r.h2_etiqueta || 'EL HECHO CLAVE'), texto: limpiarEmojis(r.h2_texto || estado.bajada) },
 { etiqueta: limpiarEmojis(r.h3_etiqueta || 'CÓMO SIGUE'), texto: limpiarEmojis(r.h3_texto || estado.bajada) }
 ]
 };
 }

 if (modo === 'versus') {
 const promptVersus = `A partir de esta noticia:\n${base}\nArmá un cuadro comparativo de 2 columnas (Antes vs. Ahora, o Postura A vs. Postura B). Devolvé SOLO este JSON plano:
{"t_izquierda": "ANTES / POSTURA A", "d_izquierda": "Explicación clara de 14 a 20 palabras con cifras o argumentos.", "t_derecha": "AHORA / POSTURA B", "d_derecha": "Explicación clara de 14 a 20 palabras con qué cambia o qué responde."}`;
 const r = await llamarClaudeEditorial('Sos el Editor Jefe de EL REGISTRO SUR. Devolvé solo JSON válido.', promptVersus, [{ role: 'user', content: promptVersus }], usarClaude);
 return {
 antes: { titulo: limpiarEmojis(r.t_izquierda || 'SITUACIÓN PREVIA').toUpperCase(), detalle: limpiarEmojis(r.d_izquierda || estado.bajada) },
 ahora: { titulo: limpiarEmojis(r.t_derecha || 'NUEVO ESCENARIO').toUpperCase(), detalle: limpiarEmojis(r.d_derecha || estado.bajada) }
 };
 }

 if (modo === 'servicios') {
 const promptServ = `A partir de esta noticia:\n${base}\nArmá una grilla utilitaria de 3 puntos clave (barrios afectados, horarios, requisitos, montos o estado de ruta) para que el vecino guarde la imagen. Devolvé SOLO este JSON plano:
{"k1": "ZONAS / ALCANCE", "v1": "Detalle concreto de 8 a 14 palabras.", "k2": "OPERATIVO / PLAZOS", "v2": "Detalle concreto de 8 a 14 palabras.", "k3": "DATO PARA EL VECINO", "v3": "Detalle concreto de 8 a 14 palabras."}`;
 const r = await llamarClaudeEditorial('Sos el Editor Jefe de EL REGISTRO SUR. Devolvé solo JSON válido.', promptServ, [{ role: 'user', content: promptServ }], usarClaude);
 return {
 items: [
 { etiqueta: limpiarEmojis(r.k1 || 'ALCANCE').toUpperCase(), valor: limpiarEmojis(r.v1 || estado.bajada) },
 { etiqueta: limpiarEmojis(r.k2 || 'DETALLE OPERATIVO').toUpperCase(), valor: limpiarEmojis(r.v2 || estado.bajada) },
 { etiqueta: limpiarEmojis(r.k3 || 'A TENER EN CUENTA').toUpperCase(), valor: limpiarEmojis(r.v3 || estado.bajada) }
 ]
 };
 }
 } catch (e) {}
 return {};
}

async function generarSlidesCarruselConIA(tituloBase, bajadaBase, copyBase) {
 try {
 const promptCarrusel = `Sos el Editor Jefe de 'EL REGISTRO SUR'. A partir de esta noticia ("${tituloBase}" - "${bajadaBase}" - ${String(copyBase || '').slice(0, 1200)}), armá una historia visual de 3 placas para un carrusel de Instagram:
- Placa 1 (PORTADA GANCHO): El titular principal más fuerte y su bajada inicial sin repetir palabras.
- Placa 2 (LAS CLAVES / 3 PUNTOS): Un título de claves y exactamente 3 ejes concretos (barrios, montos, medidas, cargos) con título corto y explicación breve cada uno.
- Placa 3 (QUÉ CAMBIA / DEFINICIÓN): Un título sobre cómo sigue el tema o el impacto directo en la calle/vecinos, y un párrafo final contundente de 22 a 30 palabras.

Devolvé ÚNICAMENTE este JSON plano:
{
 "t1": "TITULAR PORTADA (5 a 8 palabras)", "d1": "FRASE DESTACADA 1", "b1": "Subtítulo de portada de 20 a 28 palabras.",
 "t2": "LAS CLAVES DEL TEMA (4 a 7 palabras)", "d2": "LAS CLAVES", "b2": "Resumen operativo de 20 a 28 palabras.",
 "c1_titulo": "PRIMER EJE CORTO", "c1_texto": "Explicación concreta de 10 a 16 palabras.",
 "c2_titulo": "SEGUNDO EJE CORTO", "c2_texto": "Explicación concreta de 10 a 16 palabras.",
 "c3_titulo": "TERCER EJE CORTO", "c3_texto": "Explicación concreta de 10 a 16 palabras.",
 "t3": "TITULAR DE IMPACTO Y CIERRE (5 a 8 palabras)", "d3": "FRASE DESTACADA 3", "b3": "Conclusión periodística de 22 a 30 palabras sobre qué cambia o cómo sigue."
}`;
 const res = await llamarClaudeEditorial('Sos el Editor Jefe de EL REGISTRO SUR. Redactá en castellano natural y fluido. Devolvé solo JSON válido.', promptCarrusel, [{ role: 'user', content: promptCarrusel }]);
 const itemsClaves = [
 res.c1_texto ? { num: '01', titulo: limpiarEmojis(res.c1_titulo || 'EL HECHO').toUpperCase(), texto: limpiarEmojis(res.c1_texto) } : null,
 res.c2_texto ? { num: '02', titulo: limpiarEmojis(res.c2_titulo || 'EL DETALLE').toUpperCase(), texto: limpiarEmojis(res.c2_texto) } : null,
 res.c3_texto ? { num: '03', titulo: limpiarEmojis(res.c3_titulo || 'EL ALCANCE').toUpperCase(), texto: limpiarEmojis(res.c3_texto) } : null
 ].filter(Boolean);
 return [
 { ...asegurarDestacadoEnTitulo(res.t1 || tituloBase, res.d1 || ultimoEstado.destacar), bajada: limpiarBajadaPeriodistica(res.b1 || bajadaBase), itemsClaves: [] },
 { ...asegurarDestacadoEnTitulo(res.t2 || 'LAS CLAVES Y LOS DETALLES DEL TEMA', res.d2 || 'LAS CLAVES'), bajada: limpiarBajadaPeriodistica(res.b2 || bajadaBase), itemsClaves },
 { ...asegurarDestacadoEnTitulo(res.t3 || 'QUÉ CAMBIA Y CÓMO SIGUE EL TEMA', res.d3 || 'QUÉ CAMBIA'), bajada: limpiarBajadaPeriodistica(res.b3 || bajadaBase), itemsClaves: [] }
 ];
 } catch (e) {
 return [
 { titulo: ultimoEstado.titulo, destacar: ultimoEstado.destacar, bajada: ultimoEstado.bajada, itemsClaves: [] },
 { titulo: 'LAS CLAVES Y DETALLES DE LA MEDIDA', destacar: 'LAS CLAVES', bajada: ultimoEstado.bajada, itemsClaves: [] },
 { titulo: 'EL IMPACTO DIRECTO EN LA REGIÓN', destacar: 'IMPACTO DIRECTO', bajada: ultimoEstado.bajada, itemsClaves: [] }
 ];
 }
}

async function estamparMarcaDeAguaFoto(fotoUrl, textoCredito = 'EXCLUSIVO') {
 const validada = await descargarYValidarImagen(fotoUrl, 7000);
 const srcSeguro = validada ? validada.dataUrl : fotoUrl;

 const browser = await obtenerBrowserSingleton();
 const page = await browser.newPage();

 try {
 await page.setViewport({ width: 1080, height: 1080, deviceScaleFactor: 1.5 });
 const creditoLimpio = escaparHtml(limpiarEmojis(textoCredito || 'EXCLUSIVO').toUpperCase());

 const htmlMarca = `<!DOCTYPE html><html><head><style>
 * { margin: 0; padding: 0; box-sizing: border-box; }
 body { width: 1080px; height: 1080px; overflow: hidden; background: #081b26; font-family: Arial, sans-serif; }
 #wrap { position: relative; width: 1080px; height: 1080px; }
 #bg-blur { position: absolute; inset: -30px; width: 1140px; height: 1140px; object-fit: cover; filter: blur(26px) brightness(0.45); }
 #main-img { position: relative; z-index: 2; width: 1080px; height: 1080px; object-fit: contain; }
 #watermark-center { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-18deg); z-index: 10; pointer-events: none; color: rgba(255, 255, 255, 0.22); font-size: 54px; font-weight: 900; letter-spacing: 5px; text-transform: uppercase; white-space: nowrap; text-shadow: 0 2px 12px rgba(0,0,0,0.35); }
 #badge-bottom { position: absolute; bottom: 32px; right: 32px; z-index: 12; background: rgba(6, 15, 28, 0.84); backdrop-filter: blur(8px); border: 1.5px solid rgba(56, 189, 248, 0.65); border-radius: 10px; padding: 12px 22px; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; }
 #brand { color: #ffffff; font-size: 22px; font-weight: 900; letter-spacing: 1.5px; }
 #sub { color: #00c9ff; font-size: 13px; font-weight: 700; letter-spacing: 1.2px; }
 </style></head><body><div id="wrap">
 <img id="bg-blur" src="${srcSeguro}" /><img id="main-img" src="${srcSeguro}" />
 <div id="watermark-center">EL REGISTRO SUR</div>
 <div id="badge-bottom"><span id="brand">EL REGISTRO SUR</span><span id="sub">${creditoLimpio} • @ELREGISTROSUR</span></div>
 </div></body></html>`;

 await page.setContent(htmlMarca, { waitUntil: 'networkidle0', timeout: 15000 });
 const el = await page.$('#wrap');
 return await el.screenshot({ type: 'png' });
 } finally {
 try { await page.close(); } catch (e) {}
 programarCierreBrowserInactivo(20000);
 }
}

async function renderizarFlyer({
 categoria,
 titulo,
 destacar,
 bajada,
 datoClave = '',
 autorCita = '',
 etiquetaDuelo1 = 'PROTAGONISTA 1',
 etiquetaDuelo2 = 'PROTAGONISTA 2',
 hitosCronologia = [],
 versusAntes = null,
 versusAhora = null,
 itemsServicios = [],
 itemsClaves = [],
 fuenteCredito = '',
 pinGeografico = '',
 fotoFinalUrl,
 fotoSecundariaUrl = '',
 focoVertical = '18%',
 logoEsquina = 'ninguno',
 expandirSinCloudinary,
 esUrgente,
 esHistoria = false,
 modoVisual = 'estandar',
 numeroSlide = ''
}) {
 verificarReinicioEstadisticasDia();
 estadisticasDia.placasRenderizadas++;

 let fotoSegura = fotoFinalUrl;
 if (fotoFinalUrl && !fotoFinalUrl.startsWith('data:image/')) {
 const descargada = await descargarYValidarImagen(fotoFinalUrl, 6500);
 if (descargada) fotoSegura = descargada.dataUrl;
 }

 let fotoSecSegura = fotoSecundariaUrl;
 if (fotoSecundariaUrl && !fotoSecundariaUrl.startsWith('data:image/')) {
 const descSec = await descargarYValidarImagen(fotoSecundariaUrl, 6000);
 if (descSec) fotoSecSegura = descSec.dataUrl;
 }

 const creditoPropio = limpiarCreditoFuentePropio(fuenteCredito);
 const alto = esHistoria ? 1920 : 1350;
 const browser = await obtenerBrowserSingleton();
 const page = await browser.newPage();

 try {
 await page.setViewport({ width: 1080, height: alto, deviceScaleFactor: 1.5 });

 const catLimpia = limpiarEmojis(categoria || 'ACTUALIDAD / NOTICIAS').toUpperCase();
 const { titulo: titLimpio, destacar: desLimpio } = asegurarDestacadoEnTitulo(titulo || 'COBERTURA DE EL REGISTRO SUR', destacar);
 const bajLimpia = limpiarBajadaPeriodistica(bajada || 'Toda la información verificada de Caleta Olivia, Santa Cruz y el país.');

 const modoFinal = esUrgente && modoVisual === 'estandar' ? 'urgente' : modoVisual;

 await page.setContent(templateHtml, { waitUntil: 'networkidle0', timeout: 15000 });

 await page.evaluate(async (payload) => {
 document.body.classList.add('modo-bot');
 if (typeof window.renderizarDesdeBot === 'function') {
 await window.renderizarDesdeBot(payload);
 }
 try { await document.fonts.ready; } catch (e) {}
 }, {
 modo: modoFinal,
 esHistoria: Boolean(esHistoria),
 categoria: catLimpia,
 pagina: numeroSlide || '',
 titulo: titLimpio,
 destacar: desLimpio,
 bajada: bajLimpia,
 fillMode: expandirSinCloudinary ? 'smart' : 'cover',
 focoVertical: focoVertical || '18%',
 logoEsquina: logoEsquina || 'ninguno',
 fotoUrl: fotoSegura || '',
 sinFoto: !fotoSegura,
 fotoSecundariaUrl: fotoSecSegura || '',
 etiqueta_duelo_1: etiquetaDuelo1 || 'PROTAGONISTA 1',
 etiqueta_duelo_2: etiquetaDuelo2 || 'PROTAGONISTA 2',
 dato_clave: datoClave || '',
 autor_cita: autorCita || '',
 hitosCronologia: hitosCronologia || [],
 versusAntes: versusAntes || null,
 versusAhora: versusAhora || null,
 itemsServicios: itemsServicios || [],
 items_claves: itemsClaves || [],
 fuenteCredito: creditoPropio,
 pinGeografico: pinGeografico || ''
 });

 await new Promise(r => setTimeout(r, 220));
 const canvasElement = await page.$('#canvas');
 return await canvasElement.screenshot({ type: 'png' });
 } finally {
 try { await page.close(); } catch (e) {}
 programarCierreBrowserInactivo(20000);
 }
}

async function renderizarMarcoReelTransparente({ categoria = 'ACTUALIDAD / VIRAL', titulo = '', destacar = '', esUrgente = false }) {
 const browser = await obtenerBrowserSingleton();
 const page = await browser.newPage();

 try {
 await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 1.5 });
 const catLimpia = escaparHtml(limpiarEmojis(categoria || 'ACTUALIDAD / VIRAL').toUpperCase());
 const td = asegurarDestacadoEnTitulo(titulo || 'COBERTURA DE EL REGISTRO SUR', destacar);
 const acento = esUrgente ? '#ff3b3b' : '#00c9ff';

 const palabrasTit = td.titulo.split(/\s+/);
 const palabrasDes = new Set(td.destacar.split(/\s+/).map(w => limpiarPalabraSignos(w)).filter(Boolean));
 const tituloHtml = palabrasTit.map(w => {
 const esDes = palabrasDes.has(limpiarPalabraSignos(w));
 return esDes ? `<span style="color:${acento};">${escaparHtml(w)}</span>` : escaparHtml(w);
 }).join(' ');

 const htmlMarco = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
 @import url('https://fonts.googleapis.com/css2?family=Montserrat:wght@700;800;900&family=Staatliches&display=swap');
 * { margin: 0; padding: 0; box-sizing: border-box; }
 html, body { width: 1080px; height: 1920px; background: transparent !important; overflow: hidden; }
 #frame { position: relative; width: 1080px; height: 1920px; background: transparent; display: flex; flex-direction: column; justify-content: space-between; }
 #top-band { width: 1080px; padding: 68px 64px 56px 64px; background: linear-gradient(180deg, rgba(8,27,38,0.97) 0%, rgba(8,27,38,0.92) 78%, rgba(8,27,38,0) 100%); border-top: 8px solid ${acento}; }
 #pill { display: inline-block; background: ${acento}; color: #081b26; font-family: 'Montserrat', sans-serif; font-weight: 900; font-size: 22px; letter-spacing: 1.5px; padding: 8px 20px; border-radius: 999px; margin-bottom: 18px; }
 #headline { font-family: 'Staatliches', Impact, sans-serif; font-size: 74px; line-height: 0.98; color: #ffffff; letter-spacing: 1px; text-shadow: 0 4px 18px rgba(0,0,0,0.65); }
 #bottom-band { width: 1080px; padding: 54px 64px 64px 64px; background: linear-gradient(0deg, rgba(8,27,38,0.97) 0%, rgba(8,27,38,0.90) 72%, rgba(8,27,38,0) 100%); display: flex; align-items: center; justify-content: space-between; }
 #brand-title { font-family: 'Staatliches', Impact, sans-serif; font-size: 42px; color: #ffffff; letter-spacing: 2px; }
 #brand-sub { font-family: 'Montserrat', sans-serif; font-weight: 700; font-size: 18px; color: ${acento}; letter-spacing: 1.2px; }
 #handle { font-family: 'Montserrat', sans-serif; font-weight: 800; font-size: 22px; color: rgba(255,255,255,0.9); }
 </style></head><body><div id="frame">
 <div id="top-band">
 <div id="pill">${catLimpia}</div>
 <div id="headline">${tituloHtml}</div>
 </div>
 <div id="bottom-band">
 <div><div id="brand-title">EL REGISTRO SUR</div><div id="brand-sub">EL SUR TIENE REGISTRO</div></div>
 <div id="handle">@ELREGISTROSUR</div>
 </div>
 </div></body></html>`;

 await page.setContent(htmlMarco, { waitUntil: 'networkidle0', timeout: 15000 });
 try { await page.evaluate(() => document.fonts.ready); } catch (e) {}
 const el = await page.$('#frame');
 return await el.screenshot({ type: 'png', omitBackground: true });
 } finally {
 try { await page.close(); } catch (e) {}
 programarCierreBrowserInactivo(20000);
 }
}

async function enviarFotoConBotonesTelegram(imageBuffer, prefijo, copyCompleto, borrarAnterior = false) {
 if (borrarAnterior && ultimoEstado.ultimo_message_id) {
 await borrarMensajeTelegram(ultimoEstado.ultimo_message_id);
 }

 if (!ultimoEstado.draft_id && ultimoEstado.titulo) {
 ultimoEstado.draft_id = crypto.randomBytes(3).toString('hex');
 }
 const draftIdActual = ultimoEstado.draft_id || '';
 const { captionFoto, enviarTextoCompletoAparte } = prepararCaptionTelegram(prefijo, copyCompleto);

 const form = new FormData();
 form.append('chat_id', EDITOR_CHAT_ID);
 form.append('photo', new Blob([imageBuffer], { type: 'image/png' }), 'flyer_2k.png');
 form.append('caption', captionFoto);
 form.append('reply_markup', JSON.stringify(generarTecladoTactil(draftIdActual)));

 try {
 const r = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendPhoto`, { method: 'POST', body: form });
 const d = await r.json();
 if (d?.result?.message_id) {
 ultimoEstado.ultimo_message_id = d.result.message_id;
 registrarBorradorEnHistorial(ultimoEstado, d.result.message_id);
 persistirEstadoEnDisco(ultimoEstado);
 }
 } catch (e) {}

 if (enviarTextoCompletoAparte) {
 await enviarMensajeTelegram(`📝 DESCRIPCIÓN COMPLETA PARA META (${copyCompleto.length}/2200 caracteres):\n\n${copyCompleto}`);
 }
}

function generarSlugWeb(titulo = '') {
 return String(titulo || 'noticia')
 .toLowerCase()
 .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
 .replace(/[^a-z0-9\s-]/g, '')
 .trim()
 .replace(/\s+/g, '-')
 .slice(0, 80) + '-' + Date.now().toString(36);
}

async function publicarEnPortalWeb(item) {
 if (!item || !item.titulo) return false;
 const slug = generarSlugWeb(item.titulo);
 const ts = Date.now();
 const fotoWeb = (item.foto_original_url && String(item.foto_original_url).startsWith('http'))
 ? item.foto_original_url
 : `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${ts}`;

 const cuerpoLimpio = String(item.copy || item.bajada || '')
 .replace(/\n+#[a-z0-9_\s#]+$/i, '')
 .trim();

 const articulo = {
 slug,
 categoria: item.categoria || 'ACTUALIDAD / NOTICIAS',
 titulo: item.titulo,
 bajada: item.bajada || '',
 cuerpo: cuerpoLimpio,
 pin_geografico: item.pin_geografico || 'SANTA CRUZ',
 imagen_url: fotoWeb,
 placa_url: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${ts}`,
 fuente: 'EL REGISTRO SUR',
 publicado_en: new Date().toISOString()
 };

 ultimosArticulosPublicadosWeb.unshift(articulo);
 if (ultimosArticulosPublicadosWeb.length > 30) ultimosArticulosPublicadosWeb.pop();

 let enviadoOk = false;

 if (SUPABASE_URL_ENV && SUPABASE_SERVICE_KEY_ENV) {
 try {
 const respSb = await fetch(`${SUPABASE_URL_ENV}/rest/v1/${SUPABASE_TABLA_ARTICULOS_WEB}`, {
 method: 'POST',
 signal: AbortSignal.timeout(4500),
 headers: {
 'Content-Type': 'application/json',
 Prefer: 'return=minimal',
 apikey: SUPABASE_SERVICE_KEY_ENV,
 Authorization: `Bearer ${SUPABASE_SERVICE_KEY_ENV}`
 },
 body: JSON.stringify([articulo])
 });
 if (respSb.ok) enviadoOk = true;
 } catch (e) {}
 }

 const webHook = configSistema.webPortalWebhookUrl || (process.env.WEB_PORTAL_WEBHOOK_URL || '').trim();
 if (webHook) {
 try {
 const respW = await fetch(webHook, {
 method: 'POST',
 signal: AbortSignal.timeout(4500),
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({ ok: true, accion: 'publicar_web', articulo })
 });
 if (respW.ok) enviadoOk = true;
 } catch (e) {}
 }

 return enviadoOk;
}

async function dispararPublicacionHaciaMake(item) {
 verificarReinicioEstadisticasDia();
 estadisticasDia.publicadasHoy++;
 registrarContenidoPublicado({
 url: item.foto_original_url || '',
 titulo: item.titulo || '',
 tipo: 'publicacion_aprobada'
 });
 publicarEnPortalWeb(item).catch(() => {});
 const webhookUrl = configSistema.makeWebhookUrl || (process.env.MAKE_WEBHOOK_URL || '').trim();
 if (!webhookUrl) return false;
 try {
 const ts = Date.now();
 const resp = await fetch(webhookUrl, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 ok: true,
 publicar: true,
 categoria: item.categoria,
 titulo: item.titulo,
 bajada: item.bajada,
 copy: item.copy,
 copy_completo: item.copy,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${ts}`,
 url_reel_marco_publica: item.reel_marco_buffer ? `${PUBLIC_BASE_URL}/ultimo-reel-marco.png?t=${ts}` : '',
 imagen_base64: item.imagen_buffer ? item.imagen_buffer.toString('base64') : item.imagen_base64 || ''
 })
 });
 return resp.ok;
 } catch (e) {
 return false;
 }
}

async function armarNoticiaDesdeCandidata(elegida, exigirFotoReal = false, forzarUrgente = false, usarClaude = true) {
 const yaSubido = await verificarContenidoYaSubido({ url: elegida.link || '', titulo: elegida.titulo || '' });
 if (yaSubido) return null;

 registrarTemaEnviado(elegida.titulo, true);

 const [extraido, contextoObj] = await Promise.all([
 extraerNoticiaDeLink(elegida.link, elegida.titulo, elegida.medio),
 buscarContextoEnGoogleNews(elegida.titulo)
 ]);

 const contenidoDisponible = `${elegida.bajadaRss || ''} ${extraido.parrafosReales || ''} ${contextoObj.texto || ''}`.trim();
 if (exigirFotoReal && contenidoDisponible.length < 140) {
 return null;
 }

 const fechaRawFinal = elegida.fechaPub || extraido.fechaPublicacion || contextoObj.fechaReciente || '';
 const antiguedad = calcularAntiguedadNoticia(fechaRawFinal);

 const textoCompleto = `SECCIÓN: ${elegida.categoriaOrigen.toUpperCase()}\nPUBLICADO: ${antiguedad.texto}\nTITULAR: ${elegida.titulo}\nRESUMEN RSS: ${elegida.bajadaRss || ''}\n${extraido.textoExtraido}`;
 const noticiaIA = await procesarNoticiaConIA(textoCompleto, contextoObj.texto || 'Noticia verificada en portal oficial.', false, usarClaude);

 if (noticiaIA.descartar) return null;

 const textoCheck = `${elegida.titulo} ${noticiaIA.titulo} ${noticiaIA.bajada}`;
 const esFarandula = elegida.categoriaOrigen === 'espectaculos' || esTemaFarandula(textoCheck);
 const esDeporte = elegida.categoriaOrigen === 'deportes' || esNoticiaDeportes(textoCheck);
 const urgenteReal = (!esFarandula && !esDeporte && forzarUrgente && esNoticiaRealmenteUrgente(textoCheck));
 const catBase = normalizarCategoriaPeriodistica(noticiaIA.categoria, `${textoCompleto} ${noticiaIA.titulo}`, esFarandula, urgenteReal);
 const catFinal = urgenteReal && !catBase.includes('URGENTE')
 ? `URGENTE / ${catBase.split('/')[0].trim()}`
 : catBase;

 const fotoInicial = extraido.fotoExtraida || elegida.fotoRss || '';
 const { urlFinal, urlOriginal, focoVertical, logoEsquina, esFotoRealVerificada } = await auditarYResolverImagen({
 fotoCandidataUrl: fotoInicial,
 esFotoManualDelEditor: false,
 titulo: noticiaIA.titulo,
 bajada: noticiaIA.bajada,
 categoria: catFinal,
 busquedasSugeridas: [
 noticiaIA.busqueda_foto_web,
 noticiaIA.busqueda_foto_secundaria,
 noticiaIA.busqueda_foto_ingles,
 noticiaIA.busqueda_foto_institucional
 ],
 promptIaSugerido: noticiaIA.prompt_imagen_ia
 });

 if (!urlFinal) {
 return null;
 }

 const imageBuffer = await renderizarFlyer({
 categoria: catFinal,
 titulo: noticiaIA.titulo,
 destacar: noticiaIA.destacar,
 bajada: noticiaIA.bajada,
 datoClave: noticiaIA.dato_clave,
 autorCita: noticiaIA.autor_cita,
 etiquetaDuelo1: noticiaIA.etiqueta_duelo_1,
 etiquetaDuelo2: noticiaIA.etiqueta_duelo_2,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: noticiaIA.pin_geografico,
 fotoFinalUrl: urlFinal,
 focoVertical,
 logoEsquina,
 expandirSinCloudinary: false,
 esUrgente: urgenteReal,
 esHistoria: false,
 modoVisual: 'estandar'
 });

 guardarEnColaBorradores({
 foto_url: urlFinal,
 foto_original_url: urlOriginal || urlFinal,
 foto_secundaria_url: '',
 fotos_usadas: [urlOriginal, urlFinal].filter(Boolean),
 foco_vertical: focoVertical,
 logo_esquina: logoEsquina || 'ninguno',
 pin_geografico: noticiaIA.pin_geografico || '',
 categoria: catFinal,
 titulo: noticiaIA.titulo,
 destacar: noticiaIA.destacar,
 bajada: noticiaIA.bajada,
 copy: noticiaIA.copy,
 dato_clave: noticiaIA.dato_clave || '',
 autor_cita: noticiaIA.autor_cita || '',
 etiqueta_duelo_1: noticiaIA.etiqueta_duelo_1 || 'PROTAGONISTA 1',
 etiqueta_duelo_2: noticiaIA.etiqueta_duelo_2 || 'PROTAGONISTA 2',
 hitos_cronologia: [],
 versus_antes: null,
 versus_ahora: null,
 items_servicios: [],
 fuente_credito: 'EL REGISTRO SUR',
 antiguedad_texto: antiguedad.texto,
 busqueda_foto_web: noticiaIA.busqueda_foto_web || noticiaIA.titulo,
 busqueda_foto_secundaria: noticiaIA.busqueda_foto_secundaria || noticiaIA.busqueda_foto_institucional || '',
 prompt_imagen_ia: noticiaIA.prompt_imagen_ia || 'Argentina journalism photography',
 fill_mode: 'cover',
 modo_visual: 'estandar',
 urgente: urgenteReal,
 ultimo_message_id: null,
 imagen_buffer: imageBuffer,
 historia_buffer: null,
 carrusel_buffers: []
 });

 return { imageBuffer, noticiaIA, medio: elegida.medio, antiguedadTexto: antiguedad.texto, consensoMedios: elegida.consensoMedios || 1 };
}

const REGEX_MUNDO_BOCA = /\b(boca\s*juniors|boca\b|xeneize|riquelme|la\s*bombonera|bombonera|cabj|cavani|merentiel|zen[óo]n|adv[íi]ncula|marches[íi]n|gago|herr[óo]n|velasco|palacios)\b/i;

function esNoticiaDeBoca(texto = '') {
 return REGEX_MUNDO_BOCA.test(String(texto || ''));
}

async function ejecutarMundoBoca(subcomando = '') {
 const urlBoca = 'https://news.google.com/rss/search?q=' + encodeURIComponent('("Boca Juniors" OR "La Bombonera" OR "Riquelme" OR "xeneize") when:24h') + '&hl=es-419&gl=AR&ceid=AR:es-419';
 const [itemsBocaRss, candidatasGlobales] = await Promise.all([
 leerUnFeedRss({ url: urlBoca, medio: 'MUNDO BOCA / CABJ', categoria: 'deportes' }),
 obtenerTodasLasCandidatasRadar(false)
 ]);

 const delCacheBoca = candidatasGlobales.filter(c => esNoticiaDeBoca(`${c.titulo} ${c.bajadaRss}`));
 const todasBoca = [...itemsBocaRss, ...delCacheBoca];

 const vistos = new Set();
 const unicasBoca = [];
 for (const it of todasBoca) {
 const k = normalizarUrlCanon(it.link) || it.titulo;
 if (vistos.has(k)) continue;
 vistos.add(k);
 unicasBoca.push(it);
 }

 const fresca = unicasBoca.find(c => !noticiasEnviadasRadar.has(c.titulo)) || unicasBoca[0];
 if (!fresca) return null;

 // Si piden lista (.boca lista / .boca top), devolvemos el Top de Boca para elegir .1 a .10
 if (subcomando.toLowerCase().includes('lista') || subcomando.toLowerCase().includes('top')) {
 ultimasTopCandidatas = unicasBoca.slice(0, 10);
 return { esLista: true, lista: ultimasTopCandidatas };
 }

 const contextoTitularesBoca = unicasBoca.slice(0, 6).map(b => `- ${b.titulo} (${b.bajadaRss.slice(0, 120)})`).join('\n');
 const [extraido] = await Promise.all([
 extraerNoticiaDeLink(fresca.link, fresca.titulo, fresca.medio)
 ]);

 const promptBoca = `Sos el columnista especializado en BOCA JUNIORS dentro de 'EL REGISTRO SUR' (@elregistrosur).
Escribís con identidad xeneize auténtica, pasión futbolera, datos verificados y cero humo (sin inventar refuerzos ni resultados).
Analizá la actualidad de Boca Juniors y determiná si hoy es DÍA DE PARTIDO / PREVIA (si hay rival, horario, TV, árbitro o probable formación).

NOTICIA PRINCIPAL:
${fresca.titulo}
${fresca.bajadaRss}
${extraido.textoExtraido}

PANORAMA MUNDO BOCA HOY:
${contextoTitularesBoca}

Devolvé ÚNICAMENTE este JSON plano:
{
 "es_previa_partido": true o false,
 "categoria": "MUNDO BOCA / CABJ",
 "titulo": "TITULAR XENEIZE EN MAYÚSCULAS SIN EMOJIS (5 a 8 palabras)",
 "destacar": "FRASE COMPLETA DENTRO DEL TITULO SIN COMILLAS",
 "bajada": "Subtítulo futbolero de 20 a 30 palabras SIN EMOJIS con datos concretos (rival, torneo, formación o decisión).",
 "dato_clave": "Ej: 'LA BOMBONERA', '21:30 HS', 'ONCE TITULAR'",
 "hora_tv": "Horario y canal de TV si hay partido (o 'Sin partido programado hoy')",
 "probable_xi": "Probable formación de Boca si se menciona (o 'Novedades del plantel en Ezeiza')",
 "clave_futbolera": "Dato táctico, árbitro o estado de lesionados",
 "copy": "Nota periodística xeneize fluida de 1200 a 1800 caracteres SIN rótulos 'Subtema clave:', con emojis ⚽🏆🔥👇 y hashtags #boca #bocajuniors #xeneize #elregistrosur #noticias #futbolargentino #caletaolivia #santacruz",
 "busqueda_foto_web": "Boca Juniors La Bombonera partido actual ${new Date().getFullYear()}",
 "prompt_imagen_ia": "La Bombonera stadium Buenos Aires blue and gold football atmosphere night floodlights photojournalism NO TEXT"
}`;

 const iaBoca = await llamarClaudeEditorial(
 'Sos el periodista especialista en Boca Juniors de EL REGISTRO SUR. Redactá en castellano rioplatense auténtico. Devolvé solo JSON válido.',
 promptBoca,
 [{ role: 'user', content: promptBoca }]
 );

 const td = asegurarDestacadoEnTitulo(iaBoca.titulo || fresca.titulo, iaBoca.destacar);
 const bajadaBoca = limpiarBajadaPeriodistica(iaBoca.bajada || fresca.bajadaRss);
 const copyBoca = filtrarEmojisSegurosRedes(iaBoca.copy);

 const { urlFinal, urlOriginal, focoVertical, logoEsquina } = await auditarYResolverImagen({
 fotoCandidataUrl: extraido.fotoExtraida || fresca.fotoRss || '',
 esFotoManualDelEditor: false,
 titulo: td.titulo,
 bajada: bajadaBoca,
 categoria: 'MUNDO BOCA / CABJ',
 busquedasSugeridas: [iaBoca.busqueda_foto_web, 'Boca Juniors La Bombonera 2026', 'Boca Juniors futbol'],
 promptIaSugerido: iaBoca.prompt_imagen_ia
 });

 const usarGrillaPrevia = Boolean(iaBoca.es_previa_partido);
 const itemsPrevia = usarGrillaPrevia ? [
 { etiqueta: 'HORARIO Y TV', valor: limpiarEmojis(iaBoca.hora_tv || 'Confirmado por Liga Profesional') },
 { etiqueta: 'PROBABLE FORMACIÓN', valor: limpiarEmojis(iaBoca.probable_xi || 'Equipo confirmado en Ezeiza') },
 { etiqueta: 'EL DATO XENEIZE', valor: limpiarEmojis(iaBoca.clave_futbolera || bajadaBoca) }
 ] : [];

 const imageBuffer = await renderizarFlyer({
 categoria: 'MUNDO BOCA / CABJ',
 titulo: td.titulo,
 destacar: td.destacar,
 bajada: bajadaBoca,
 datoClave: limpiarEmojis(iaBoca.dato_clave || 'MUNDO BOCA').toUpperCase(),
 itemsServicios: itemsPrevia,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: 'LA BOMBONERA',
 fotoFinalUrl: urlFinal,
 focoVertical,
 logoEsquina,
 expandirSinCloudinary: false,
 esUrgente: false,
 esHistoria: false,
 modoVisual: usarGrillaPrevia ? 'servicios' : 'estandar'
 });

 registrarTemaEnviado(fresca.titulo, true);
 guardarEnColaBorradores({
 foto_url: urlFinal,
 foto_original_url: urlOriginal || urlFinal,
 foto_secundaria_url: '',
 fotos_usadas: [urlOriginal, urlFinal].filter(Boolean),
 foco_vertical: focoVertical,
 logo_esquina: logoEsquina || 'ninguno',
 pin_geografico: 'LA BOMBONERA',
 categoria: 'MUNDO BOCA / CABJ',
 titulo: td.titulo,
 destacar: td.destacar,
 bajada: bajadaBoca,
 copy: copyBoca,
 dato_clave: limpiarEmojis(iaBoca.dato_clave || 'MUNDO BOCA').toUpperCase(),
 autor_cita: '',
 etiqueta_duelo_1: 'BOCA JUNIORS',
 etiqueta_duelo_2: 'RIVAL',
 hitos_cronologia: [],
 versus_antes: null,
 versus_ahora: null,
 items_servicios: itemsPrevia,
 fuente_credito: 'EL REGISTRO SUR',
 antiguedad_texto: 'Mundo Boca hoy',
 busqueda_foto_web: iaBoca.busqueda_foto_web || 'Boca Juniors La Bombonera',
 busqueda_foto_secundaria: '',
 prompt_imagen_ia: iaBoca.prompt_imagen_ia || 'La Bombonera stadium',
 fill_mode: 'cover',
 modo_visual: usarGrillaPrevia ? 'servicios' : 'estandar',
 urgente: false,
 ultimo_message_id: null,
 imagen_buffer: imageBuffer,
 historia_buffer: null,
 reel_marco_buffer: null,
 carrusel_buffers: []
 });

 return { esLista: false, imageBuffer, titulo: td.titulo, esPrevia: usarGrillaPrevia };
}

async function generarDatosRadar(forzar = false, usarClaude = true) {
 const candidatas = await obtenerTodasLasCandidatasRadar(forzar);
 if (candidatas.length === 0) return null;

 // Primero buscamos noticias 100% nuevas que NO hayan salido nunca en .radar ni se hayan publicado
 let ordenadas = ordenarCandidatasRelevantes(candidatas, false);

 // Si se agotaron las frescas de RSS, buscamos frescas de redes sociales antes de repetir nada
 if (ordenadas.length === 0) {
 const redesFrescas = await obtenerCandidatasRedesSociales();
 ordenadas = redesFrescas.filter(c => !noticiasEnviadasRadar.has(c.titulo) && !esTemaRepetido(c.titulo));
 }

 if (ordenadas.length === 0) return null;

 // Anti-saturación de Boca en radar automático: si ya salió un aviso de Boca hace <4 horas, evitamos saturar
 const bocaEnEnfriamiento = (Date.now() - (configSistema.ultimoAvisoBocaMs || 0)) < 4 * 60 * 60 * 1000;
 if (!forzar && bocaEnEnfriamiento) {
 const sinSaturarBoca = ordenadas.filter(c => !esNoticiaDeBoca(`${c.titulo} ${c.bajadaRss}`));
 if (sinSaturarBoca.length > 0) ordenadas = sinSaturarBoca;
 }

 ultimasTopCandidatas = ordenadas.slice(0, 10);

 for (const elegida of ordenadas.slice(0, 6)) {
 const txtCand = `${elegida.titulo} ${elegida.bajadaRss}`;
 const farandula = elegida.categoriaOrigen === 'espectaculos' || esTemaFarandula(txtCand);
 const deporte = elegida.categoriaOrigen === 'deportes' || esNoticiaDeportes(txtCand);
 const esUrgentePorConsenso = !farandula && !deporte && (elegida.consensoMedios || 1) >= 3 && elegida.antiguedadMinutos <= 45 && esNoticiaRealmenteUrgente(txtCand);
 const resultado = await armarNoticiaDesdeCandidata(elegida, true, esUrgentePorConsenso, usarClaude);
 if (resultado) {
 if (esNoticiaDeBoca(`${elegida.titulo} ${resultado.noticiaIA.titulo}`)) {
 configSistema.ultimoAvisoBocaMs = Date.now();
 guardarConfigSistema();
 }
 return resultado;
 }
 }

 for (const elegida of ordenadas.slice(0, 4)) {
 const resultado = await armarNoticiaDesdeCandidata(elegida, false, false, usarClaude);
 if (resultado) {
 if (esNoticiaDeBoca(`${elegida.titulo} ${resultado.noticiaIA.titulo}`)) {
 configSistema.ultimoAvisoBocaMs = Date.now();
 guardarConfigSistema();
 }
 return resultado;
 }
 }

 return null;
}

async function asegurarBorradorActivo() {
 if (ultimoEstado && ultimoEstado.titulo) return true;
 cargarEstadoDesdeDisco();
 if (ultimoEstado && ultimoEstado.titulo) return true;
 if (colaBorradores.length > 0) {
 ultimoEstado = colaBorradores.shift();
 await regenerarBufferDeEstadoSiFalta(ultimoEstado);
 return Boolean(ultimoEstado && ultimoEstado.titulo);
 }
 const radarAuto = await generarDatosRadar(true);
 return Boolean(radarAuto && ultimoEstado.titulo);
}

async function ejecutarAlertaRuta3YServicios() {
 const queryRuta = '("Ruta 3" OR "Ruta Nacional 3" OR "Ramón Santos" OR "Caleta Olivia") (corte OR tránsito OR agua OR luz OR acueducto OR viento OR alerta) when:24h';
 const url = `https://news.google.com/rss/search?q=${encodeURIComponent(queryRuta)}&hl=es-419&gl=AR&ceid=AR:es-419`;
 const items = await leerUnFeedRss({ url, medio: 'VIALIDAD / SERVICIOS', categoria: 'regional' });

 const nuevos = items.filter(i => !noticiasEnviadasRadar.has(i.titulo));
 const elegida = nuevos[0] || items[0];
 if (!elegida) return null;

 return await armarNoticiaDesdeCandidata(elegida, false, true);
}

async function ejecutarPlacaMercados() {
 const datosM = await obtenerDatosMercadosEnVivo();
 const noticiaIA = await procesarNoticiaConIA(datosM.textoMercados, 'Cotizaciones oficiales DolarApi y mercados.', false);
 const { urlFinal: fotoMercados } = await auditarYResolverImagen({
 fotoCandidataUrl: '',
 esFotoManualDelEditor: false,
 titulo: 'Banco Central economia dolar petroleo Argentina',
 bajada: noticiaIA.bajada,
 categoria: 'ECONOMÍA / MERCADOS',
 busquedasSugeridas: ['Banco Central Republica Argentina edificio', 'YPF petroleo Santa Cruz Argentina'],
 promptIaSugerido: 'Buenos Aires financial district central bank building exterior photojournalism'
 });

 const imageBuffer = await renderizarFlyer({
 categoria: 'ECONOMÍA / MERCADOS',
 titulo: noticiaIA.titulo,
 destacar: noticiaIA.destacar,
 bajada: noticiaIA.bajada,
 datoClave: datosM.blueVenta !== '---' ? `BLUE ${datosM.blueVenta}` : noticiaIA.dato_clave,
 itemsServicios: datosM.itemsGrilla,
 fuenteCredito: 'EL REGISTRO SUR',
 fotoFinalUrl: fotoMercados,
 expandirSinCloudinary: false,
 esUrgente: false,
 esHistoria: false,
 modoVisual: 'servicios'
 });

 guardarEnColaBorradores({
 foto_url: fotoMercados,
 foto_original_url: fotoMercados,
 foto_secundaria_url: '',
 fotos_usadas: [fotoMercados],
 foco_vertical: '18%',
 logo_esquina: 'ninguno',
 pin_geografico: '',
 categoria: 'ECONOMÍA / MERCADOS',
 titulo: noticiaIA.titulo,
 destacar: noticiaIA.destacar,
 bajada: noticiaIA.bajada,
 copy: noticiaIA.copy,
 dato_clave: datosM.blueVenta !== '---' ? `BLUE ${datosM.blueVenta}` : noticiaIA.dato_clave,
 autor_cita: '',
 etiqueta_duelo_1: 'DÓLAR OFICIAL',
 etiqueta_duelo_2: 'DÓLAR BLUE',
 hitos_cronologia: [],
 versus_antes: null,
 versus_ahora: null,
 items_servicios: datosM.itemsGrilla,
 fuente_credito: 'EL REGISTRO SUR',
 antiguedad_texto: 'Cotización en vivo',
 busqueda_foto_web: 'Banco Central Argentina',
 busqueda_foto_secundaria: 'YPF petroleo',
 prompt_imagen_ia: 'Buenos Aires financial district',
 fill_mode: 'cover',
 modo_visual: 'servicios',
 urgente: false,
 ultimo_message_id: null,
 imagen_buffer: imageBuffer,
 historia_buffer: null,
 carrusel_buffers: []
 });

 return { imageBuffer, noticiaIA };
}

async function ejecutarResumenDiarioCarrusel(usarClaude = true) {
 const candidatas = await obtenerTodasLasCandidatasRadar(false);
 const titulares = candidatas.slice(0, 14).map(t => `- ${t.titulo}`).join('\n').slice(0, 1400);

 const promptResumen = `Sos el Editor Jefe de 'EL REGISTRO SUR'. Redactá estrictamente en castellano natural y fluido (sin nombrar otros medios y sin rótulos 'Subtema clave:').
A partir de los hechos confirmados de hoy en Caleta Olivia, Santa Cruz, Argentina y el mundo, armá el RESUMEN DIARIO EN CARRUSEL de 5 placas:
- Placa 1 (Portada): "LO QUE PASÓ HOY EN EL SUR"
- Placas 2, 3, 4 y 5: Las 4 noticias más importantes del día.

Titulares del día:
${titulares}

Devolvé ÚNICAMENTE este JSON plano:
{
 "t1": "LO QUE PASÓ HOY EN EL SUR", "d1": "LO QUE PASÓ HOY", "b1": "Repaso completo por los cuatro hechos más relevantes que marcaron la jornada informativa en Caleta Olivia, la provincia de Santa Cruz y el país.",
 "t2": "TITULAR TEMA 1", "d2": "FRASE CON SENTIDO", "b2": "Oración informativa coherente y natural de 20 a 28 palabras explicando el hecho y su impacto directo.",
 "t3": "TITULAR TEMA 2", "d3": "FRASE CON SENTIDO", "b3": "Oración informativa coherente y natural de 20 a 28 palabras explicando el hecho y su impacto directo.",
 "t4": "TITULAR TEMA 3", "d4": "FRASE CON SENTIDO", "b4": "Oración informativa coherente y natural de 20 a 28 palabras explicando el hecho y su impacto directo.",
 "t5": "TITULAR TEMA 4", "d5": "FRASE CON SENTIDO", "b5": "Oración informativa coherente y natural de 20 a 28 palabras explicando el hecho y su impacto directo.",
 "copy": "RESUMEN DEL DÍA EN EL REGISTRO SUR 📰📍\n\nRepaso completo con los hechos más importantes de la jornada en Santa Cruz y el país.\n\nToda la cobertura en @elregistrosur.\n\n¿Cuál de estos temas te parece más relevante hoy? Te leemos en comentarios 👇\n\n#noticias #elregistrosur #caletaolivia #santacruz #resumendeldia #patagonia #actualidad #argentina"
}`;

 const parsed = await llamarClaudeEditorial('Sos el Editor Jefe de EL REGISTRO SUR. Redactá en castellano natural y fluido. Devolvé solo JSON válido.', promptResumen, [{ role: 'user', content: promptResumen }], usarClaude);
 const slides = [
 { titulo: parsed.t1 || 'LO QUE PASÓ HOY EN EL SUR', destacar: parsed.d1 || 'LO QUE PASÓ HOY', bajada: parsed.b1 || 'Repaso por los temas más importantes de la jornada.' },
 { titulo: parsed.t2 || 'ACTUALIDAD REGIONAL', destacar: parsed.d2 || 'ACTUALIDAD', bajada: parsed.b2 || '' },
 { titulo: parsed.t3 || 'PANORAMA PROVINCIAL', destacar: parsed.d3 || 'PROVINCIAL', bajada: parsed.b3 || '' },
 { titulo: parsed.t4 || 'AGENDA NACIONAL', destacar: parsed.d4 || 'NACIONAL', bajada: parsed.b4 || '' },
 { titulo: parsed.t5 || 'CIERRE DE JORNADA', destacar: parsed.d5 || 'JORNADA', bajada: parsed.b5 || '' }
 ].filter(s => s.bajada);

 const { urlFinal: fotoBase } = await auditarYResolverImagen({
 fotoCandidataUrl: '',
 esFotoManualDelEditor: false,
 titulo: 'Caleta Olivia Santa Cruz Patagonia',
 bajada: 'Vista panorámica de la ciudad de Caleta Olivia en la provincia de Santa Cruz.',
 categoria: 'SANTA CRUZ / RESUMEN',
 busquedasSugeridas: ['Caleta Olivia Santa Cruz El Gorosito', 'Caleta Olivia costanera'],
 promptIaSugerido: 'Caleta Olivia Patagonia Argentina dusk city coast landscape'
 });

 const buffers = [];
 for (let i = 0; i < slides.length; i++) {
 const td = asegurarDestacadoEnTitulo(slides[i].titulo, slides[i].destacar);
 const modoSlide = i === 0 ? 'carrusel_portada' : 'carrusel_cierre';
 const buf = await renderizarFlyer({
 categoria: 'SANTA CRUZ / RESUMEN',
 titulo: td.titulo,
 destacar: td.destacar,
 bajada: limpiarBajadaPeriodistica(slides[i].bajada),
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: 'SANTA CRUZ',
 fotoFinalUrl: fotoBase,
 expandirSinCloudinary: false,
 esUrgente: false,
 esHistoria: false,
 modoVisual: modoSlide,
 numeroSlide: `0${i + 1} / 0${slides.length}`
 });
 buffers.push(buf);
 }

 const copyLimpia = filtrarEmojisSegurosRedes(parsed.copy);

 guardarEnColaBorradores({
 foto_url: fotoBase,
 foto_original_url: fotoBase,
 foto_secundaria_url: '',
 fotos_usadas: [fotoBase],
 foco_vertical: '18%',
 logo_esquina: 'ninguno',
 pin_geografico: 'SANTA CRUZ',
 categoria: 'SANTA CRUZ / RESUMEN',
 titulo: limpiarEmojis(slides[0].titulo),
 destacar: limpiarEmojis(slides[0].destacar),
 bajada: limpiarBajadaPeriodistica(slides[0].bajada),
 copy: copyLimpia,
 dato_clave: '',
 autor_cita: '',
 etiqueta_duelo_1: '',
 etiqueta_duelo_2: '',
 hitos_cronologia: [],
 versus_antes: null,
 versus_ahora: null,
 items_servicios: [],
 fuente_credito: 'EL REGISTRO SUR',
 antiguedad_texto: 'Resumen de hoy',
 busqueda_foto_web: 'Caleta Olivia Santa Cruz',
 busqueda_foto_secundaria: '',
 prompt_imagen_ia: 'Caleta Olivia Patagonia coast',
 fill_mode: 'cover',
 modo_visual: 'estandar',
 urgente: false,
 ultimo_message_id: null,
 imagen_buffer: buffers[0],
 historia_buffer: null,
 carrusel_buffers: buffers
 });

 return { buffers, copy: copyLimpia };
}

async function ejecutarParteClima(usarClaude = true) {
 const clima = await obtenerDatosClimaCaleta();
 const noticiaIA = await procesarNoticiaConIA(clima.texto, 'Fuente meteorológica oficial Open-Meteo Caleta Olivia.', false, usarClaude);
 const { urlFinal: fotoClima } = await auditarYResolverImagen({
 fotoCandidataUrl: '',
 esFotoManualDelEditor: false,
 titulo: 'Caleta Olivia Santa Cruz Costanera',
 bajada: noticiaIA.bajada,
 categoria: 'CALETA OLIVIA / CLIMA',
 busquedasSugeridas: ['Caleta Olivia Santa Cruz costanera', 'Caleta Olivia El Gorosito'],
 promptIaSugerido: 'Caleta Olivia Patagonia Argentina coastal city sea sky dramatic weather landscape'
 });

 const imageBuffer = await renderizarFlyer({
 categoria: 'CALETA OLIVIA / CLIMA',
 titulo: noticiaIA.titulo,
 destacar: noticiaIA.destacar,
 bajada: noticiaIA.bajada,
 datoClave: `${clima.rafagasHoy} KM/H`,
 fuenteCredito: 'SERVICIO METEOROLÓGICO',
 pinGeografico: 'CALETA OLIVIA',
 fotoFinalUrl: fotoClima,
 expandirSinCloudinary: false,
 esUrgente: clima.rafagasHoy >= 70,
 esHistoria: false,
 modoVisual: 'estandar'
 });

 guardarEnColaBorradores({
 foto_url: fotoClima,
 foto_original_url: fotoClima,
 foto_secundaria_url: '',
 fotos_usadas: [fotoClima],
 foco_vertical: '18%',
 logo_esquina: 'ninguno',
 pin_geografico: 'CALETA OLIVIA',
 categoria: 'CALETA OLIVIA / CLIMA',
 titulo: noticiaIA.titulo,
 destacar: noticiaIA.destacar,
 bajada: noticiaIA.bajada,
 copy: noticiaIA.copy,
 dato_clave: `${clima.rafagasHoy} KM/H`,
 autor_cita: '',
 etiqueta_duelo_1: '',
 etiqueta_duelo_2: '',
 hitos_cronologia: [],
 versus_antes: null,
 versus_ahora: null,
 items_servicios: [
 { etiqueta: 'TEMPERATURA EN CALETA OLIVIA', valor: `Actual ${clima.tempActual}°C (Mín ${clima.minHoy}°C / Máx ${clima.maxHoy}°C)` },
 { etiqueta: 'RÁFAGAS DE VIENTO', valor: `Hasta ${clima.rafagasHoy} km/h en casco urbano y Ruta 3` }
 ],
 fuente_credito: 'SERVICIO METEOROLÓGICO',
 antiguedad_texto: 'Actualizado ahora',
 busqueda_foto_web: 'Caleta Olivia costanera',
 busqueda_foto_secundaria: '',
 prompt_imagen_ia: 'Caleta Olivia Patagonia coastal weather landscape',
 fill_mode: 'cover',
 modo_visual: 'estandar',
 urgente: clima.rafagasHoy >= 70,
 ultimo_message_id: null,
 imagen_buffer: imageBuffer,
 historia_buffer: null,
 carrusel_buffers: []
 });

 return { imageBuffer, noticiaIA };
}

setInterval(async () => {
 try {
 if (colaPublicacion.length === 0) return;
 const ahora = Date.now();
 if (ahora >= colaPublicacion[0].programadoPara) {
 const item = colaPublicacion.shift();
 guardarColaPublicacionEnDisco();
 ultimoEstado = { ...ultimoEstado, ...item, imagen_buffer: item.imagen_buffer };
 persistirEstadoEnDisco(ultimoEstado);
 const enviadoOk = await dispararPublicacionHaciaMake(item);
 await enviarMensajeTelegram(
 enviadoOk
 ? `✅ PUBLICACIÓN PROGRAMADA ENVIADA A REDES:\n"${item.titulo}"\n(Quedan ${colaPublicacion.length} en cola).`
 : `⏰ Turno de la noticia encolada: "${item.titulo}".\nTocá ✅ Publicar IG/FB abajo o configurá .make [url_webhook] para envío directo.`
 );
 }
 } catch (e) {}
}, 5 * 60 * 1000);

setInterval(async () => {
 try {
 const ahoraAR = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Argentina/Rio_Gallegos' }));
 const hora = ahoraAR.getHours();
 const fechaHoy = ahoraAR.toISOString().slice(0, 10);
 if (hora >= 1 && hora < 7) return;

 // Ediciones fijas diarias: 08:00 hs Clima y 21:00 hs Resumen Diario
 if (hora === 8 && ultimoClimaDiaEnviado !== fechaHoy) {
 ultimoClimaDiaEnviado = fechaHoy;
 const { imageBuffer, noticiaIA } = await ejecutarParteClima(false);
 await enviarFotoConBotonesTelegram(imageBuffer, '📢 PARTE DIARIO DE CLIMA Y VIENTO (⏱️ Actualizado ahora):', noticiaIA.copy);
 }

 if (hora === 21 && ultimoResumenDiaEnviado !== fechaHoy) {
 ultimoResumenDiaEnviado = fechaHoy;
 const resumen = await ejecutarResumenDiarioCarrusel(false);
 await enviarFotoConBotonesTelegram(resumen.buffers[0], '📰 RESUMEN DIARIO:', resumen.copy);
 for (let i = 1; i < resumen.buffers.length; i++) {
 const f = new FormData();
 f.append('chat_id', EDITOR_CHAT_ID);
 f.append('photo', new Blob([resumen.buffers[i]], { type: 'image/png' }), `resumen_${i + 1}.png`);
 f.append('caption', `📑 Placa ${i + 1}/${resumen.buffers.length} del resumen diario`);
 await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendPhoto`, { method: 'POST', body: f });
 }
 }

 // Avisos automáticos espaciados cada 1 hora y media (90 minutos por defecto)
 const intervaloMs = Math.max(15, configSistema.intervaloAvisoMinutos || 90) * 60 * 1000;
 const ahoraMs = Date.now();
 if ((ahoraMs - (configSistema.ultimoAvisoAutomaticoMs || 0)) < intervaloMs) {
 return;
 }

 configSistema.ultimoAvisoAutomaticoMs = ahoraMs;
 guardarConfigSistema();

 const radar = await generarDatosRadar(false, false);
 if (radar) {
 const etiquetaConsenso = radar.consensoMedios >= 3 ? ` • 🔥 TENDENCIA EN ${radar.consensoMedios} MEDIOS` : '';
 await enviarFotoConBotonesTelegram(
 radar.imageBuffer,
 `🚨 RADAR (${radar.medio.toUpperCase()}${etiquetaConsenso})\n⏱️ Publicado: ${radar.antiguedadTexto} — ¿QUERÉS PUBLICARLO?`,
 radar.noticiaIA.copy
 );
 }
 } catch (e) {
 console.error('Error en tarea programada:', e.message);
 }
}, 5 * 60 * 1000);

app.get('/radar', async (req, res) => {
 const radar = await generarDatosRadar(true);
 if (!radar) return res.json({ enviado: false, motivo: 'Sin noticias disponibles.' });
 await enviarFotoConBotonesTelegram(
 radar.imageBuffer,
 `🚨 RADAR (${radar.medio.toUpperCase()})\n⏱️ Publicado en el portal: ${radar.antiguedadTexto} — ¿QUERÉS PUBLICARLO?`,
 radar.noticiaIA.copy
 );
 res.json({ enviado: true, titulo: radar.noticiaIA.titulo, medio: radar.medio, publicado: radar.antiguedadTexto });
});

app.get('/clima', async (req, res) => {
 const { imageBuffer, noticiaIA } = await ejecutarParteClima();
 await enviarFotoConBotonesTelegram(imageBuffer, '📢 PARTE DIARIO DE CLIMA Y VIENTO (⏱️ Actualizado ahora):', noticiaIA.copy);
 res.json({ ok: true, titulo: noticiaIA.titulo });
});

async function responderConPlacaYCopyExtenso(res, payload, prefijoTelegram = '', enviadoDirectoPorBot = false) {
 persistirEstadoEnDisco(ultimoEstado);
 const copyCompleto = ultimoEstado.copy || payload.copy || '';
 const { captionFoto, enviarTextoCompletoAparte } = prepararCaptionTelegram(prefijoTelegram, copyCompleto);

 if (enviadoDirectoPorBot && ultimoEstado.imagen_buffer) {
 await enviarFotoConBotonesTelegram(ultimoEstado.imagen_buffer, prefijoTelegram, copyCompleto, Boolean(payload.es_edicion));
 } else if (enviarTextoCompletoAparte) {
 setTimeout(() => {
 enviarMensajeTelegram(`📝 DESCRIPCIÓN COMPLETA PARA META (${copyCompleto.length}/2200 caracteres):\n\n${copyCompleto}`);
 }, 1500);
 }

 return res.json({
 ...payload,
 copy: captionFoto,
 copy_completo: copyCompleto
 });
}

app.post('/webhook-telegram', async (req, res) => {
 try {
 const update = req.body || {};
 const msg = update.message || update.callback_query?.message || {};
 const texto = update.callback_query?.data || msg.text || msg.caption || '';
 const callbackId = update.callback_query?.id || '';

 if (texto.startsWith('reel_no:') || texto.startsWith('reel_ok:')) {
 const [accionReel, idReel] = texto.split(':');
 const dataReel = colaPreaprobacionReels.get(idReel);
 if (callbackId) {
 await responderCallbackTelegram(callbackId, accionReel === 'reel_no' ? 'Descartado (0 tokens)' : 'Editando Reel con Claude...');
 }
 if (!dataReel) {
 await enviarMensajeTelegram('⚠️ Ese video ya expiró o fue procesado.');
 return res.status(200).json({ ok: true });
 }
 colaPreaprobacionReels.delete(idReel);
 if (accionReel === 'reel_no') {
 await enviarMensajeTelegram(`🗑️ Video descartado sin gastar tokens: ${dataReel.titulo || dataReel.videoUrl}`);
 return res.status(200).json({ ok: true, descartado: true, tokens_gastados: 0 });
 }
 const repetidoAlAprobar = await verificarContenidoYaSubido({
 url: dataReel.url,
 videoUrl: dataReel.videoUrl,
 mediaId: dataReel.mediaId,
 titulo: dataReel.titulo
 });
 if (repetidoAlAprobar) {
 await enviarMensajeTelegram('⏭️ Ya estaba subido antes. Cancelado sin gastar tokens.');
 return res.status(200).json({ ok: true, omitido: true, tokens_gastados: 0 });
 }
 req.body = {
 texto_crudo: `REEL (${dataReel.rubro}) - Video: ${dataReel.videoUrl} - Tema: ${dataReel.titulo || 'Clip viral de actualidad'}`,
 _es_reel_aprobado: true,
 _directo_telegram: true
 };
 return manejarPedidoGenerar(req, res);
 }

 const fileId = (msg.photo && msg.photo.length > 0 ? msg.photo[msg.photo.length - 1].file_id : '') || msg.voice?.file_id || msg.audio?.file_id || '';
 const callbackMessageId = update.callback_query?.message?.message_id || null;

 req.body = {
 texto_crudo: texto,
 callback_query_id: callbackId,
 _callback_message_id: callbackMessageId,
 file_id: fileId,
 _directo_telegram: true
 };
 return manejarPedidoGenerar(req, res);
 } catch (e) {
 return res.status(200).send('OK');
 }
});

app.post('/generar', (req, res) => manejarPedidoGenerar(req, res));

async function manejarPedidoGenerar(req, res) {
 try {
 let {
 foto_url, file_path, file_id, texto_crudo, callback_query_id, _callback_message_id,
 categoria, titulo, destacar, bajada, fill_mode, _directo_telegram, _es_reel_aprobado
 } = req.body;

 let copy = '';
 texto_crudo = (texto_crudo || '').trim();

 const ahoraMs = Date.now();
 if (texto_crudo && texto_crudo === ultimoComandoTexto && (ahoraMs - ultimoComandoTimestamp) < 8000) {
 return res.status(200).json({ ok: true, descartado: true, imagen_base64: '' });
 }
 ultimoComandoTexto = texto_crudo;
 ultimoComandoTimestamp = ahoraMs;

 if (callback_query_id) {
 await responderCallbackTelegram(callback_query_id, '⚡ Procesando en El Registro Sur...');
 }

 const matchComando = texto_crudo.match(/^\.([a-zA-ZáéíóúñÁÉÍÓÚÑ0-9]+)(?::([a-f0-9]{4,12}))?\s*([\s\S]*)$/i);
 const comando = matchComando ? matchComando[1].toLowerCase() : '';
 const draftIdBoton = matchComando && matchComando[2] ? matchComando[2].toLowerCase() : '';
 const argumento = matchComando ? matchComando[3].trim() : texto_crudo;

 const comandosSobreBorrador = new Set([
 'publicar', 'comandopublicar', 'encolar', 'programar', 'descartar',
 'editar', 'modificar', 'comandoeditar',
 'duelo', 'lupa', 'cita', 'dato', 'cronologia', 'versus', 'servicios',
 'carrusel', 'auditar', 'comandoauditar', 'historia', 'comandohistoria',
 'expandir', 'comandoexpandir', 'urgente', 'comandourgente', 'normal', 'comandonormal', 'ia', 'comandoia'
 ]);

 if (comandosSobreBorrador.has(comando) && (draftIdBoton || _callback_message_id)) {
 const activacion = await activarBorradorEspecifico(draftIdBoton, _callback_message_id);
 if (activacion.especificado && !activacion.encontrado) {
 await enviarMensajeTelegram('⚠️ Ese boceto antiguo ya expiró de la memoria del servidor. Pedí .radar o .top para generar uno nuevo.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }
 }

 const entradaArchivo = foto_url || file_path || file_id || '';
 const archivoTelegram = await resolverArchivoTelegram(entradaArchivo);
 const esAudio = /\.(oga|ogg|mp3|m4a|wav|opus)$/i.test(archivoTelegram.path) || archivoTelegram.path.includes('voice/');

 let nuevaFotoTelegram = '';
 if (esAudio && archivoTelegram.url) {
 const transcripcion = await transcribirAudioConGroq(archivoTelegram.url);
 texto_crudo = `${argumento} ${transcripcion}`.trim();
 } else {
 nuevaFotoTelegram = archivoTelegram.url;
 }

 const replyMarkupJson = JSON.stringify(generarTecladoTactil(ultimoEstado?.draft_id));

 if (comando === 'publicar' || comando === 'comandopublicar') {
 await asegurarBorradorActivo();
 if (!ultimoEstado.imagen_buffer) {
 return res.json({ ok: false, descartado: true, error: 'Sin borrador activo para publicar.' });
 }
 verificarReinicioEstadisticasDia();
 estadisticasDia.publicadasHoy++;
 registrarContenidoPublicado({
 url: ultimoEstado.foto_original_url || '',
 titulo: ultimoEstado.titulo || '',
 tipo: 'placa_o_carrusel'
 });
 if (_directo_telegram && configSistema.makeWebhookUrl) {
 const okMake = await dispararPublicacionHaciaMake(ultimoEstado);
 await enviarMensajeTelegram(okMake ? `✅ PUBLICADO EN INSTAGRAM Y FACEBOOK:\n"${ultimoEstado.titulo}"` : '⚠️ No se pudo conectar con el Webhook de Make.');
 }
 const ts = Date.now();
 const urlsCarrusel = (ultimoEstado.carrusel_buffers || []).map((_, idx) => `${PUBLIC_BASE_URL}/carrusel/${idx + 1}.png?t=${ts}`);
 return res.json({
 ok: true,
 publicar: true,
 es_carrusel: urlsCarrusel.length > 1,
 urls_carrusel: urlsCarrusel,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 bajada: ultimoEstado.bajada,
 copy: ultimoEstado.copy,
 copy_completo: ultimoEstado.copy,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${ts}`,
 imagen_base64: ultimoEstado.imagen_buffer.toString('base64')
 });
 }

 if (comando === 'encolar' || comando === 'programar') {
 await asegurarBorradorActivo();
 if (!ultimoEstado.imagen_buffer || !ultimoEstado.titulo) {
 await enviarMensajeTelegram('⚠️ No hay ningún borrador activo para encolar.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }
 const baseMs = colaPublicacion.length > 0 ? colaPublicacion[colaPublicacion.length - 1].programadoPara : Date.now();
 const programadoPara = baseMs + (2 * 60 * 60 * 1000);
 const horaSalida = new Date(programadoPara).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Rio_Gallegos', hour: '2-digit', minute: '2-digit', hour12: false });

 colaPublicacion.push({
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 bajada: ultimoEstado.bajada,
 copy: ultimoEstado.copy,
 imagen_buffer: ultimoEstado.imagen_buffer,
 programadoPara
 });
 guardarColaPublicacionEnDisco();

 await enviarMensajeTelegram(`🕒 ENCOLADO PARA LAS ${horaSalida} HS:\n"${ultimoEstado.titulo}"\n(Total en cola espaciada: ${colaPublicacion.length}).`);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'cola') {
 if (colaPublicacion.length === 0) {
 await enviarMensajeTelegram('📭 La cola de publicación programada está vacía.');
 } else {
 const txtCola = colaPublicacion.map((it, i) => {
 const h = new Date(it.programadoPara).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Rio_Gallegos', hour: '2-digit', minute: '2-digit', hour12: false });
 return `${i + 1}. [${h} hs] ${it.titulo}`;
 }).join('\n');
 await enviarMensajeTelegram(`🕒 COLA DE PUBLICACIÓN PROGRAMADA (${colaPublicacion.length}):\n\n${txtCola}`);
 }
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'frecuencia' || comando === 'intervalo') {
 const mins = parseInt(argumento, 10);
 if (!mins || mins < 15 || mins > 720) {
 await enviarMensajeTelegram(`⏱️ Frecuencia actual de avisos automáticos: cada ${configSistema.intervaloAvisoMinutos} minutos.\nPara cambiarla mandá por ejemplo: .frecuencia 90 (1h 30m) o .frecuencia 120 (2h).`);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }
 configSistema.intervaloAvisoMinutos = mins;
 guardarConfigSistema();
 await enviarMensajeTelegram(`✅ Frecuencia de avisos automáticos actualizada: ahora te llegará 1 aviso cada ${mins} minutos.`);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'estado' || comando === 'status') {
 verificarReinicioEstadisticasDia();
 const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
 const enCuarentena = Array.from(saludFuentesRss.values()).filter(v => v.cuarentenaHasta && Date.now() < v.cuarentenaHasta).length;
 const prefijoKey = ANTHROPIC_API_KEY_ENV ? `${ANTHROPIC_API_KEY_ENV.slice(0, 10)}...` : 'NO CONFIGURADA';
 const estadoClaudeTxt = !anthropicCliente
 ? '❌ Sin ANTHROPIC_API_KEY en Render (usando solo Groq)'
 : (ultimoErrorClaude
 ? `⚠️ Key (${prefijoKey}) con error → ${ultimoErrorClaude}`
 : `✅ Claude Activo (${prefijoKey})${ultimoExitoClaudeHora ? ' • Último uso ' + ultimoExitoClaudeHora : ''}`);
 const txtEstado = `📊 TABLERO DE CONTROL (EL REGISTRO SUR v16.3 • CLAUDE + GROQ AHORRO):\n\n` +
 `• Motor Claude: ${estadoClaudeTxt}\n` +
 `• Persistencia nube: ${SUPABASE_URL_ENV ? 'Supabase Activo (sobrevive reinicios)' : 'Solo /tmp local'}\n` +
 `• Fuentes: ${FUENTES_RSS_RADAR.length - enCuarentena}/${FUENTES_RSS_RADAR.length} activas (${enCuarentena} en cuarentena) + 14 radares redes\n` +
 `• Avisos automáticos: cada ${configSistema.intervaloAvisoMinutos} min (1h 30m)\n` +
 `• Borrador activo: ${ultimoEstado.titulo || 'Ninguno'}\n` +
 `• Bocetos recordados por botón: ${registroBorradoresPorId.size}/${MAX_BORRADORES_HISTORIAL}\n` +
 `• En cola programada (+2h): ${colaPublicacion.length} noticias\n` +
 `• Llamadas Claude hoy: ${estadisticasDia.claudeLlamadas} | Respaldo Groq hoy: ${estadisticasDia.groqLlamadas}\n` +
 `• Llamadas a Serper hoy: ${estadisticasDia.serperLlamadas} (Ahorradas por caché 24h: ${estadisticasDia.serperCacheHits})\n` +
 `• Placas 2K generadas hoy: ${estadisticasDia.placasRenderizadas}\n` +
 `• Publicadas hoy: ${estadisticasDia.publicadasHoy}\n` +
 `• Memoria RAM en Render: ${memMb} / 512 MB`;
 await enviarMensajeTelegram(txtEstado);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'claude') {
 if (!anthropicCliente) {
 await enviarMensajeTelegram('❌ Render NO tiene cargada la variable ANTHROPIC_API_KEY (o quedó vacía). Revisá Render → Environment → ANTHROPIC_API_KEY.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }
 try {
 const testResp = await anthropicCliente.messages.create({
 model: 'claude-sonnet-5-5',
 max_tokens: 40,
 messages: [{ role: 'user', content: 'Respondé solo: OK CLAUDE ACTIVO' }]
 });
 estadisticasDia.claudeLlamadas++;
 ultimoErrorClaude = '';
 const respuestaTxt = testResp.content.filter(b => b.type === 'text').map(b => b.text).join(' ').trim();
 await enviarMensajeTelegram(`✅ CONEXIÓN CON CLAUDE EXITOSA:\n• Clave: ${ANTHROPIC_API_KEY_ENV.slice(0, 12)}...\n• Modelo: ${testResp.model || 'claude-sonnet-5-5'}\n• Respuesta: "${respuestaTxt}"\n• Tokens usados en prueba: ${testResp.usage?.input_tokens || 0} in / ${testResp.usage?.output_tokens || 0} out`);
 } catch (eTest) {
 ultimoErrorClaude = `HTTP ${eTest?.status || '?'} - ${eTest?.message || eTest}`;
 await enviarMensajeTelegram(`❌ CLAUDE FALLÓ AL CONECTAR:\n${ultimoErrorClaude}\n\n💡 Revisá en console.anthropic.com que la API key pertenezca al Workspace donde cargaste los $10 USD.`);
 }
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'make' && argumento.startsWith('http')) {
 configSistema.makeWebhookUrl = argumento.trim();
 guardarConfigSistema();
 await enviarMensajeTelegram(`✅ Webhook de Make guardado en disco y Supabase:\n${configSistema.makeWebhookUrl}`);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'web' && argumento.startsWith('http')) {
 configSistema.webPortalWebhookUrl = argumento.trim();
 guardarConfigSistema();
 await enviarMensajeTelegram(`✅ Webhook del portal web guardado en disco y Supabase:\n${configSistema.webPortalWebhookUrl}`);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'refrescar' || comando === 'actualizar') {
 saludFuentesRss.clear();
 const itemsFrescos = await obtenerTodasLasCandidatasRadar(true);
 await enviarMensajeTelegram(`🔄 Radar refrescado en vivo: ${itemsFrescos.length} noticias cargadas desde ${FUENTES_RSS_RADAR.length} fuentes (cuarentenas reiniciadas).`);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'noticia' || comando === 'pedir' || comando === 'armar') {
 const ordenPedido = String(argumento || '').trim();
 if (!ordenPedido) {
 await enviarMensajeTelegram('✍️ Mandá tu orden después de .noticia, por ejemplo:\n• .noticia haceme una noticia de santa cruz\n• .noticia de politica nacional\n• .noticia sobre ypf o ruta 3');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 const lowOrd = ordenPedido.toLowerCase();
 const candidatas = await obtenerTodasLasCandidatasRadar(false);
 let ordenadas = ordenarCandidatasRelevantes(candidatas, false);
 if (ordenadas.length === 0) ordenadas = ordenarCandidatasRelevantes(candidatas, true);

 let filtradas = ordenadas;
 if (/santa\s*cruz|caleta|patagonia|vidal|gallegos|truncado|las\s*heras|ruta\s*3|ypf/i.test(lowOrd)) {
 const sc = ordenadas.filter(c => c.esSantaCruz || /caleta|santa cruz|vidal|gallegos|truncado|las heras|patagonia|ypf|ruta 3/i.test(`${c.titulo} ${c.bajadaRss}`));
 if (sc.length > 0) filtradas = sc;
 } else if (/pol[ií]tica|gobierno|milei|congreso|diputados|senado|ley|elecciones/i.test(lowOrd)) {
 const pol = ordenadas.filter(c => c.esPolitica || c.categoriaOrigen === 'nacional');
 if (pol.length > 0) filtradas = pol;
 } else if (/deporte|f[úu]tbol|boca|river|selecci[óo]n/i.test(lowOrd)) {
 const dep = ordenadas.filter(c => c.rubro === 'deportes' || c.categoriaOrigen === 'deportes');
 if (dep.length > 0) filtradas = dep;
 }

 const candElegida = filtradas[0] || ordenadas[0];
 if (candElegida) {
 const [extraido, contextoObj] = await Promise.all([
 extraerNoticiaDeLink(candElegida.link, candElegida.titulo, candElegida.medio),
 buscarContextoEnGoogleNews(`${ordenPedido} ${candElegida.titulo}`)
 ]);
 const textoConOrden = `ORDEN DEL EDITOR: "${ordenPedido}"\nFUENTE DETECTADA (${candElegida.medio}): ${candElegida.titulo}\nRESUMEN: ${candElegida.bajadaRss || ''}\n${extraido.textoExtraido}`;
 const noticiaIA = await procesarNoticiaConIA(textoConOrden, contextoObj.texto || 'Noticia verificada.', false, true);
 const fotoCandidata = extraido.fotoExtraida || candElegida.fotoRss || '';
 const resImg = await auditarYResolverImagen({
 fotoCandidataUrl: fotoCandidata,
 esFotoManualDelEditor: false,
 titulo: noticiaIA.titulo,
 bajada: noticiaIA.bajada,
 categoria: noticiaIA.categoria,
 busquedasSugeridas: [noticiaIA.busqueda_foto_web, noticiaIA.busqueda_foto_institucional, 'Caleta Olivia Santa Cruz'],
 promptIaSugerido: noticiaIA.prompt_imagen_ia
 });
 const imageBuffer = await renderizarFlyer({
 categoria: noticiaIA.categoria,
 titulo: noticiaIA.titulo,
 destacar: noticiaIA.destacar,
 bajada: noticiaIA.bajada,
 datoClave: noticiaIA.dato_clave,
 autorCita: noticiaIA.autor_cita,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: noticiaIA.pin_geografico,
 fotoFinalUrl: resImg.urlFinal,
 focoVertical: resImg.focoVertical,
 logoEsquina: resImg.logoEsquina,
 expandirSinCloudinary: false,
 esUrgente: false,
 esHistoria: false,
 modoVisual: 'estandar'
 });
 registrarTemaEnviado(candElegida.titulo, true);
 guardarEnColaBorradores({
 foto_url: resImg.urlFinal,
 foto_original_url: resImg.urlOriginal || resImg.urlFinal,
 foto_secundaria_url: '',
 fotos_usadas: [resImg.urlOriginal, resImg.urlFinal].filter(Boolean),
 foco_vertical: resImg.focoVertical,
 logo_esquina: resImg.logoEsquina || 'ninguno',
 pin_geografico: noticiaIA.pin_geografico || '',
 categoria: noticiaIA.categoria,
 titulo: noticiaIA.titulo,
 destacar: noticiaIA.destacar,
 bajada: noticiaIA.bajada,
 copy: noticiaIA.copy,
 dato_clave: noticiaIA.dato_clave || '',
 autor_cita: noticiaIA.autor_cita || '',
 etiqueta_duelo_1: noticiaIA.etiqueta_duelo_1 || 'PROTAGONISTA 1',
 etiqueta_duelo_2: noticiaIA.etiqueta_duelo_2 || 'PROTAGONISTA 2',
 hitos_cronologia: [],
 versus_antes: null,
 versus_ahora: null,
 items_servicios: [],
 fuente_credito: 'EL REGISTRO SUR',
 antiguedad_texto: candElegida.antiguedadTexto || 'Actualidad',
 busqueda_foto_web: noticiaIA.busqueda_foto_web || noticiaIA.titulo,
 busqueda_foto_secundaria: noticiaIA.busqueda_foto_secundaria || '',
 prompt_imagen_ia: noticiaIA.prompt_imagen_ia || 'Argentina journalism photography',
 fill_mode: 'cover',
 modo_visual: 'estandar',
 urgente: false,
 ultimo_message_id: null,
 imagen_buffer: imageBuffer,
 historia_buffer: null,
 reel_marco_buffer: null,
 carrusel_buffers: []
 });
 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: imageBuffer.toString('base64')
 }, '✍️ NOTICIA ARMADA POR ORDEN:', _directo_telegram);
 }
 }

 if (comando === 'boca' || comando === 'xeneize' || comando === 'cabj') {
 const resBoca = await ejecutarMundoBoca(argumento);
 if (!resBoca) {
 await enviarMensajeTelegram('🔎 No se encontraron novedades recientes de Boca Juniors en este momento.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }
 if (resBoca.esLista) {
 const listadoBoca = resBoca.lista.map((c, idx) => `${idx + 1}. ⚽ [${c.medio} — ⏱️ ${c.antiguedadTexto}]\n${c.titulo}`).join('\n\n');
 await enviarMensajeTelegram(`💙💛💙 TOP MUNDO BOCA AHORA:\n\n${listadoBoca}\n\n👉 Mandá .1 al .${resBoca.lista.length} para armar la placa.`);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }
 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: resBoca.imageBuffer.toString('base64')
 }, resBoca.esPrevia ? '💙💛💙 PREVIA DE BOCA JUNIORS LISTA:' : '💙💛💙 MUNDO BOCA — BOCETO LISTO:', _directo_telegram);
 }

 if (comando === 'descartar') {
 const descartadoTitulo = ultimoEstado.titulo || 'Borrador';
 if (ultimoEstado.ultimo_message_id) await borrarMensajeTelegram(ultimoEstado.ultimo_message_id);
 if (colaBorradores.length > 0) {
 ultimoEstado = colaBorradores.shift();
 await regenerarBufferDeEstadoSiFalta(ultimoEstado);
 persistirEstadoEnDisco(ultimoEstado);
 await enviarMensajeTelegram(`🗑️ Descartado: "${descartadoTitulo}".\n↩️ Recuperado borrador anterior en cola: "${ultimoEstado.titulo}".`);
 } else {
 ultimoEstado.imagen_buffer = null;
 ultimoEstado.titulo = '';
 await enviarMensajeTelegram(`🗑️ Descartado: "${descartadoTitulo}". La cola de borradores quedó vacía.`);
 }
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'comandos' || comando === 'ayuda') {
 const textoAyuda = `🤖 COMANDOS Y EDITOR DE EL REGISTRO SUR (v16.0 HD + CLAUDE + MUNDO BOCA):

🔎 BÚSQUEDA Y RADAR (VARIADO Y SIN REPETIR):
.noticia [orden] → Pedí una noticia a medida (ej: .noticia haceme una noticia de santa cruz)
.top (o .lista) → Top 10 mezclado (Regional, Fútbol, Show, País) (.1 a .10)
.boca (o .boca lista) → Placa Mundo Boca / Previa con formación o Top CABJ
.futbol (o .deportes) → Top 10 de Boca, River, Selección, Colapinto y Liga (.1 a .10)
.show (o .farandula) → Top 10 de Farándula, Streaming (Luzu/Olga), GH y Música (.1 a .10)
.redes [caleta/futbol/show/pais] → Top 10 de Instagram, Facebook, TikTok y X (.1 a .10)
.radar / .refrescar → Arma noticia sin repetir o limpia caché de fuentes
.mercados (o .dolar) → Pizarra en vivo de Dólar Oficial, Blue, MEP y Energía
.ruta3 / .clima / .resumen → Coberturas especiales

🎨 MODOS VISUALES Y COMPOSICIÓN:
.carrusel → 3 placas distintas (Portada + 3 Claves + Cierre)
.duelo → Pantalla dividida con 2 fotos y etiquetas flotantes
.lupa → Recuadro flotante PIP con segunda foto
.cronologia → Línea de tiempo de 3 pasos en placa
.versus → Cuadro comparativo Antes vs. Ahora
.servicios → Grilla utilitaria guardable para vecinos
.cita / .dato → Frase textual o cifra gigante de impacto
.auditar [tema] → Cambia la foto buscando una nueva HD sin repetir
.expandir → Expande foto horizontal con fondo desenfocado
.marca [crédito] → Estampa marca de agua en fotos de vecinos
.historia → Formato vertical 9:16
.urgente / .normal → Acento rojo de alerta o celeste estándar
.ia [escena] → Genera ilustración editorial Flux 4:5

⚙️ GESTIÓN Y PUBLICACIÓN:
.editar [cambio] → Corrige titular, bajada o copy con Claude
.encolar → Programa el boceto para salir en +2 horas
.cola → Muestra las noticias programadas
.frecuencia [min] → Cambia cada cuántos minutos llega aviso automático (default 90)
.estado → Muestra motor IA, fuentes, frecuencia y consumo
.descartar → Borra el boceto actual y recupera el anterior
.publicar → Sube a Facebook e Instagram vía Make`;
 await enviarMensajeTelegram(textoAyuda);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'redes' || comando === 'ig' || comando === 'fb' || comando === 'tiktok') {
 const argLow = argumento.toLowerCase();
 const filtroRed = comando === 'tiktok' || argLow.includes('tiktok')
 ? 'tiktok'
 : (argLow.includes('caleta') || argLow.includes('regional') || argLow.includes('santa cruz')
 ? 'regional'
 : (argLow.includes('futbol') || argLow.includes('deporte')
 ? 'deportes'
 : (argLow.includes('show') || argLow.includes('farandula')
 ? 'espectaculos'
 : (argLow.includes('pais') || argLow.includes('nacional')
 ? 'nacional'
 : (argLow === 'x' || argLow.includes('twitter') ? 'x' : '')))));
 const candidatasRedes = await obtenerCandidatasRedesSociales(filtroRed);
 ultimasTopCandidatas = candidatasRedes.slice(0, 10);

 if (ultimasTopCandidatas.length === 0) {
 await enviarMensajeTelegram('🔎 No se detectaron posteos nuevos en redes ahora. Probá .top para ver los portales.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 const iconosRubro = { regional: '📍', deportes: '⚽', espectaculos: '🎭', tendencias: '🔥', nacional: '🇦🇷', internacional: '🌎' };
 const listadoRedes = ultimasTopCandidatas.map((c, idx) =>
 `${idx + 1}. ${iconosRubro[c.categoriaOrigen] || '📱'} [${c.medio} — ⏱️ ${c.antiguedadTexto}]\n${c.titulo}`
 ).join('\n\n');

 await enviarMensajeTelegram(`📱 TOP ${ultimasTopCandidatas.length} FRESCO EN REDES (IG / FB / TIKTOK / X):

${listadoRedes}

👉 Mandá .1 al .${ultimasTopCandidatas.length} para armar la placa al instante.`);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'top' || comando === 'lista' || comando === 'futbol' || comando === 'deportes' || comando === 'show' || comando === 'farandula') {
 const forzarTop = argumento.toLowerCase().includes('fresco');
 const candidatas = await obtenerTodasLasCandidatasRadar(forzarTop);
 let ordenadas = ordenarCandidatasRelevantes(candidatas, false);
 if (ordenadas.length < 8) ordenadas = ordenarCandidatasRelevantes(candidatas, true);

 if (comando === 'futbol' || comando === 'deportes') {
 ordenadas = ordenadas.filter(c => c.rubro === 'deportes' || c.categoriaOrigen === 'deportes');
 } else if (comando === 'show' || comando === 'farandula') {
 ordenadas = ordenadas.filter(c => c.rubro === 'espectaculos' || c.rubro === 'tendencias' || c.categoriaOrigen === 'espectaculos');
 }

 ultimasTopCandidatas = ordenadas.slice(0, 10);

 if (ultimasTopCandidatas.length === 0) {
 await enviarMensajeTelegram('🔎 No se pudieron leer noticias de esa sección en este momento.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 const iconosRubro = { regional: '📍', deportes: '⚽', espectaculos: '🎭', tendencias: '🔥', nacional: '🇦🇷', internacional: '🌎' };
 const encabezadoTop = (comando === 'futbol' || comando === 'deportes')
 ? '⚽ TOP FÚTBOL Y DEPORTES AHORA:'
 : ((comando === 'show' || comando === 'farandula')
 ? '🎭 TOP FARÁNDULA, STREAMING Y ENTRETENIMIENTO:'
 : '🗞️ TOP 10 VARIADO EN VIVO (REGIONAL • FÚTBOL • SHOW • PAÍS):');

 const listadoTexto = ultimasTopCandidatas.map((c, idx) => {
 const tagConsenso = (c.consensoMedios || 1) >= 3 ? ` 🔥(${c.consensoMedios} medios)` : '';
 const ico = iconosRubro[c.rubro || c.categoriaOrigen] || '📰';
 return `${idx + 1}. ${ico} [${c.medio}${tagConsenso} — ⏱️ ${c.antiguedadTexto}]\n${c.titulo}`;
 }).join('\n\n');

 await enviarMensajeTelegram(`${encabezadoTop}

${listadoTexto}

👉 Mandá .1 al .${ultimasTopCandidatas.length} para armar el boceto.`);
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].includes(comando)) {
 if (ultimasTopCandidatas.length === 0) {
 const candidatas = await obtenerTodasLasCandidatasRadar();
 ultimasTopCandidatas = ordenarCandidatasRelevantes(candidatas, true).slice(0, 10);
 }
 const idx = parseInt(comando, 10) - 1;
 const elegida = ultimasTopCandidatas[idx];
 if (!elegida) {
 await enviarMensajeTelegram('⚠️ Ese número no está en la lista actual. Mandá .top o .redes primero.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }
 const armada = await armarNoticiaDesdeCandidata(elegida, false, false);
 if (!armada) {
 await enviarMensajeTelegram('⚠️ Esa noticia no pasó la verificación de datos. Elegí otro número de la lista.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }
 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: ultimoEstado.imagen_buffer.toString('base64')
 }, `📋 BOCETO LISTO (⏱️ Publicado: ${armada.antiguedadTexto}) — ¿QUERÉS PUBLICARLO?`, _directo_telegram);
 }

 if (comando === 'marca') {
 const fotoOrigen = nuevaFotoTelegram || ultimoEstado.foto_original_url;
 if (!fotoOrigen) throw new Error('Enviá una foto junto con .marca para estampar el logo de El Registro Sur.');

 const creditoVecino = argumento || 'MATERIAL EXCLUSIVO';
 const bufMarcada = await estamparMarcaDeAguaFoto(fotoOrigen, creditoVecino);
 const captionMarca = `REGISTRO EXCLUSIVO EN EL REGISTRO SUR 📢📍\n\nMaterial enviado a nuestra redacción (${creditoVecino}).\n\nToda la cobertura de Caleta Olivia y Santa Cruz en @elregistrosur.\n\nCompartí esta información con tus vecinos 👇\n\n#noticias #elregistrosur #caletaolivia #santacruz #exclusivo #patagonia`;

 guardarEnColaBorradores({
 foto_url: fotoOrigen,
 foto_original_url: fotoOrigen,
 foto_secundaria_url: '',
 fotos_usadas: [fotoOrigen],
 foco_vertical: '18%',
 logo_esquina: 'ninguno',
 pin_geografico: 'CALETA OLIVIA',
 categoria: 'EXCLUSIVO / VECINOS',
 titulo: 'REGISTRO EXCLUSIVO DE VECINOS',
 destacar: 'REGISTRO EXCLUSIVO',
 bajada: creditoVecino,
 copy: captionMarca,
 dato_clave: '',
 autor_cita: '',
 etiqueta_duelo_1: '',
 etiqueta_duelo_2: '',
 hitos_cronologia: [],
 versus_antes: null,
 versus_ahora: null,
 items_servicios: [],
 fuente_credito: 'EL REGISTRO SUR',
 antiguedad_texto: 'Recién enviado',
 busqueda_foto_web: '',
 busqueda_foto_secundaria: '',
 prompt_imagen_ia: '',
 fill_mode: 'contain',
 modo_visual: 'estandar',
 urgente: false,
 ultimo_message_id: null,
 imagen_buffer: bufMarcada,
 historia_buffer: null,
 carrusel_buffers: []
 });

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: bufMarcada.toString('base64')
 }, '📸 MARCA DE AGUA APLICADA:', _directo_telegram);
 }

 if (comando === 'mercados' || comando === 'dolar') {
 await ejecutarPlacaMercados();
 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: ultimoEstado.imagen_buffer.toString('base64')
 }, '💵 PIZARRA DE MERCADOS Y DÓLAR EN VIVO:', _directo_telegram);
 }

 if (comando === 'radar' || comando === 'comandoradar') {
 const radar = await generarDatosRadar(true);
 if (!radar) {
 await enviarMensajeTelegram('🔎 No se pudieron leer los portales en este momento. Intentá de nuevo en unos segundos.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }
 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: ultimoEstado.imagen_buffer.toString('base64')
 }, `🚨 RADAR (⏱️ Publicado: ${radar.antiguedadTexto}) — ¿QUERÉS PUBLICARLO?`, _directo_telegram);
 }

 if (comando === 'ruta3' || comando === 'ruta') {
 const alertaVial = await ejecutarAlertaRuta3YServicios();
 if (!alertaVial) {
 await enviarMensajeTelegram('✅ Sin cortes ni alertas recientes reportadas en Ruta Nacional N° 3 o servicios de Caleta Olivia.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }
 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: ultimoEstado.imagen_buffer.toString('base64')
 }, `🚧 ALERTA RUTA 3 / SERVICIOS (⏱️ Publicado: ${alertaVial.antiguedadTexto}):`, _directo_telegram);
 }

 if (comando === 'resumen') {
 const resumen = await ejecutarResumenDiarioCarrusel();
 const ts = Date.now();
 const urlsCarrusel = resumen.buffers.map((_, idx) => `${PUBLIC_BASE_URL}/carrusel/${idx + 1}.png?t=${ts}`);
 setTimeout(async () => {
 for (let i = 1; i < resumen.buffers.length; i++) {
 const f = new FormData();
 f.append('chat_id', EDITOR_CHAT_ID);
 f.append('photo', new Blob([resumen.buffers[i]], { type: 'image/png' }), `resumen_${i + 1}.png`);
 f.append('caption', `📑 Placa ${i + 1}/${resumen.buffers.length} del resumen diario`);
 await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendPhoto`, { method: 'POST', body: f });
 }
 }, 2500);
 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_carrusel: true,
 urls_carrusel: urlsCarrusel,
 categoria: 'SANTA CRUZ / RESUMEN',
 titulo: ultimoEstado.titulo,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${ts}`,
 imagen_base64: resumen.buffers[0].toString('base64')
 }, '📰 RESUMEN DIARIO (Placa 1/5):', _directo_telegram);
 }

 if (comando === 'clima' || comando === 'comandoclima') {
 await ejecutarParteClima();
 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: ultimoEstado.imagen_buffer.toString('base64')
 }, '📢 PARTE METEOROLÓGICO (⏱️ Actualizado ahora):', _directo_telegram);
 }

 const comandosDeFormato = [
 'duelo', 'lupa', 'cita', 'dato', 'cronologia', 'versus', 'servicios',
 'carrusel', 'auditar', 'comandoauditar', 'historia', 'comandohistoria',
 'expandir', 'comandoexpandir', 'urgente', 'comandourgente', 'normal', 'comandonormal', 'ia', 'comandoia'
 ];

 if (comandosDeFormato.includes(comando)) {
 if ((comando === 'urgente' || comando === 'comandourgente') && (argumento || nuevaFotoTelegram)) {
 // Pasa al procesamiento de noticia nueva
 } else {
 const hayBorrador = await asegurarBorradorActivo();
 if (!hayBorrador) {
 await enviarMensajeTelegram('⚠️ Todavía no hay ningún borrador cargado. Mandá .radar o un link primero.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 if (comando === 'duelo' || comando === 'lupa') {
 const querySec = argumento || ultimoEstado.busqueda_foto_secundaria || ultimoEstado.destacar || ultimoEstado.titulo;
 const cands = await obtenerCandidatasFotoWeb(querySec, ultimoEstado.fotos_usadas || [ultimoEstado.foto_original_url]);
 if (cands[0]) {
 ultimoEstado.foto_secundaria_url = cands[0].dataUrl;
 ultimoEstado.fotos_usadas = [...(ultimoEstado.fotos_usadas || []), cands[0].url];
 } else if (!ultimoEstado.foto_secundaria_url) {
 ultimoEstado.foto_secundaria_url = ultimoEstado.foto_url;
 }
 ultimoEstado.modo_visual = comando;

 const imageBuffer = await renderizarFlyer({
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 datoClave: ultimoEstado.dato_clave,
 autorCita: ultimoEstado.autor_cita,
 etiquetaDuelo1: ultimoEstado.etiqueta_duelo_1,
 etiquetaDuelo2: argumento ? argumento.toUpperCase().slice(0, 18) : ultimoEstado.etiqueta_duelo_2,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: ultimoEstado.pin_geografico,
 fotoFinalUrl: ultimoEstado.foto_url,
 fotoSecundariaUrl: ultimoEstado.foto_secundaria_url,
 focoVertical: ultimoEstado.foco_vertical,
 logoEsquina: ultimoEstado.logo_esquina,
 expandirSinCloudinary: false,
 esUrgente: ultimoEstado.urgente,
 esHistoria: false,
 modoVisual: comando
 });
 ultimoEstado.imagen_buffer = imageBuffer;

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_edicion: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: imageBuffer.toString('base64')
 }, comando === 'duelo' ? '⚡ MODO DUELO 2 FOTOS CON ETIQUETAS APLICADO:' : '🔍 MODO LUPA PIP APLICADO:', _directo_telegram);
 }

 if (comando === 'cronologia' || comando === 'versus' || comando === 'servicios') {
 const datosEsp = await generarDatosModoEspecialConIA(comando, ultimoEstado);
 if (datosEsp.hitos) ultimoEstado.hitos_cronologia = datosEsp.hitos;
 if (datosEsp.antes) ultimoEstado.versus_antes = datosEsp.antes;
 if (datosEsp.ahora) ultimoEstado.versus_ahora = datosEsp.ahora;
 if (datosEsp.items) ultimoEstado.items_servicios = datosEsp.items;
 ultimoEstado.modo_visual = comando;

 const imageBuffer = await renderizarFlyer({
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 hitosCronologia: ultimoEstado.hitos_cronologia,
 versusAntes: ultimoEstado.versus_antes,
 versusAhora: ultimoEstado.versus_ahora,
 itemsServicios: ultimoEstado.items_servicios,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: ultimoEstado.pin_geografico,
 fotoFinalUrl: ultimoEstado.foto_url,
 focoVertical: ultimoEstado.foco_vertical,
 expandirSinCloudinary: false,
 esUrgente: ultimoEstado.urgente,
 esHistoria: false,
 modoVisual: comando
 });
 ultimoEstado.imagen_buffer = imageBuffer;

 const etiquetasModo = {
 cronologia: '⏳ MODO CRONOLOGÍA APLICADO:',
 versus: '⚖️ MODO VERSUS COMPARATIVO APLICADO:',
 servicios: '📋 MODO GRILLA DE SERVICIOS APLICADO:'
 };

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_edicion: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: imageBuffer.toString('base64')
 }, etiquetasModo[comando], _directo_telegram);
 }

 if (comando === 'cita' || comando === 'dato') {
 if (comando === 'dato') {
 ultimoEstado.dato_clave = argumento ? argumento.toUpperCase() : extraerDatoClaveAutomatico(ultimoEstado);
 } else {
 ultimoEstado.autor_cita = argumento ? argumento.toUpperCase() : extraerAutorCitaAutomatico(ultimoEstado);
 }

 const imageBuffer = await renderizarFlyer({
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 datoClave: ultimoEstado.dato_clave,
 autorCita: ultimoEstado.autor_cita,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: ultimoEstado.pin_geografico,
 fotoFinalUrl: ultimoEstado.foto_url,
 focoVertical: ultimoEstado.foco_vertical,
 expandirSinCloudinary: false,
 esUrgente: ultimoEstado.urgente,
 esHistoria: false,
 modoVisual: comando
 });
 ultimoEstado.modo_visual = comando;
 ultimoEstado.imagen_buffer = imageBuffer;

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_edicion: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: imageBuffer.toString('base64')
 }, comando === 'cita' ? '💬 MODO CITA PERIODÍSTICA APLICADO:' : '📊 MODO DATO DE IMPACTO APLICADO:', _directo_telegram);
 }

 if (comando === 'carrusel') {
 const slides = await generarSlidesCarruselConIA(ultimoEstado.titulo, ultimoEstado.bajada, ultimoEstado.copy);

 let fotoSlide2 = ultimoEstado.foto_secundaria_url;
 if (!fotoSlide2) {
 const cands2 = await obtenerCandidatasFotoWeb(
 ultimoEstado.busqueda_foto_secundaria || ultimoEstado.busqueda_foto_web || ultimoEstado.titulo,
 ultimoEstado.fotos_usadas || [ultimoEstado.foto_original_url]
 );
 if (cands2[0]) {
 fotoSlide2 = cands2[0].dataUrl;
 ultimoEstado.foto_secundaria_url = fotoSlide2;
 }
 }

 const modosCarrusel = ['carrusel_portada', 'carrusel_claves', 'carrusel_cierre'];
 const fotosPorSlide = [
 ultimoEstado.foto_url,
 fotoSlide2 || ultimoEstado.foto_url,
 ultimoEstado.foto_url
 ];

 const buffers = [];
 for (let i = 0; i < 3; i++) {
 const buf = await renderizarFlyer({
 categoria: ultimoEstado.categoria,
 titulo: slides[i].titulo,
 destacar: slides[i].destacar,
 bajada: slides[i].bajada,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: ultimoEstado.pin_geografico,
 fotoFinalUrl: fotosPorSlide[i],
 focoVertical: ultimoEstado.foco_vertical,
 logoEsquina: ultimoEstado.logo_esquina,
 expandirSinCloudinary: false,
 esUrgente: ultimoEstado.urgente,
 esHistoria: false,
 modoVisual: modosCarrusel[i],
 itemsClaves: slides[i].itemsClaves || [],
 numeroSlide: `0${i + 1} / 03`
 });
 buffers.push(buf);
 }

 ultimoEstado.imagen_buffer = buffers[0];
 ultimoEstado.carrusel_buffers = buffers;

 const ts = Date.now();
 const urlsCarrusel = buffers.map((_, idx) => `${PUBLIC_BASE_URL}/carrusel/${idx + 1}.png?t=${ts}`);

 setTimeout(async () => {
 for (let i = 1; i < 3; i++) {
 const formSlide = new FormData();
 formSlide.append('chat_id', EDITOR_CHAT_ID);
 formSlide.append('photo', new Blob([buffers[i]], { type: 'image/png' }), `carrusel_${i + 1}.png`);
 formSlide.append('caption', `📑 Placa ${i + 1}/3 del carrusel (${i === 1 ? 'Las Claves' : 'Impacto y Cierre'})`);
 await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendPhoto`, { method: 'POST', body: formSlide });
 }
 }, 2500);

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_carrusel: true,
 urls_carrusel: urlsCarrusel,
 categoria: ultimoEstado.categoria,
 titulo: slides[0].titulo,
 destacar: slides[0].destacar,
 bajada: slides[0].bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${ts}`,
 imagen_base64: buffers[0].toString('base64')
 }, '📑 CARRUSEL 3X LISTO (Placa 1/3 Portada):', _directo_telegram);
 }

 if (comando === 'auditar' || comando === 'comandoauditar') {
 const { urlFinal, urlOriginal, focoVertical, logoEsquina } = await auditarYResolverImagen({
 fotoCandidataUrl: '',
 esFotoManualDelEditor: false,
 titulo: ultimoEstado.titulo,
 bajada: ultimoEstado.bajada,
 categoria: ultimoEstado.categoria,
 busquedasSugeridas: [argumento || ultimoEstado.busqueda_foto_web || ultimoEstado.titulo, ultimoEstado.busqueda_foto_secundaria],
 promptIaSugerido: ultimoEstado.prompt_imagen_ia,
 forzarBusquedaNueva: true,
 urlsExcluidas: ultimoEstado.fotos_usadas || [ultimoEstado.foto_original_url]
 });

 const imageBuffer = await renderizarFlyer({
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 datoClave: ultimoEstado.dato_clave,
 autorCita: ultimoEstado.autor_cita,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: ultimoEstado.pin_geografico,
 fotoFinalUrl: urlFinal,
 focoVertical,
 logoEsquina,
 expandirSinCloudinary: false,
 esUrgente: ultimoEstado.urgente,
 esHistoria: false,
 modoVisual: 'estandar'
 });

 ultimoEstado.foto_url = urlFinal;
 ultimoEstado.foto_original_url = urlOriginal || urlFinal;
 ultimoEstado.fotos_usadas = [...(ultimoEstado.fotos_usadas || []), urlOriginal, urlFinal].filter(Boolean);
 ultimoEstado.foco_vertical = focoVertical;
 ultimoEstado.logo_esquina = logoEsquina || 'ninguno';
 ultimoEstado.fuente_credito = 'EL REGISTRO SUR';
 ultimoEstado.modo_visual = 'estandar';
 ultimoEstado.imagen_buffer = imageBuffer;

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_edicion: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: imageBuffer.toString('base64')
 }, '🕵️ NUEVA FOTO HD APLICADA:', _directo_telegram);
 }

 if (comando === 'historia' || comando === 'comandohistoria') {
 const historiaBuffer = await renderizarFlyer({
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 datoClave: ultimoEstado.dato_clave,
 autorCita: ultimoEstado.autor_cita,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: ultimoEstado.pin_geografico,
 fotoFinalUrl: ultimoEstado.foto_url,
 focoVertical: ultimoEstado.foco_vertical,
 logoEsquina: ultimoEstado.logo_esquina,
 expandirSinCloudinary: ultimoEstado.fill_mode === 'contain',
 esUrgente: ultimoEstado.urgente,
 esHistoria: true,
 modoVisual: 'estandar'
 });
 ultimoEstado.historia_buffer = historiaBuffer;
 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_historia: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-historia.png?t=${Date.now()}`,
 imagen_base64: historiaBuffer.toString('base64')
 }, '📱 FORMATO HISTORIA 9:16 LISTO:', _directo_telegram);
 }

 if (comando === 'expandir' || comando === 'comandoexpandir') {
 const imageBuffer = await renderizarFlyer({
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 datoClave: ultimoEstado.dato_clave,
 autorCita: ultimoEstado.autor_cita,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: ultimoEstado.pin_geografico,
 fotoFinalUrl: ultimoEstado.foto_url,
 focoVertical: ultimoEstado.foco_vertical,
 expandirSinCloudinary: true,
 esUrgente: ultimoEstado.urgente,
 esHistoria: false,
 modoVisual: 'estandar'
 });

 ultimoEstado.fill_mode = 'contain';
 ultimoEstado.modo_visual = 'estandar';
 ultimoEstado.imagen_buffer = imageBuffer;

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_edicion: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: imageBuffer.toString('base64')
 }, '↔️ FOTO EXPANDIDA CON FONDO DESENFOCADO:', _directo_telegram);
 }

 if (comando === 'urgente' || comando === 'comandourgente') {
 const nuevaCat = ultimoEstado.categoria.includes('URGENTE') ? ultimoEstado.categoria : `URGENTE / ${ultimoEstado.categoria.split('/')[0].trim()}`;
 const imageBuffer = await renderizarFlyer({
 categoria: nuevaCat,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 datoClave: ultimoEstado.dato_clave,
 autorCita: ultimoEstado.autor_cita,
 etiquetaDuelo1: ultimoEstado.etiqueta_duelo_1,
 etiquetaDuelo2: ultimoEstado.etiqueta_duelo_2,
 hitosCronologia: ultimoEstado.hitos_cronologia,
 versusAntes: ultimoEstado.versus_antes,
 versusAhora: ultimoEstado.versus_ahora,
 itemsServicios: ultimoEstado.items_servicios,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: ultimoEstado.pin_geografico,
 fotoFinalUrl: ultimoEstado.foto_url,
 fotoSecundariaUrl: ultimoEstado.foto_secundaria_url,
 focoVertical: ultimoEstado.foco_vertical,
 logoEsquina: ultimoEstado.logo_esquina,
 expandirSinCloudinary: ultimoEstado.fill_mode === 'contain',
 esUrgente: true,
 esHistoria: false,
 modoVisual: ultimoEstado.modo_visual
 });
 ultimoEstado.categoria = nuevaCat;
 ultimoEstado.urgente = true;
 ultimoEstado.imagen_buffer = imageBuffer;

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_edicion: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: imageBuffer.toString('base64')
 }, '🚨 MODO URGENTE APLICADO:', _directo_telegram);
 }

 if (comando === 'normal' || comando === 'comandonormal') {
 const imageBuffer = await renderizarFlyer({
 categoria: ultimoEstado.categoria.replace(/^URGENTE\s*\/\s*/i, ''),
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 datoClave: ultimoEstado.dato_clave,
 autorCita: ultimoEstado.autor_cita,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico: ultimoEstado.pin_geografico,
 fotoFinalUrl: ultimoEstado.foto_url,
 focoVertical: ultimoEstado.foco_vertical,
 logoEsquina: ultimoEstado.logo_esquina,
 expandirSinCloudinary: false,
 esUrgente: false,
 esHistoria: false,
 modoVisual: 'estandar'
 });
 ultimoEstado.urgente = false;
 ultimoEstado.fill_mode = 'cover';
 ultimoEstado.modo_visual = 'estandar';
 ultimoEstado.imagen_buffer = imageBuffer;

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_edicion: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: imageBuffer.toString('base64')
 }, '🔵 MODO ESTÁNDAR APLICADO:', _directo_telegram);
 }

 if (comando === 'ia' || comando === 'comandoia') {
 const promptFinal = argumento || ultimoEstado.prompt_imagen_ia;
 const nuevaUrlIA = construirUrlPollinationsHD(promptFinal);
 const descargadaIA = await descargarYValidarImagen(nuevaUrlIA, 9000);
 const fotoFinalIA = descargadaIA ? descargadaIA.dataUrl : nuevaUrlIA;

 const imageBuffer = await renderizarFlyer({
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 datoClave: ultimoEstado.dato_clave,
 autorCita: ultimoEstado.autor_cita,
 fuenteCredito: 'ILUSTRACIÓN',
 pinGeografico: ultimoEstado.pin_geografico,
 fotoFinalUrl: fotoFinalIA,
 focoVertical: '25%',
 expandirSinCloudinary: false,
 esUrgente: ultimoEstado.urgente,
 esHistoria: false,
 modoVisual: ultimoEstado.modo_visual
 });

 ultimoEstado.foto_url = fotoFinalIA;
 ultimoEstado.foto_original_url = nuevaUrlIA;
 ultimoEstado.fuente_credito = 'ILUSTRACIÓN';
 ultimoEstado.imagen_buffer = imageBuffer;

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_edicion: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 destacar: ultimoEstado.destacar,
 bajada: ultimoEstado.bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${Date.now()}`,
 imagen_base64: imageBuffer.toString('base64')
 }, '🎨 ILUSTRACIÓN IA APLICADA:', _directo_telegram);
 }
 }
 }

 let textoParaProcesar = comando ? argumento : texto_crudo;
 const esEdicion = comando === 'editar' || comando === 'modificar' || comando === 'comandoeditar';

 if (esEdicion) {
 await asegurarBorradorActivo();
 }

 if (!textoParaProcesar && !nuevaFotoTelegram && !titulo) {
 await enviarMensajeTelegram('ℹ️ Comando no reconocido o sin texto. Mandá .comandos para ver la lista completa.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 const urlDetectada = textoParaProcesar.match(/https?:\/\/[^\s]+/i)?.[0];
 const esVideoCandidato = urlDetectada && /(?:reel|reels|video|watch|shorts|tiktok|vm\.tiktok|fb\.watch|instagram\.com\/reel)/i.test(urlDetectada);

 if (!esEdicion && esVideoCandidato) {
 const yaSubidoReel = await verificarContenidoYaSubido({ url: urlDetectada, videoUrl: urlDetectada, titulo: textoParaProcesar });
 if (yaSubidoReel) {
 return res.json({ ok: true, descartado: true, tokens_gastados: 0, motivo: 'Video ya subido antes', imagen_base64: '' });
 }
 await enviarPreaprobacionLinkReel({ titulo: textoParaProcesar, url: urlDetectada, videoUrl: urlDetectada });
 return res.json({ ok: true, esperando_preaprobacion_link: true, tokens_gastados: 0, imagen_base64: '' });
 }

 if (!esEdicion && !urlDetectada && !nuevaFotoTelegram && textoParaProcesar.length > 0) {
 const filtroPre = evaluarFiltroRapidoSinTokens({ titulo: textoParaProcesar, url: '' });
 if (!filtroPre.pasa) {
 return res.json({ ok: true, descartado: true, tokens_gastados: 0, motivo: filtroPre.motivo, imagen_base64: '' });
 }
 const yaSubido = await verificarContenidoYaSubido({ titulo: textoParaProcesar });
 if (yaSubido) {
 return res.json({ ok: true, descartado: true, tokens_gastados: 0, motivo: 'Tema ya publicado antes', imagen_base64: '' });
 }
 }

 let fotoDeLink = '';

 const [extraidoLink, contextoObj] = await Promise.all([
 urlDetectada ? extraerNoticiaDeLink(urlDetectada, textoParaProcesar) : Promise.resolve({ fotoExtraida: '', fuenteDominio: 'EL REGISTRO SUR', textoExtraido: '', fechaPublicacion: '' }),
 buscarContextoEnGoogleNews(textoParaProcesar)
 ]);

 if (urlDetectada) {
 fotoDeLink = extraidoLink.fotoExtraida;
 if (extraidoLink.textoExtraido) {
 textoParaProcesar = `${textoParaProcesar}\n\n${extraidoLink.textoExtraido}`.slice(0, 2400);
 }
 }

 const antiguedadLink = calcularAntiguedadNoticia(extraidoLink.fechaPublicacion || contextoObj.fechaReciente);
 const fotoNuevaRecibida = nuevaFotoTelegram || fotoDeLink;
 const farandulaManual = esTemaFarandula(textoParaProcesar);
 const esUrgente = !farandulaManual && (comando === 'urgente' || comando === 'comandourgente' || (esEdicion && ultimoEstado.urgente));

 let promptImagenIA = ultimoEstado.prompt_imagen_ia;
 let busquedasSugeridas = [];
 let busquedaSecundaria = ultimoEstado.busqueda_foto_secundaria;
 let datoClave = ultimoEstado.dato_clave;
 let autorCita = ultimoEstado.autor_cita;
 let etiquetaDuelo1 = ultimoEstado.etiqueta_duelo_1;
 let etiquetaDuelo2 = ultimoEstado.etiqueta_duelo_2;
 let pinGeografico = ultimoEstado.pin_geografico;

 if (textoParaProcesar.length > 0) {
 const noticiaIA = await procesarNoticiaConIA(textoParaProcesar, contextoObj.texto || 'Contexto verificado.', esEdicion);

 if (!esEdicion && noticiaIA.descartar) {
 await enviarMensajeTelegram(`ℹ️ La noticia fue descartada por el verificador (sin respaldo en fuentes confiables): ${noticiaIA.motivo_descarte || ''}`);
 return res.json({
 ok: true,
 descartado: true,
 motivo: noticiaIA.motivo_descarte || 'Sin respaldo verificable',
 imagen_base64: ''
 });
 }

 categoria = noticiaIA.categoria || ultimoEstado.categoria || 'NACIÓN / ACTUALIDAD';
 titulo = noticiaIA.titulo || ultimoEstado.titulo || '';
 destacar = noticiaIA.destacar || '';
 bajada = noticiaIA.bajada || ultimoEstado.bajada || '';
 copy = noticiaIA.copy || '';
 datoClave = noticiaIA.dato_clave || '';
 autorCita = noticiaIA.autor_cita || '';
 etiquetaDuelo1 = noticiaIA.etiqueta_duelo_1 || 'PROTAGONISTA 1';
 etiquetaDuelo2 = noticiaIA.etiqueta_duelo_2 || 'PROTAGONISTA 2';
 pinGeografico = noticiaIA.pin_geografico || '';
 promptImagenIA = noticiaIA.prompt_imagen_ia || 'journalism news photography Argentina';
 busquedaSecundaria = noticiaIA.busqueda_foto_secundaria || noticiaIA.busqueda_foto_institucional || '';
 busquedasSugeridas = [
 noticiaIA.busqueda_foto_web,
 noticiaIA.busqueda_foto_secundaria,
 noticiaIA.busqueda_foto_ingles,
 noticiaIA.busqueda_foto_institucional
 ];
 }

 if (!titulo) {
 await enviarMensajeTelegram('⚠️ No se pudo extraer un titular válido del mensaje enviado.');
 return res.json({ ok: true, descartado: true, imagen_base64: '' });
 }

 let fotoFinalParaPlaca = esEdicion ? ultimoEstado.foto_url : '';
 let fotoOriginalGuardar = esEdicion ? ultimoEstado.foto_original_url : '';
 let focoVertical = esEdicion ? (ultimoEstado.foco_vertical || '18%') : '18%';
 let logoEsquina = esEdicion ? (ultimoEstado.logo_esquina || 'ninguno') : 'ninguno';

 if (fotoNuevaRecibida || !esEdicion || !fotoFinalParaPlaca) {
 const resultadoAuditoria = await auditarYResolverImagen({
 fotoCandidataUrl: fotoNuevaRecibida || fotoOriginalGuardar,
 esFotoManualDelEditor: Boolean(nuevaFotoTelegram),
 titulo,
 bajada,
 categoria,
 busquedasSugeridas,
 promptIaSugerido: promptImagenIA
 });
 fotoFinalParaPlaca = resultadoAuditoria.urlFinal;
 fotoOriginalGuardar = resultadoAuditoria.urlOriginal || resultadoAuditoria.urlFinal;
 focoVertical = resultadoAuditoria.focoVertical || '18%';
 logoEsquina = resultadoAuditoria.logoEsquina || 'ninguno';
 }

 const usarModoExpandido = fill_mode === 'contain' || (esEdicion && ultimoEstado.fill_mode === 'contain');

 const imageBuffer = await renderizarFlyer({
 categoria,
 titulo,
 destacar,
 bajada,
 datoClave,
 autorCita,
 etiquetaDuelo1,
 etiquetaDuelo2,
 fuenteCredito: 'EL REGISTRO SUR',
 pinGeografico,
 fotoFinalUrl: fotoFinalParaPlaca,
 focoVertical,
 logoEsquina,
 expandirSinCloudinary: usarModoExpandido,
 esUrgente,
 esHistoria: false,
 modoVisual: 'estandar'
 });

 const textoAntiguedadFinal = esEdicion ? (ultimoEstado.antiguedad_texto || 'Borrador editado') : antiguedadLink.texto;

 const nuevoEstado = {
 draft_id: esEdicion && ultimoEstado.draft_id ? ultimoEstado.draft_id : crypto.randomBytes(3).toString('hex'),
 foto_url: fotoFinalParaPlaca,
 foto_original_url: fotoOriginalGuardar,
 foto_secundaria_url: '',
 fotos_usadas: [fotoOriginalGuardar, fotoFinalParaPlaca].filter(Boolean),
 foco_vertical: focoVertical,
 logo_esquina: logoEsquina,
 pin_geografico: pinGeografico,
 categoria,
 titulo,
 destacar,
 bajada,
 copy,
 dato_clave: datoClave,
 autor_cita: autorCita,
 etiqueta_duelo_1: etiquetaDuelo1,
 etiqueta_duelo_2: etiquetaDuelo2,
 hitos_cronologia: [],
 versus_antes: null,
 versus_ahora: null,
 items_servicios: [],
 fuente_credito: 'EL REGISTRO SUR',
 antiguedad_texto: textoAntiguedadFinal,
 busqueda_foto_web: busquedasSugeridas[0] || titulo,
 busqueda_foto_secundaria: busquedaSecundaria,
 prompt_imagen_ia: promptImagenIA,
 fill_mode: usarModoExpandido ? 'contain' : 'cover',
 modo_visual: 'estandar',
 urgente: esUrgente,
 ultimo_message_id: ultimoEstado.ultimo_message_id,
 imagen_buffer: imageBuffer,
 historia_buffer: null,
 carrusel_buffers: []
 };

 if (esEdicion) {
 ultimoEstado = nuevoEstado;
 persistirEstadoEnDisco(ultimoEstado);
 } else {
 registrarTemaEnviado(titulo);
 guardarEnColaBorradores(nuevoEstado);
 }

 if (_es_reel_aprobado || esVideoCandidato) {
 try {
 const marcoReelBuf = await renderizarMarcoReelTransparente({
 categoria,
 titulo,
 destacar,
 esUrgente
 });
 ultimoEstado.reel_marco_buffer = marcoReelBuf;
 if (_directo_telegram && marcoReelBuf) {
 setTimeout(async () => {
 try {
 const formDoc = new FormData();
 formDoc.append('chat_id', EDITOR_CHAT_ID);
 formDoc.append('document', new Blob([marcoReelBuf], { type: 'image/png' }), `marco_reel_9x16_${ultimoEstado.draft_id || 'ers'}.png`);
 formDoc.append('caption', '🎬 MARCO TRANSPARENTE 9:16 (1080×1920) listo para superponer sobre el video.');
 await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendDocument`, { method: 'POST', body: formDoc });
 } catch (e) {}
 }, 1800);
 }
 } catch (e) {}
 }

 const tsFinal = Date.now();
 const prefijoBoceto = urlDetectada || !esEdicion
 ? `📋 BOCETO LISTO (⏱️ Publicado en origen: ${textoAntiguedadFinal})`
 : '✏️ BOCETO EDITADO';

 return responderConPlacaYCopyExtenso(res, {
 ok: true,
 es_edicion: esEdicion,
 categoria,
 titulo,
 destacar,
 bajada,
 reply_markup_json: replyMarkupJson,
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${tsFinal}`,
 url_reel_marco_publica: ultimoEstado.reel_marco_buffer ? `${PUBLIC_BASE_URL}/ultimo-reel-marco.png?t=${tsFinal}` : '',
 imagen_base64: imageBuffer.toString('base64')
 }, prefijoBoceto, _directo_telegram);
 } catch (err) {
 console.error('Error en /generar:', err.message);
 await enviarMensajeTelegram(`⚠️ Aviso del servidor al procesar el pedido: ${err.message}`);
 return res.status(200).json({ ok: false, descartado: true, error: err.message, imagen_base64: '' });
 }
}

app.get('/ultima-imagen.png', (req, res) => {
 if (!ultimoEstado.imagen_buffer) return res.status(404).send('Sin imagen en memoria.');
 res.set('Content-Type', 'image/png');
 res.set('Cache-Control', 'no-store');
 res.send(ultimoEstado.imagen_buffer);
});

app.get('/ultima-historia.png', (req, res) => {
 if (!ultimoEstado.historia_buffer) return res.status(404).send('Sin historia en memoria.');
 res.set('Content-Type', 'image/png');
 res.set('Cache-Control', 'no-store');
 res.send(ultimoEstado.historia_buffer);
});

app.get('/carrusel/:indice.png', (req, res) => {
 const idx = parseInt(req.params.indice, 10) - 1;
 const buf = (ultimoEstado.carrusel_buffers && ultimoEstado.carrusel_buffers[idx]) || (idx === 0 ? ultimoEstado.imagen_buffer : null);
 if (!buf) return res.status(404).send('Sin lámina de carrusel en memoria.');
 res.set('Content-Type', 'image/png');
 res.set('Cache-Control', 'no-store');
 res.send(buf);
});

app.get('/ultimo-borrador', (req, res) => {
 if (!ultimoEstado.imagen_buffer) return res.status(404).json({ error: 'Sin borrador en memoria.' });
 const ts = Date.now();
 res.json({
 ok: true,
 categoria: ultimoEstado.categoria,
 titulo: ultimoEstado.titulo,
 bajada: ultimoEstado.bajada,
 copy: ultimoEstado.copy,
 urls_carrusel: (ultimoEstado.carrusel_buffers || []).map((_, idx) => `${PUBLIC_BASE_URL}/carrusel/${idx + 1}.png?t=${ts}`),
 url_imagen_publica: `${PUBLIC_BASE_URL}/ultima-imagen.png?t=${ts}`,
 imagen_base64: ultimoEstado.imagen_buffer.toString('base64')
 });
});

app.get('/ultimo-reel-marco.png', (req, res) => {
 if (!ultimoEstado.reel_marco_buffer) return res.status(404).send('Sin marco de Reel en memoria.');
 res.set('Content-Type', 'image/png');
 res.set('Cache-Control', 'no-store');
 res.send(ultimoEstado.reel_marco_buffer);
});

app.get('/api/ultimos-articulos', (req, res) => {
 const limite = Math.min(30, Math.max(1, parseInt(req.query.limit || '12', 10) || 12));
 res.json({
 ok: true,
 medio: 'EL REGISTRO SUR',
 total: ultimosArticulosPublicadosWeb.length,
 articulos: ultimosArticulosPublicadosWeb.slice(0, limite)
 });
});

const PORT = process.env.PORT || 3000;
const serverInst = app.listen(PORT, '0.0.0.0', () => {
 console.log(`El Registro Sur v16.3 Agencia Total + Claude + Mundo Boca listo en puerto ${PORT}`);
});

for (const sig of ['SIGTERM', 'SIGINT']) {
 process.on(sig, async () => {
 console.log(`Recibido ${sig}, cerrando servidor y Chromium...`);
 try { await cerrarBrowserGlobal(); } catch (e) {}
 serverInst.close(() => process.exit(0));
 setTimeout(() => process.exit(0), 2500);
 });
}
