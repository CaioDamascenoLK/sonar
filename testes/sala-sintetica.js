// Teste da matemática do Sonar com um "quarto de mentira": monto uma resposta ao impulso com
// reverberação e ecos conhecidos, simulo o celular tocando a varredura e gravando (com atraso,
// alto-falante fraco no grave e ruído de fundo) e confiro se a análise acha os números certos.
// Uso: node testes/sala-sintetica.js
const A = require('../app/src/main/assets/acustica.js');
const assert = require('assert');
function rng(s) { return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function salaFalsa(rt, ecos, taxa, semente) {
  const r = rng(semente), n = Math.round(Math.min(3, rt * 1.4) * taxa), ir = new Float32Array(n);
  ir[0] = 1;
  for (const [d, g] of ecos) ir[Math.round(2 * d / A.SOM * taxa)] += g;
  const ini = Math.round(0.004 * taxa);
  for (let i = ini; i < n; i++) { const t = i / taxa; ir[i] += (r() * 2 - 1) * 0.12 * Math.exp(-6.908 * t / rt) * Math.min(1, (i - ini) / (0.02 * taxa)); }
  return ir;
}
function gravaNoCelular(ir, o, semente) {
  const r = rng(semente), x = A.varredura(o), taxa = o.taxa;
  const sinal = new Float32Array(Math.round((o.antes + o.duracao + o.depois) * taxa));
  sinal.set(x, Math.round(o.antes * taxa));
  // alto-falante de celular: quase sem grave (passa-alta em ~300 Hz)
  let y = 0, xa = 0; const a = Math.exp(-2 * Math.PI * 300 / taxa);
  for (let i = 0; i < sinal.length; i++) { const v = a * (y + sinal[i] - xa); xa = sinal[i]; y = v; sinal[i] = v; }
  const rec = A.convolve(sinal, ir), latencia = Math.round(0.083 * taxa), out = new Float32Array(sinal.length + latencia);
  for (let i = 0; i < out.length; i++) out[i] = (i >= latencia && i - latencia < rec.length ? rec[i - latencia] * 0.3 : 0) + (r() * 2 - 1) * RUIDO;
  return out;
}
const o = A.PADRAO;
const RUIDO = +(process.argv[2] || 0.0003); // ruído de fundo da gravação (0.01 = cômodo com ventilador)
let ok = true;
for (const [rt, ecos, sem] of [[0.35, [[0.6, 0.5], [1.4, 0.35], [2.3, 0.25]], 1], [0.8, [[1.1, 0.45], [2.6, 0.3]], 2], [1.6, [[0.9, 0.5], [3.2, 0.3], [4.1, 0.25]], 3]]) {
  const t0 = Date.now(), res = A.analisa(gravaNoCelular(salaFalsa(rt, ecos, o.taxa, sem), o, sem + 10), o);
  const erro = Math.abs(res.rt - rt) / rt;
  console.log(`sala RT ${rt}s -> medido ${res.rt.toFixed(3)}s (${res.metodo}, erro ${(erro * 100).toFixed(1)}%), "${res.perfil.nome}", snr ${res.snr.toFixed(0)} dB, C50 ${res.c50.toFixed(1)} dB, ${Date.now() - t0} ms`);
  console.log('   bandas:', res.bandas.map(b => b.fc + ':' + (b.rt ? b.rt.toFixed(2) : '-')).join(' '));
  console.log('   ecos:', res.reflexoes.map(x => x.distancia.toFixed(2) + 'm(' + x.forca.toFixed(0) + 'dB)').join(' '), ' esperado:', ecos.map(e => e[0]).join(' '));
  if (erro > 0.12) { ok = false; console.log('   ❌ RT longe demais'); }
  for (const [d] of ecos) if (!res.reflexoes.some(x => Math.abs(x.distancia - d) < 0.05)) { ok = false; console.log('   ❌ não achou o eco a', d, 'm'); }
}
assert(ok, 'a análise errou');
console.log('tudo certo');
