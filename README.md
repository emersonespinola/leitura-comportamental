# Leitura comportamental (v0.1)

App web para celular que lê, ao vivo, câmera e microfone e grava **somente descrições estruturadas** por pessoa e por segundo. Nenhuma imagem e nenhum som são gravados. Toda a análise roda no próprio aparelho (MediaPipe embutido na pasta `lib/` e `models/`); depois do primeiro carregamento, funciona sem internet.

## Publicação

- Endereço: https://leitura-comportamental.emersonespinola.workers.dev/ (depois de ligar o Worker).
- Os arquivos do app ficam em `public/`, sem etapa de compilação.
- O Worker `leitura-comportamental` do Cloudflare fica ligado a este repositório (Settings → Builds). Cada envio para o ramo `main` é publicado sozinho com `npx wrangler deploy`.
- Toda versão nova muda o número da versão em `public/sw.js` (constante `C`) e em `public/index.html` (rodapé de Ajustes), para os aparelhos receberem a atualização.
- Teste no computador: `python3 -m http.server 8080` dentro de `public/` e abra http://localhost:8080.

O navegador só libera a câmera em endereço **https://**, por isso o app precisa estar publicado.

No celular, use “Adicionar à tela inicial” para abrir como app. Funciona no Chrome (Android) e no Safari (iPhone, iOS 16.4 ou mais novo).

## Uso

1. Primeiro acesso: consentimento dos responsáveis (fica registrado com data e hora).
2. Aba **Pessoas**: cadastre cada pessoa com um código anônimo (ex.: `P-7K2M`), tipo e observação sem nome.
3. Aba **Ao vivo**: escolha local e atividade, toque em **Iniciar sessão**. Cada pessoa na cena vira uma faixa (F1, F2…). Ligue cada faixa ao código da pessoa. Com uma pessoa cadastrada e uma na cena, isso é automático.
4. Durante a sessão, marque **Crise** (início e fim, intensidade 1-5 e sinais), **Sinais de agitação**, **Calma**, **Intervenção** e observações. Esses rótulos são o que o modelo de predição vai aprender a antecipar.
5. Aba **Dados**: exporte cada sessão em JSON (completo) ou CSV, compartilhe ou apague.

## O que é gravado (esquema v1)

Cada leitura categórica vem como `{ "v": valor, "c": confiança 0-1 }`. Se `c < 0,5`, vira `{ "v": "incerto", "e": estimativa, "c": ... }`.

| Tabela | Frequência | Conteúdo |
|---|---|---|
| `leituras` | 1 por pessoa por segundo | `pessoa`, `faixa`, `ts` (ms e fuso), `qualidade` da leitura e motivos; `corpo` (postura, apoio, tronco, cabeça, braço/antebraço/mão/perna/pé de cada lado: posição e movimento, gesto combinado, agitação); `rosto` (orientação, olhos: abertura e olhar, sobrancelhas, boca, lábios, bochechas, nariz, mandíbula, padrão de expressão); `voz` (se está falando, tipo, intensidade, dB, tom, ritmo); `medidas` (ângulos, velocidades, frequências de oscilação em Hz, piscadas/min, índice de agitação 0-1); `blendshapes` (52 intensidades faciais médias do segundo, para treino do modelo) |
| `eventos` | quando acontece | mudança de estado de qualquer campo (de → para, com ms); micro-expressões (pico facial de 40 a 500 ms, região, intensidade, duração); mudança de local/atividade |
| `ambiente` | 1 por segundo | luz, ruído de fundo, som (dB médio/máximo, tom, ritmo, tipo: silêncio, fala, grito, choro, vocalização), a quem a voz foi atribuída, nº de pessoas, objetos visíveis (tv, celular, cadeira…), local, atividade, qualidade da cena |
| `rotulos` | toque do cuidador | início/fim de crise com duração, agitação, calma, intervenção (tipo), observação; pessoa, intensidade e sinais |
| `sessoes`, `participantes` | — | metadados, códigos anônimos, calibração |

Exemplo (resumido) de uma leitura:

```json
{"pessoa":"P-7K2M","faixa":"F1","ts":"2026-11-16T10:03:54.199-03:00",
 "qualidade":{"v":"boa","c":0.9,"motivos":[]},
 "corpo":{"postura":{"v":"sentada","c":0.82},"apoio":{"v":"cadeira","c":0.71},
   "braco_dir":{"posicao":{"v":"levantado","c":0.93},"movimento":{"v":"balançando","c":0.77}},
   "mao_esq":{"posicao":{"v":"sobre a perna","c":0.88},"movimento":{"v":"parado","c":0.9}},
   "agitacao":{"v":"moderado","c":0.8}},
 "rosto":{"expressao":{"v":"sorriso","c":0.86},"olhos":{"abertura":{"v":"abertos","c":0.9}}},
 "voz":{"falando":{"v":"sim","c":0.72},"intensidade":{"v":"voz alta","c":0.75},"db":74.2,"tom_hz":310}}
```

## Limites desta versão

- **Atribuição de voz** usa a boca que mais se mexe enquanto há som. Com rosto fora da imagem, fica “não sabido”.
- **dB** do celular é relativo. Calibre em Ajustes comparando com um decibelímetro.
- **Expressões** são padrões de movimento facial (sorriso, tensão, choro…), não diagnóstico de emoção.
- **Identidade** entre sessões depende de o cuidador ligar a faixa ao código. Não há reconhecimento facial, de propósito.
- Celulares mais antigos processam menos quadros por segundo; o campo `quadros` em cada leitura mostra quantos foram analisados naquele segundo.

## Arquivos

`public/index.html` (tela), `js/motor.js` (laço de leitura, rastreio, resumo por segundo), `js/corpo.js`, `js/rosto.js`, `js/audio.js` + `js/audio-worklet.js`, `js/store.js` (IndexedDB), `sw.js` (offline). MediaPipe Tasks Vision 1.4.0 (licença Apache 2.0 em `lib/`).
