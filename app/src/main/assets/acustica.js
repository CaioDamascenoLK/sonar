'use strict';
/*
 * Sonar: a matemática.
 *
 * 1. varredura(): um chiado que sobe exponencialmente do grave pro agudo (método de Farina).
 * 2. O celular toca isso e grava o que volta (o chiado misturado com os ecos do cômodo).
 * 3. respostaImpulso(): convolui a gravação com o "filtro inverso" da varredura e sobra a
 *    resposta ao impulso do cômodo: o estalo direto e depois todos os ecos, na ordem em que chegam.
 * 4. analisa(): tira dali o tempo de reverberação (RT60), a clareza, os ecos fortes (e a que
 *    distância está cada superfície) e uma descrição em português de gente.
 */
const ACUSTICA = (() => {
  const SOM = 343; // m/s, ar a ~20 °C

  /* ---------- FFT (radix-2, no lugar) ---------- */
  function fft(re, im, inversa) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (inversa ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2;
          const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
    if (inversa) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
  const pot2 = n => { let p = 1; while (p < n) p <<= 1; return p; };
  function convolve(a, b) {
    const n = pot2(a.length + b.length - 1), ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
    ar.set(a); br.set(b); fft(ar, ai, false); fft(br, bi, false);
    for (let i = 0; i < n; i++) { const r = ar[i] * br[i] - ai[i] * bi[i]; ai[i] = ar[i] * bi[i] + ai[i] * br[i]; ar[i] = r; }
    fft(ar, ai, true);
    return ar.subarray(0, a.length + b.length - 1);
  }

  /* ---------- a varredura ---------- */
  const PADRAO = { taxa: 48000, f1: 60, f2: 20000, duracao: 5, antes: 0.4, depois: 3 };
  // a mesma fórmula do Kotlin (Varredura.kt): os dois lados precisam gerar o mesmíssimo sinal
  function varredura(o = PADRAO) {
    const { taxa, f1, f2, duracao } = o, n = Math.round(duracao * taxa), L = duracao / Math.log(f2 / f1), x = new Float32Array(n);
    const borda = Math.round(0.02 * taxa);
    for (let i = 0; i < n; i++) {
      const t = i / taxa; let v = Math.sin(2 * Math.PI * f1 * L * (Math.exp(t / L) - 1));
      if (i < borda) v *= 0.5 - 0.5 * Math.cos(Math.PI * i / borda);
      if (i > n - borda) v *= 0.5 - 0.5 * Math.cos(Math.PI * (n - i) / borda);
      x[i] = v * 0.9;
    }
    return x;
  }
  // filtro inverso: a varredura de trás pra frente, com o grave atenuado (a varredura passa mais tempo no grave)
  function inverso(o = PADRAO) {
    const x = varredura(o), n = x.length, L = o.duracao / Math.log(o.f2 / o.f1), inv = new Float32Array(n);
    for (let i = 0; i < n; i++) inv[i] = x[n - 1 - i] * Math.exp(-(i / o.taxa) / L);
    // normaliza pra que varredura * inverso dê um impulso de altura 1
    const teste = convolve(x, inv); let pico = 0; for (const v of teste) pico = Math.max(pico, Math.abs(v));
    for (let i = 0; i < n; i++) inv[i] /= pico;
    return inv;
  }

  /* ---------- resposta ao impulso ---------- */
  function respostaImpulso(gravacao, o = PADRAO) {
    const inv = inverso(o), y = convolve(gravacao, inv), taxa = o.taxa;
    // a parte "causal" (os ecos) começa no maior pico; antes dele ficam as distorções do alto-falante
    let pico = 0, ip = 0; for (let i = 0; i < y.length; i++) { const a = Math.abs(y[i]); if (a > pico) { pico = a; ip = i; } }
    const ini = Math.max(0, ip - Math.round(0.002 * taxa)), fim = Math.min(y.length, ip + Math.round(Math.min(2.5, o.depois) * taxa));
    const ir = new Float32Array(fim - ini); for (let i = 0; i < ir.length; i++) ir[i] = y[ini + i] / pico;
    return { ir, taxa, direto: ip - ini, picoBruto: pico };
  }

  /* ---------- filtros de banda (biquad, pra medir o RT60 por oitava) ---------- */
  function passaBanda(x, taxa, fc, q = 1.41) {
    const w = 2 * Math.PI * fc / taxa, al = Math.sin(w) / (2 * q), a0 = 1 + al;
    const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0;
    const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
    // de novo de trás pra frente: fase zero (não atrasa a energia)
    const z = new Float32Array(x.length); x1 = x2 = y1 = y2 = 0;
    for (let i = x.length - 1; i >= 0; i--) { const v = b0 * y[i] + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; z[i] = v; }
    return z;
  }

  /* ---------- tempo de reverberação ---------- */
  // Curva de Schroeder: a energia que ainda falta chegar, em dB. Antes de integrar, acha onde o eco
  // some no ruído de fundo e corta ali (senão o ruído "estica" a reverberação).
  function decaimento(ir, taxa, ini = 0) {
    const n = ir.length, e = new Float64Array(n); for (let i = 0; i < n; i++) e[i] = ir[i] * ir[i];
    // ruído: média dos últimos 15%
    const r0 = Math.floor(n * 0.85); let ruido = 0; for (let i = r0; i < n; i++) ruido += e[i]; ruido /= (n - r0) || 1;
    // envelope suavizado (janelas de 10 ms) pra achar onde cruza o ruído
    const jan = Math.round(0.01 * taxa); let corte = n;
    for (let i = ini + jan; i + jan < n; i += jan) { let s = 0; for (let k = i; k < i + jan; k++) s += e[k]; s /= jan; if (s < ruido * 2) { corte = i; break; } }
    const edc = new Float64Array(corte); let acc = 0;
    for (let i = corte - 1; i >= 0; i--) { acc += Math.max(0, e[i] - ruido); edc[i] = acc; }
    const tot = edc[ini] || 1, db = new Float32Array(corte - ini);
    for (let i = ini; i < corte; i++) db[i - ini] = 10 * Math.log10(edc[i] / tot + 1e-30);
    return { db, ruidoDb: 10 * Math.log10(ruido / (e[ini] || 1) + 1e-30) };
  }
  // reta pelos pontos entre -5 e (-5 - faixa) dB; RT60 = tempo pra cair 60 dB nessa inclinação
  function rt60(db, taxa, faixa) {
    let i1 = -1, i2 = -1;
    for (let i = 0; i < db.length; i++) { if (i1 < 0 && db[i] <= -5) i1 = i; if (db[i] <= -5 - faixa) { i2 = i; break; } }
    if (i1 < 0 || i2 < 0 || i2 - i1 < 10) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
    for (let i = i1; i <= i2; i += 4) { const x = i / taxa, y = db[i]; sx += x; sy += y; sxx += x * x; sxy += x * y; n++; }
    const incl = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return incl < 0 ? -60 / incl : null;
  }
  function tempoReverb(ir, taxa, ini) {
    const { db, ruidoDb } = decaimento(ir, taxa, ini);
    const t30 = rt60(db, taxa, 30), t20 = rt60(db, taxa, 20), t10 = rt60(db, taxa, 10);
    return { rt: t30 || t20 || t10, metodo: t30 ? 'T30' : t20 ? 'T20' : t10 ? 'T10' : null, edt: (() => { let i = 0; while (i < db.length && db[i] > -10) i++; return i < db.length ? (i / taxa) * 6 : null; })(), db, ruidoDb };
  }

  /* ---------- ecos fortes (reflexões) ---------- */
  // Alto-falante e microfone estão juntos: o eco vai até a superfície e volta, então distância = atraso × som / 2.
  function reflexoes(ir, taxa, direto, { min = 0.25, max = 8 } = {}) {
    const ini = direto + Math.round(2 * min / SOM * taxa), fim = Math.min(ir.length, direto + Math.round(2 * max / SOM * taxa));
    // envelope (valor absoluto suavizado em 0,3 ms) e limiar relativo ao direto
    const jan = Math.max(1, Math.round(0.0003 * taxa)), env = new Float32Array(ir.length);
    for (let i = jan; i < ir.length - jan; i++) { let m = 0; for (let k = -jan; k <= jan; k++) m = Math.max(m, Math.abs(ir[i + k])); env[i] = m; }
    const picos = [], dist = Math.round(0.0015 * taxa);
    for (let i = ini; i < fim; i++) {
      const v = env[i]; if (v < 0.02) continue;
      let ehPico = true; for (let k = 1; k <= dist && ehPico; k++) if ((i - k >= 0 && env[i - k] > v) || (i + k < env.length && env[i + k] >= v)) ehPico = false;
      if (!ehPico) continue;
      // o envelope é um "máximo em janela": o pico de verdade é a maior amostra perto dali
      let j = i; for (let k = i - jan; k <= i + jan; k++) if (Math.abs(ir[k]) > Math.abs(ir[j])) j = k;
      if (!picos.some(p => Math.abs(p.i - j) < dist)) picos.push({ i: j, atraso: (j - direto) / taxa, distancia: (j - direto) / taxa * SOM / 2, forca: 20 * Math.log10(v) });
    }
    // só os ecos que se destacam: até 10 dB abaixo do mais forte (o resto é a "névoa" da reverberação)
    const top = picos.reduce((m, p) => Math.max(m, p.forca), -99);
    return picos.filter(p => p.forca >= top - 10).sort((a, b) => b.forca - a.forca).slice(0, 6).sort((a, b) => a.distancia - b.distancia);
  }

  /* ---------- clareza (quanto da energia chega cedo) ---------- */
  function clareza(ir, taxa, direto, ms) {
    const c = direto + Math.round(ms / 1000 * taxa); let a = 0, b = 0;
    for (let i = direto; i < ir.length; i++) { const e = ir[i] * ir[i]; if (i < c) a += e; else b += e; }
    return 10 * Math.log10(a / (b || 1e-12));
  }

  /* ---------- o que isso quer dizer ---------- */
  const PERFIS = [
    [0.25, 'Seco como estúdio', 'Quase nada ecoa. Ótimo pra gravar voz; música aqui soa "pertinho" e sem brilho.', '🎙'],
    [0.45, 'Quarto aconchegante', 'Um tiquinho de eco, como um quarto com cama, cortina e coisas. Bom pra conversar e gravar.', '🛏'],
    [0.7, 'Sala comum', 'Eco de sala de estar ou de aula. Voz ainda clara; música ganha um pouco de corpo.', '🛋'],
    [1.0, 'Cômodo vivo', 'Ecoa bastante: cozinha com azulejo, sala vazia, corredor. Gravar voz aqui fica "de lata".', '🍳'],
    [1.5, 'Banheiro ou escadaria', 'Eco forte e brilhante. Cantar aqui é uma delícia (por isso todo mundo canta no banho).', '🚿'],
    [2.5, 'Salão ou capela', 'O som fica no ar por um bom tempo. Coral e órgão soariam lindos aqui.', '⛪'],
    [99, 'Catedral', 'Eco gigante: cada nota fica pairando por segundos.', '🏰']
  ];
  const perfil = rt => { const p = PERFIS.find(x => rt <= x[0]) || PERFIS[PERFIS.length - 1]; return { nome: p[1], texto: p[2], icone: p[3] }; };
  const BANDAS = [125, 250, 500, 1000, 2000, 4000, 8000];

  function analisa(gravacao, o = PADRAO) {
    const { ir, taxa, direto, picoBruto } = respostaImpulso(gravacao, o);
    const geral = tempoReverb(ir, taxa, direto);
    const bandas = BANDAS.map(fc => { const r = tempoReverb(passaBanda(ir, taxa, fc), taxa, direto); return { fc, rt: r.rt }; });
    // o RT60 "oficial" é a média de 500 Hz e 1 kHz; se não der, o geral
    const meio = bandas.filter(b => (b.fc === 500 || b.fc === 1000) && b.rt).map(b => b.rt);
    const rt = meio.length ? meio.reduce((a, b) => a + b) / meio.length : geral.rt;
    const c50 = clareza(ir, taxa, direto, 50), c80 = clareza(ir, taxa, direto, 80);
    // relação sinal/ruído da medição: o quanto o eco ficou acima do ruído
    const snr = -geral.ruidoDb;
    const conf = snr > 45 ? 'boa' : snr > 30 ? 'razoável' : 'fraca';
    return {
      ir, taxa, direto, rt, edt: geral.edt, metodo: geral.metodo, bandas, c50, c80, snr, confianca: conf,
      perfil: rt ? perfil(rt) : null, reflexoes: reflexoes(ir, taxa, direto), curva: geral.db, nivel: 20 * Math.log10(picoBruto + 1e-12),
      volume: null
    };
  }
  // com as medidas do cômodo: volume e "a fórmula de Sabine ao contrário" (quanto o cômodo absorve)
  function absorcao(rt, comp, larg, alt) {
    const V = comp * larg * alt, S = 2 * (comp * larg + comp * alt + larg * alt);
    return { volume: V, area: S, alfa: rt ? Math.min(1, 0.161 * V / (rt * S)) : null };
  }
  // WAV de 32 bits float (pra exportar a resposta ao impulso e usar como reverb em qualquer programa)
  function wav(amostras, taxa) {
    const n = amostras.length, b = new ArrayBuffer(44 + n * 4), d = new DataView(b), s = (o, t) => { for (let i = 0; i < t.length; i++) d.setUint8(o + i, t.charCodeAt(i)); };
    s(0, 'RIFF'); d.setUint32(4, 36 + n * 4, true); s(8, 'WAVE'); s(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 3, true); d.setUint16(22, 1, true);
    d.setUint32(24, taxa, true); d.setUint32(28, taxa * 4, true); d.setUint16(32, 4, true); d.setUint16(34, 32, true); s(36, 'data'); d.setUint32(40, n * 4, true);
    for (let i = 0; i < n; i++) d.setFloat32(44 + i * 4, amostras[i], true);
    return b;
  }
  // a cauda da resposta ao impulso pronta pra virar reverb: corta no ruído e faz fade no fim
  function irParaReverb(r) {
    const { ir, taxa, direto, curva } = r;
    let fim = direto + curva.length; fim = Math.min(ir.length, fim + Math.round(0.05 * taxa));
    const out = new Float32Array(fim - direto), f = Math.round(0.1 * taxa);
    for (let i = 0; i < out.length; i++) out[i] = ir[direto + i] * (i > out.length - f ? (out.length - i) / f : 1);
    return out;
  }
  return { PADRAO, SOM, varredura, inverso, respostaImpulso, analisa, absorcao, wav, irParaReverb, convolve, passaBanda, perfil, BANDAS };
})();
if (typeof module !== 'undefined') module.exports = ACUSTICA;
