<p align="center"><img src="icone.png" width="96"></p>

# Sonar

O celular vira um sonar de cômodo. Ele toca um chiado de 5 segundos, escuta o que volta e te conta:

- **quanto o cômodo ecoa** (o RT60, o tempo que o som leva pra cair 60 dB), traduzido pra gente: "quarto aconchegante", "banheiro", "capela"...
- **se a voz fica clara** ou embolada (C50);
- **grave, médio e agudo**: qual faixa ecoa mais e o que fazer (tapete, cortina, estante);
- **os ecos fortes** e a que distância está cada superfície;
- **o tamanho do cômodo**, medindo parede por parede do meio da sala, com planta baixa;
- e deixa **ouvir uma palma ou uma musiquinha "como se fosse aqui"**.

Cada medida pode ser salva e exportada como `.wav`: é a resposta ao impulso do cômodo, que qualquer reverb por convolução (inclusive a Orquestra Viva) usa pra fazer a música soar como se estivesse ali.

## Como funciona

1. **Varredura exponencial** (método de Farina): um seno que sobe de 60 Hz a 20 kHz.
2. O app grava o microfone **cru** (`AudioSource.UNPROCESSED`, sem cancelamento de eco nem ganho automático).
3. A gravação é convolvida com o **filtro inverso** da varredura e sobra a **resposta ao impulso**. O maior pico é o som direto, o que já descarta o atraso do Android.
4. **Curva de Schroeder** com corte no ruído de fundo e retas T30/T20 dão o RT60, também por oitava (125 Hz a 8 kHz).
5. Picos isolados no envelope são as reflexões: `distância = atraso × 343 / 2`.

Toda a matemática fica em [`app/src/main/assets/acustica.js`](app/src/main/assets/acustica.js) e é testada com cômodos de mentira (RT60 e ecos conhecidos, alto-falante sem grave, atraso e ruído):

```
node testes/sala-sintetica.js          # cômodo silencioso
node testes/sala-sintetica.js 0.01     # com ventilador ligado
```

## Estrutura

- `app/src/main/assets/`: as telas (HTML/CSS/JS puro) e a matemática. Abrindo `index.html` num navegador com https, funciona também pelo Web Audio, pra testar.
- `app/src/main/java/com/caio/sonar/MainActivity.kt`: WebView, toca o chiado e grava o microfone cru, salva os `.wav` em Downloads/Sonar.
- `versao.json`: a versão. Subiu o número e deu push, o GitHub Actions testa, compila e publica o APK nas Releases.

## Dicas pra medir bem

- Silêncio: ventilador, ar e música desligados.
- Celular longe do corpo (o corpo absorve som).
- Fone desconectado: o chiado precisa sair do alto-falante.
- Celular tem pouco grave: o número de 125 Hz é o menos confiável.

## Modo morcego

O celular solta cliques agudos (19,5 a 22,5 kHz) a cada 100 ms e escuta o eco, como um morcego. Junto com o sensor de rotação, desenha um mapa visto de cima das paredes e móveis grandes em volta, até uns 6 m. Funciona no escuro.
