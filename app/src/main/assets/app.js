'use strict';
/*
 * Sonar: as telas.
 * No celular, quem toca o chiado e grava o microfone cru é o Kotlin (ponte window.Sonar).
 * No navegador do PC (pra testar), o próprio Web Audio faz isso.
 */
(() => {
  const A = ACUSTICA, $ = id => document.getElementById(id), O = A.PADRAO;
  const nativo = typeof window.Sonar !== 'undefined';
  const toast = (t, ruim) => { const e = $('toast'); e.textContent = t; e.className = 'toast on' + (ruim ? ' ruim' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => e.className = 'toast', 3200); };
  const fmt = (v, c = 2) => v == null || !isFinite(v) ? '-' : v.toFixed(c).replace('.', ',');

  /* ---------- abas ---------- */
  document.querySelectorAll('.abas button').forEach(b => b.onclick = () => {
    document.querySelectorAll('.abas button').forEach(x => x.setAttribute('aria-pressed', x === b));
    document.querySelectorAll('.tela').forEach(t => t.hidden = t.id !== 't-' + b.dataset.tela);
    if (b.dataset.tela === 'salas') listaSalas();
    scrollTo(0, 0);
  });

  /* ---------- gravar: nativo ou navegador ---------- */
  let ocupado = false;
  function gravar(progresso) {
    if (nativo) return new Promise((ok, erro) => {
      window.sonarProgresso = f => progresso(f);
      window.sonarPronto = (deuCerto, msg) => {
        if (!deuCerto) return erro(new Error(msg || 'Não consegui gravar.'));
        fetch('https://app.sonar/gravacao.f32?' + Date.now()).then(r => r.arrayBuffer()).then(b => ok(new Float32Array(b))).catch(erro);
      };
      window.Sonar.medir(JSON.stringify(O));
    });
    return gravarNoNavegador(progresso);
  }
  async function gravarNoNavegador(progresso) {
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, sampleRate: O.taxa } });
    const ctx = new AudioContext({ sampleRate: O.taxa });
    try {
      const fonte = ctx.createMediaStreamSource(mic), proc = ctx.createScriptProcessor(4096, 1, 1), partes = [];
      proc.onaudioprocess = e => partes.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      const mudo = ctx.createGain(); mudo.gain.value = 0; fonte.connect(proc); proc.connect(mudo); mudo.connect(ctx.destination);
      const x = A.varredura(O), buf = ctx.createBuffer(1, x.length, O.taxa); buf.copyToChannel(x, 0);
      const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start(ctx.currentTime + O.antes);
      const total = O.antes + O.duracao + O.depois, t0 = performance.now();
      await new Promise(r => { const tic = setInterval(() => { const f = (performance.now() - t0) / 1000 / total; progresso(Math.min(1, f)); if (f >= 1) { clearInterval(tic); r(); } }, 100); });
      proc.disconnect(); const n = partes.reduce((s, p) => s + p.length, 0), out = new Float32Array(n); let o = 0; for (const p of partes) { out.set(p, o); o += p.length; }
      return out;
    } finally { mic.getTracks().forEach(t => t.stop()); ctx.close(); }
  }
  // análise num "respiro" pra animação do radar aparecer
  const analisar = g => new Promise(r => setTimeout(() => r(A.analisa(g, O)), 60));

  async function medirUmaVez(botao) {
    if (ocupado) return null; ocupado = true;
    const radar = $('radar'), barra = $('progresso');
    try {
      radar.classList.add('tocando'); barra.hidden = false; barra.firstElementChild.style.width = '0';
      if (botao) { $('medir-txt').textContent = 'Ouvindo'; $('medir-sub').textContent = 'shhh...'; }
      const g = await gravar(f => barra.firstElementChild.style.width = (f * 100) + '%');
      radar.classList.remove('tocando'); radar.classList.add('analisando');
      if (botao) { $('medir-txt').textContent = 'Pensando'; $('medir-sub').textContent = 'calculando os ecos'; }
      let pico = 0; for (const v of g) pico = Math.max(pico, Math.abs(v));
      if (pico < 0.003) throw new Error('Não ouvi nada. Confere se o volume está alto e se o app pode usar o microfone.');
      const r = await analisar(g);
      if (pico > 0.99) toast('O microfone estourou um pouco. Se der, abaixe o volume e meça de novo.');
      if (!r.rt) throw new Error('O eco ficou escondido no barulho. Tenta de novo com mais silêncio.');
      return r;
    } finally {
      ocupado = false; radar.classList.remove('tocando', 'analisando'); barra.hidden = true;
      $('medir-txt').textContent = 'Medir'; $('medir-sub').textContent = 'toque e fique em silêncio';
    }
  }

  /* ---------- tela de medir ---------- */
  let atual = null;
  $('medir').onclick = async () => {
    try { const r = await medirUmaVez(true); if (!r) return; atual = r; mostra(r); }
    catch (e) { toast(e.message, true); }
  };
  function vozDe(c50) { return c50 > 6 ? ['Bem clara', 'quase tudo chega direto'] : c50 > 1 ? ['Clara', 'dá pra entender bem'] : c50 > -3 ? ['Embolada', 'o eco atrapalha um pouco'] : ['Confusa', 'o eco engole as palavras']; }
  function mostra(r) {
    $('dicas').hidden = true; $('resultado').hidden = false;
    $('r-icone').textContent = r.perfil.icone; $('r-nome').textContent = r.perfil.nome; $('r-texto').textContent = r.perfil.texto;
    $('r-rt').textContent = fmt(r.rt) + ' s';
    const v = vozDe(r.c50); $('r-voz').textContent = v[0]; $('r-c50').textContent = v[1] + ` (C50 ${fmt(r.c50, 1)} dB)`;
    $('r-conf').textContent = r.confianca[0].toUpperCase() + r.confianca.slice(1); $('r-snr').textContent = `eco ${fmt(r.snr, 0)} dB acima do ruído`;
    curva(r); bandas(r); ecos(r);
    setTimeout(() => $('resultado').scrollIntoView({ behavior: 'smooth' }), 50);
  }
  function curva(r) {
    const cv = $('r-curva'), dpr = devicePixelRatio || 1, w = cv.clientWidth, h = 160; cv.width = w * dpr; cv.height = h * dpr;
    const c = cv.getContext('2d'); c.scale(dpr, dpr);
    const dur = Math.max(0.3, Math.min(2.5, r.rt * 1.1)), px = t => 34 + t / dur * (w - 44), py = db => 10 + (-db / 60) * (h - 30);
    c.font = '10px system-ui'; c.fillStyle = '#5d8287'; c.strokeStyle = '#1b3d4a'; c.lineWidth = 1;
    for (let db = 0; db >= -60; db -= 20) { c.beginPath(); c.moveTo(34, py(db)); c.lineTo(w - 10, py(db)); c.stroke(); c.fillText(db + ' dB', 0, py(db) + 3); }
    for (let t = 0; t <= dur + 1e-9; t += dur > 1.2 ? 0.5 : 0.2) c.fillText(fmt(t, 1) + 's', px(t) - 8, h - 4);
    // envelope da IR em dB (cinza) e a curva de Schroeder (verde)
    const { ir, taxa, direto } = r, passo = Math.max(1, Math.floor(dur * taxa / w));
    c.strokeStyle = 'rgba(79,216,255,.35)'; c.beginPath();
    for (let i = 0; i * passo < dur * taxa && direto + i * passo < ir.length; i++) { let m = 0; for (let k = 0; k < passo; k++) m = Math.max(m, Math.abs(ir[direto + i * passo + k] || 0)); const db = Math.max(-60, 20 * Math.log10(m + 1e-9)); i ? c.lineTo(px(i * passo / taxa), py(db)) : c.moveTo(px(0), py(db)); }
    c.stroke();
    c.strokeStyle = '#3cf2a6'; c.lineWidth = 2.2; c.beginPath();
    for (let i = 0; i < r.curva.length && i / taxa <= dur; i += passo) { const db = Math.max(-60, r.curva[i]); i ? c.lineTo(px(i / taxa), py(db)) : c.moveTo(px(0), py(db)); }
    c.stroke();
  }
  function bandas(r) {
    const nomes = { 125: 'grave', 250: '', 500: '', 1000: 'médio', 2000: '', 4000: 'agudo', 8000: '' };
    const max = Math.max(...r.bandas.map(b => b.rt || 0), 0.1);
    $('r-bandas').innerHTML = r.bandas.map(b => `<div class="banda"><b>${b.rt ? fmt(b.rt) : '-'}</b><i style="height:${b.rt ? Math.max(4, b.rt / max * 80) : 2}px"></i><small>${b.fc >= 1000 ? b.fc / 1000 + 'k' : b.fc}</small><small>${nomes[b.fc]}</small></div>`).join('');
    const g = r.bandas.find(b => b.fc === 250)?.rt, a = r.bandas.find(b => b.fc === 4000)?.rt;
    let t = 'Grave e agudo ecoam parecido: o cômodo é equilibrado.';
    if (g && a && g > a * 1.35) t = 'O grave fica ecoando mais que o agudo: o som tende a ficar "embolado". Tapete grosso, sofá e estantes cheias ajudam.';
    else if (g && a && a > g * 1.35) t = 'O agudo ecoa mais que o grave: som "brilhante" e meio áspero. Cortina, tapete e almofadas domam isso rápido.';
    $('r-bandas-txt').textContent = t + ' (Celular quase não toca grave, então o 125 Hz é o menos confiável.)';
  }
  function ecos(r) {
    const l = $('r-ecos');
    if (!r.reflexoes.length) { l.innerHTML = '<li class="dica">Nenhum eco se destacou. Cômodo bem amortecido (ou bem grande).</li>'; return; }
    const top = Math.max(...r.reflexoes.map(e => e.forca));
    l.innerHTML = r.reflexoes.map(e => `<li><span class="dist">${fmt(e.distancia)} m</span><span class="forca"><i style="width:${Math.max(8, 100 + (e.forca - top) * 8)}%"></i></span><small>${fmt(e.atraso * 1000, 1)} ms</small></li>`).join('');
  }

  /* ---------- ouvir como se fosse aqui ---------- */
  let ctxOuvir = null, tocando = null;
  async function ouvir(ir, taxa, tipo) {
    // o contexto precisa estar na mesma taxa do eco, senão o ConvolverNode recusa
    if (!ctxOuvir || ctxOuvir.sampleRate !== taxa) { if (ctxOuvir) ctxOuvir.close(); ctxOuvir = new AudioContext({ sampleRate: taxa }); }
    const ctx = ctxOuvir; await ctx.resume();
    if (tocando) { try { tocando.stop(); } catch (e) { } tocando = null; }
    const buf = ctx.createBuffer(1, ir.length, taxa); buf.copyToChannel(ir, 0);
    const saida = ctx.createGain(); saida.connect(ctx.destination);
    if (tipo === 'eco') { const s = ctx.createBufferSource(); s.buffer = buf; s.connect(saida); saida.gain.value = 0.7; s.start(); tocando = s; return; }
    const conv = ctx.createConvolver(); conv.normalize = true; conv.buffer = buf; conv.connect(saida); saida.gain.value = 0.9;
    const seco = tipo === 'palma' ? palma(ctx) : musiquinha(ctx);
    const s = ctx.createBufferSource(); s.buffer = seco; s.connect(conv); s.start(); tocando = s;
  }
  function palma(ctx) {
    const n = Math.round(0.08 * ctx.sampleRate), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0); let y = 0;
    for (let i = 0; i < n; i++) { const t = i / ctx.sampleRate, ruido = Math.random() * 2 - 1; y = 0.6 * y + 0.4 * ruido; d[i] = (ruido - y) * Math.exp(-t * 70) * 0.9; }
    return b;
  }
  // uma frase de violão sintético (Karplus-Strong), pra ouvir o cômodo com notas
  function musiquinha(ctx) {
    const taxa = ctx.sampleRate, notas = [[0, 52], [0.3, 59], [0.6, 64], [0.9, 67], [1.2, 71], [1.5, 67], [1.8, 64], [2.1, 59], [2.6, 52], [2.6, 59], [2.6, 64]];
    const dur = 3.6, b = ctx.createBuffer(1, Math.round(dur * taxa), taxa), d = b.getChannelData(0);
    for (const [t, m] of notas) {
      const f = 440 * Math.pow(2, (m - 69) / 12), p = Math.round(taxa / f), linha = new Float32Array(p).map(() => Math.random() * 2 - 1), ini = Math.round(t * taxa);
      for (let i = 0; ini + i < d.length; i++) { const k = i % p, v = linha[k]; linha[k] = 0.996 * 0.5 * (v + linha[(k + 1) % p]); d[ini + i] += v * 0.22; }
    }
    return b;
  }
  const irAtual = () => A.irParaReverb(atual);
  $('ouvir-palma').onclick = () => atual && ouvir(irAtual(), atual.taxa, 'palma');
  $('ouvir-musica').onclick = () => atual && ouvir(irAtual(), atual.taxa, 'musica');
  $('ouvir-eco').onclick = () => atual && ouvir(irAtual(), atual.taxa, 'eco');

  /* ---------- exportar ---------- */
  function b64(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
  const nomeArq = n => ('Sonar ' + n).replace(/[^\p{L}\p{N} ._-]/gu, '').trim().replace(/\s+/g, ' ') + '.wav';
  function exporta(ir, taxa, nome) {
    const w = A.wav(ir, taxa), arq = nomeArq(nome);
    if (nativo) { const r = window.Sonar.salvarArquivo(arq, b64(w)); toast(r ? 'Salvo em Downloads/Sonar: ' + arq : 'Não consegui salvar o arquivo.', !r); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([w], { type: 'audio/wav' })); a.download = arq; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  $('exportar').onclick = () => atual && exporta(irAtual(), atual.taxa, atual.perfil.nome + ' ' + new Date().toLocaleDateString('pt-BR').replace(/\//g, '-'));

  /* ---------- salas salvas (IndexedDB: o eco é grande demais pro localStorage) ---------- */
  const banco = new Promise((ok, erro) => { const r = indexedDB.open('sonar', 1); r.onupgradeneeded = () => r.result.createObjectStore('salas', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });
  async function loja(modo, f) { const db = await banco; return new Promise((ok, erro) => { const t = db.transaction('salas', modo), s = t.objectStore('salas'), r = f(s); t.oncomplete = () => ok(r && r.result); t.onerror = () => erro(t.error); }); }
  $('salvar').onclick = async () => {
    if (!atual) return;
    const nome = prompt('Nome desta sala:', atual.perfil.nome); if (!nome) return;
    const sala = { id: Date.now(), nome: nome.trim(), quando: Date.now(), rt: atual.rt, c50: atual.c50, icone: atual.perfil.icone, perfil: atual.perfil.nome, bandas: atual.bandas, reflexoes: atual.reflexoes, taxa: atual.taxa, ir: irAtual(), medidas: medidasAtuais() };
    await loja('readwrite', s => s.put(sala)); toast('Sala "' + sala.nome + '" salva.');
  };
  async function listaSalas() {
    const salas = (await loja('readonly', s => s.getAll())) || [], l = $('salas');
    salas.sort((a, b) => b.quando - a.quando);
    if (!salas.length) { l.innerHTML = '<div class="cartao dica">Nenhuma sala ainda. Meça um cômodo e toque em "Salvar esta sala".</div>'; return; }
    l.innerHTML = salas.map(s => `<div class="sala" data-id="${s.id}"><span class="ic">${s.icone}</span><div><b>${esc(s.nome)}</b><small>${s.perfil} · ${new Date(s.quando).toLocaleDateString('pt-BR')}${s.medidas ? ` · ${fmt(s.medidas.comp, 1)} × ${fmt(s.medidas.larg, 1)} m` : ''}</small></div><span class="rt">${fmt(s.rt)} s</span>
      <div class="botoes"><button data-a="palma">👏 Palma</button><button data-a="musica">🎵 Música</button><button data-a="exportar">📤 .wav</button><button data-a="apagar">🗑</button></div></div>`).join('');
    l.querySelectorAll('.sala').forEach(el => el.querySelectorAll('button').forEach(b => b.onclick = async () => {
      const s = salas.find(x => x.id == el.dataset.id);
      if (b.dataset.a === 'apagar') { if (confirm('Apagar "' + s.nome + '"?')) { await loja('readwrite', st => st.delete(s.id)); listaSalas(); } return; }
      if (b.dataset.a === 'exportar') return exporta(s.ir, s.taxa, s.nome);
      ouvir(s.ir, s.taxa, b.dataset.a);
    }));
  }
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  /* ---------- medidas parede por parede ---------- */
  // Distâncias a partir do meio do cômodo. comprimento = frente + trás; largura = esquerda + direita; altura = chão + teto.
  const LADOS = [['chao', 'Chão', '⬇'], ['teto', 'Teto', '⬆'], ['frente', 'Frente', '↑'], ['tras', 'Trás', '↓'], ['esq', 'Esquerda', '←'], ['dir', 'Direita', '→']];
  const paredes = {}; // lado -> { cands:[{distancia,forca}], esc: índice }
  function desenhaParedes() {
    $('paredes').innerHTML = LADOS.map(([k, nome, seta]) => {
      const p = paredes[k], d = p && p.cands[p.esc];
      return `<div class="parede ${d ? 'ok' : ''}"><b>${seta} ${nome}</b><span class="val">${d ? fmt(d.distancia) + ' m' : '-'}</span>
        ${p && p.cands.length > 1 ? `<div class="cands">${p.cands.map((c, i) => `<button data-k="${k}" data-i="${i}" aria-pressed="${i === p.esc}">${fmt(c.distancia)}</button>`).join('')}</div>` : ''}
        <button class="btn" data-medir="${k}">${d ? 'Medir de novo' : 'Medir'}</button></div>`;
    }).join('');
    $('paredes').querySelectorAll('[data-medir]').forEach(b => b.onclick = () => medeLado(b.dataset.medir, b));
    $('paredes').querySelectorAll('.cands button').forEach(b => b.onclick = () => { paredes[b.dataset.k].esc = +b.dataset.i; desenhaParedes(); });
    desenhaMedidas();
  }
  async function medeLado(k, botao) {
    botao.disabled = true; botao.textContent = 'Ouvindo...';
    try {
      const r = await medirUmaVez(false); if (!r) return;
      // o chão aparece em quase toda medida: nas paredes, descarto o eco que bate com a distância do chão
      const chao = k !== 'chao' && paredes.chao && paredes.chao.cands[paredes.chao.esc].distancia;
      let cands = r.reflexoes.filter(e => !(chao && Math.abs(e.distancia - chao) < 0.08));
      if (!cands.length) cands = r.reflexoes;
      if (!cands.length) throw new Error('Não achei um eco claro. Aponte o alto-falante bem pra parede e tente de novo.');
      cands = cands.slice().sort((a, b) => a.distancia - b.distancia);
      // a parede pra onde o celular aponta costuma ser o eco mais forte
      let esc = 0; cands.forEach((c, i) => { if (c.forca > cands[esc].forca) esc = i; });
      paredes[k] = { cands, esc }; if (!atual) atual = r;
    } catch (e) { toast(e.message, true); }
    desenhaParedes();
  }
  function medidasAtuais() {
    const d = k => paredes[k] && paredes[k].cands[paredes[k].esc].distancia;
    const comp = d('frente') && d('tras') ? d('frente') + d('tras') : null, larg = d('esq') && d('dir') ? d('esq') + d('dir') : null;
    const alt = d('chao') && d('teto') ? d('chao') + d('teto') : null;
    return comp && larg ? { comp, larg, alt, pos: { x: d('esq'), y: d('frente') } } : null;
  }
  function desenhaMedidas() {
    const m = medidasAtuais(); $('medidas').hidden = !m; if (!m) return;
    const alt = m.alt || 2.6, abs = A.absorcao(atual && atual.rt, m.comp, m.larg, alt);
    $('medidas-num').innerHTML = `<div class="cartao num"><span>Tamanho</span><b>${fmt(m.comp, 1)} × ${fmt(m.larg, 1)}</b><small>metros</small></div>
      <div class="cartao num"><span>Área do chão</span><b>${fmt(m.comp * m.larg, 1)} m²</b><small>${m.alt ? 'pé-direito ' + fmt(m.alt, 1) + ' m' : 'sem o teto medido'}</small></div>
      <div class="cartao num"><span>Volume</span><b>${fmt(abs.volume, 0)} m³</b><small>${m.alt ? 'medido' : 'com pé-direito de 2,6 m'}</small></div>`;
    let t = '';
    if (abs.alfa != null) {
      const a = abs.alfa;
      t = `Pela fórmula de Sabine, as superfícies daqui absorvem uns ${Math.round(a * 100)}% do som que bate nelas. ` +
        (a < 0.12 ? 'É pouco: paredes lisas e quase nada macio. Tapete, cortina e estante cheia fazem muita diferença.' : a < 0.25 ? 'É o normal de um cômodo mobiliado.' : 'É bastante: cômodo cheio de coisas macias.');
    }
    $('medidas-txt').textContent = t + ' A precisão é de uns 5 a 10 cm; parede com móvel na frente pode aparecer mais perto.';
    // planta baixa
    const cv = $('planta'), dpr = devicePixelRatio || 1, w = cv.clientWidth, h = 220; cv.width = w * dpr; cv.height = h * dpr;
    const c = cv.getContext('2d'); c.scale(dpr, dpr);
    const esc = Math.min((w - 60) / m.larg, (h - 50) / m.comp), x0 = (w - m.larg * esc) / 2, y0 = (h - m.comp * esc) / 2;
    c.strokeStyle = '#3cf2a6'; c.lineWidth = 3; c.strokeRect(x0, y0, m.larg * esc, m.comp * esc);
    c.fillStyle = '#9dffd4'; c.font = '12px system-ui'; c.textAlign = 'center';
    c.fillText(fmt(m.larg) + ' m', w / 2, y0 - 8); c.save(); c.translate(x0 - 10, h / 2); c.rotate(-Math.PI / 2); c.fillText(fmt(m.comp) + ' m', 0, 0); c.restore();
    const px = x0 + m.pos.x * esc, py = y0 + m.pos.y * esc;
    c.fillStyle = '#4fd8ff'; c.beginPath(); c.arc(px, py, 6, 0, 7); c.fill();
    c.strokeStyle = 'rgba(79,216,255,.4)'; c.lineWidth = 1; c.setLineDash([4, 4]);
    c.beginPath(); c.moveTo(x0, py); c.lineTo(x0 + m.larg * esc, py); c.moveTo(px, y0); c.lineTo(px, y0 + m.comp * esc); c.stroke(); c.setLineDash([]);
    c.fillStyle = '#8fb3b6'; c.font = '11px system-ui'; c.fillText('você', px, py + 18); c.fillText('frente', w / 2, y0 + 14);
  }
  desenhaParedes();
  addEventListener('resize', () => { if (atual && !$('resultado').hidden) curva(atual); desenhaMedidas(); });
  if (!nativo && !navigator.mediaDevices) toast('Abra pelo app (ou por https) pra poder usar o microfone.', true);

  /* ---------- modo morcego (ecolocalização) ---------- */
  {
    const ANG = 360, FX = 120, MIN = 0.3, MAX = 6, grade = new Float32Array(ANG * FX), cv = $('m-mapa'), g = cv.getContext('2d');
    const W = cv.width, R = W / 2 - 8, img = g.createImageData(W, W);
    let dir = 0, ultimo = null, ligado = false, desenhando = false;
    // cada pixel sabe a que ângulo (relativo à frente) e faixa ele corresponde: calcula uma vez só
    const mapa = new Int32Array(W * W).fill(-1), angRel = new Float32Array(W * W);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const dx = x - W / 2, dy = W / 2 - y, r = Math.hypot(dx, dy) / R; if (r > 1) continue;
      const m = r * MAX; if (m < MIN) continue;
      mapa[y * W + x] = Math.min(FX - 1, Math.floor((m - MIN) / (MAX - MIN) * FX)); angRel[y * W + x] = Math.atan2(dx, dy);
    }
    window.morcego = (d, faixas) => {
      dir = d; ultimo = faixas;
      const a0 = Math.round(d / (2 * Math.PI) * ANG);
      // o alto-falante espalha o som: pinta forte no centro e mais fraco até ±15°
      for (let k = -15; k <= 15; k++) {
        const peso = Math.cos(k / 15 * Math.PI / 2) * 0.55, a = ((a0 + k) % ANG + ANG) % ANG, base = a * FX;
        for (let f = 0; f < FX; f++) { const v = faixas[f] / 255, c = grade[base + f]; grade[base + f] = c + (v - c) * peso; }
      }
      let f = faixas.findIndex(v => v > 150);
      $('m-dist').textContent = f < 0 ? 'nada perto' : fmt(MIN + (f + 0.5) / FX * (MAX - MIN), 1) + ' m';
      if (!desenhando) { desenhando = true; requestAnimationFrame(desenha); }
    };
    function desenha() {
      desenhando = false;
      const px = img.data;
      for (let i = 0; i < mapa.length; i++) {
        const f = mapa[i], o = i * 4;
        if (f < 0) { px[o] = 5; px[o + 1] = 17; px[o + 2] = 12; px[o + 3] = 255; continue; }
        let a = Math.round((dir + angRel[i]) / (2 * Math.PI) * ANG) % ANG; if (a < 0) a += ANG;
        const v = Math.min(1, grade[a * FX + f] * 1.4);
        px[o] = 10 + v * 120; px[o + 1] = 30 + v * 225; px[o + 2] = 22 + v * 150; px[o + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      // anéis de 1 em 1 metro, o feixe e você no meio
      g.strokeStyle = 'rgba(159,240,196,.18)'; g.fillStyle = 'rgba(159,240,196,.5)'; g.font = '16px sans-serif'; g.lineWidth = 1;
      for (let m = 1; m <= MAX; m++) { g.beginPath(); g.arc(W / 2, W / 2, m / MAX * R, 0, 7); g.stroke(); g.fillText(m + ' m', W / 2 + 4, W / 2 - m / MAX * R + 16); }
      g.fillStyle = 'rgba(159,240,196,.12)'; g.beginPath(); g.moveTo(W / 2, W / 2); g.arc(W / 2, W / 2, R, -Math.PI / 2 - 0.26, -Math.PI / 2 + 0.26); g.fill();
      g.fillStyle = '#9ff0c4'; g.beginPath(); g.arc(W / 2, W / 2, 6, 0, 7); g.fill();
    }
    const para = () => { ligado = false; $('m-liga').textContent = 'Começar'; $('m-liga').classList.add('pri'); };
    window.morcegoErro = msg => { para(); toast(msg, true); };
    window.morcegoParou = para;
    $('m-liga').onclick = () => {
      if (!nativo) return toast('O modo morcego precisa do app Android.', true);
      ligado = !ligado; window.Sonar.morcego(ligado);
      $('m-liga').textContent = ligado ? 'Parar' : 'Começar'; $('m-liga').classList.toggle('pri', !ligado);
    };
    $('m-limpa').onclick = () => { grade.fill(0); desenha(); };
    document.querySelectorAll('.abas button').forEach(b => b.addEventListener('click', () => { if (ligado && b.dataset.tela !== 'morcego') { window.Sonar.morcego(false); para(); } }));
    desenha();
  }
})();
