# Controle_Lucro

**BetControl** — sistema web de controle de apostas esportivas.

Sistema web completo para lançar, acompanhar e auditar suas apostas esportivas.
Multi-usuário (cada pessoa vê **somente** os próprios dados), com dashboard de
lucro/prejuízo, saldo e lucro por casa de apostas, jogos do dia, oportunidades
com valor esperado, bilhetes sugeridos e um **ticker de resultados ao vivo**
passando da direita para a esquerda na parte inferior da tela.

---

## ✨ Funcionalidades

### Gestão de apostas
- **Apostas simples e múltiplas (bilhetes)** com cálculo automático da odd total
- Campos: evento, liga, mercado, seleção, linha, casa, stake, odd, probabilidade,
  retorno previsto, lucro previsto e observações
- **Probabilidade de acerto** calculada por um modelo de Poisson calibrado nas
  estatísticas do confronto + probabilidade implícita das odds (com remoção da
  margem da casa), ou informada manualmente
- **Odd justa, valor esperado (EV)** e **stake sugerida pelo critério de Kelly**
  fracionado (com teto configurável de % da banca)
- Fechamento **manual** (Ganhou / Perdeu / Anular / Cashout / Reabrir) ou
  **automático** a partir do resultado real da partida

### Dashboard
- Lucro líquido, ROI, total investido, total retornado, taxa de acerto, odd média,
  sequência de resultados e maior ganho
- Gráfico de **evolução do lucro acumulado** e gráfico de **lucro por casa**
- Visão macro por casa: saldo, depósitos, stake, retorno, lucro e ROI
- Desempenho por **mercado**, por **liga** e por **mês**
- Filtro por período (7/30/90 dias, ano ou tudo)

### Casas de apostas
- **32 casas pré-cadastradas** do mercado brasileiro (Betano, bet365, Betfair,
  Sportingbet, Betnacional, Superbet, KTO, Novibet, Pixbet, Estrela Bet, Betsson,
  Stake, VBet, Betway, 1xBet, Pinnacle, BetMGM, Betboom, Bateu Bet, Esportes da
  Sorte…) com **ícone colorido ao lado do nome** (monograma na cor da marca)
- Cadastre casas próprias com nome, cor, sigla e logo (URL)
- Controle de **depósitos, saques e bônus** por casa, com saldo atualizado:

  ```
  saldo na casa = depósitos + bônus − saques − stakes + retornos
  ```

### Jogos do dia
- Lista de **todos os jogos de futebol do dia** com horário, liga, times e odds
- **Melhores oportunidades**: entradas com EV positivo, ordenadas por valor esperado
- **Bilhetes sugeridos**: combinações geradas pelo modelo (Conservador,
  Equilibrado, Arrojado, Odd alta) com odd total, probabilidade combinada e EV
- Um clique para **lançar a aposta** a partir de qualquer jogo, oportunidade ou bilhete

### Ticker ao vivo
- Barra fixa na parte inferior com **resultados em tempo real**, animada da
  direita para a esquerda, priorizando jogos ao vivo e, em seguida, os resultados
  finais do dia
- Atualização automática via **Server-Sent Events (SSE)**, com polling de
  segurança a cada 90 s

### Conta e segurança
- Cadastro e login por **e-mail + senha** (senha com hash bcrypt, custo 10)
- Sessão JWT (30 dias) enviada como cookie `httpOnly` **e** como token Bearer
  (o token no `localStorage` garante o funcionamento dentro de iframes de preview)
- **Isolamento total de dados**: todas as consultas são filtradas por `user_id`;
  editar/excluir apostas de outro usuário retorna 404
- Rate limit no login (60 tentativas / 15 min)
- Exportação das apostas em **CSV**

---

## 🚀 Como rodar

### Local (Node 18+)

```bash
git clone <seu-repositorio> betcontrol
cd betcontrol
npm install
cp .env.example .env         # opcional: ajuste JWT_SECRET etc.
npm start                    # http://localhost:3000
```

O banco SQLite é criado automaticamente em `./data/betcontrol.db`.

### Docker

```bash
docker compose up -d --build     # http://localhost:3000
```

### Publicar na internet (link permanente)

| Plataforma | Como fazer |
|---|---|
| **Render** | O repositório já tem `render.yaml` com disco persistente de 1 GB. Em *New → Blueprint*, aponte para o repositório. |
| **Railway** | *New Project → Deploy from GitHub*. Monte um volume em `/app/data` e defina `DATA_DIR=/app/data`. |
| **VPS (Ubuntu)** | `docker compose up -d` + Nginx com proxy para a porta 3000. |
| **Fly.io / Koyeb** | Use o `Dockerfile` e monte um volume em `/app/data`. |

> Em produção defina sempre `JWT_SECRET` (gere com `openssl rand -hex 48`) e
> garanta que `DATA_DIR` aponte para um **disco persistente** — é lá que ficam o
> banco SQLite e o segredo de sessão.

---

## ⚽ De onde vêm os dados esportivos

O sistema usa uma **cadeia de provedores com fallback automático**. A ordem
padrão é:

```
Sofascore  →  ESPN  →  API-Football  →  football-data.org  →  Demonstração
```

| Provedor | Chave | Observações |
|---|---|---|
| **Sofascore** | não | Bloqueia (HTTP 403) requisições vindas de IPs de datacenter. Funciona em IPs residenciais ou via `SOFASCORE_PROXY_URL`. |
| **ESPN** | não | API pública com placares ao vivo e odds reais (moneyline 1X2 e Over/Under). **Requisições devem ser feitas sem headers de navegador** — o provedor já faz isso. |
| **API-Football** | sim | Plano gratuito de 100 req/dia. A chave pode ser colada em *Configurações* ou em `.env`. |
| **football-data.org** | sim | Plano gratuito de 10 req/min. |
| **Demonstração** | — | Gera uma grade de jogos plausível quando todos os provedores falham. A interface sinaliza claramente quando os dados são de demonstração. |

Se um provedor falha, ele entra em **quarentena por 5 minutos** (para não
atrasar as próximas respostas) e o próximo da cadeia é usado. Quando o servidor
está bloqueado, o **navegador também tenta buscar os dados direto da ESPN** e,
se conseguir, a interface passa a mostrar dados reais.

---

## 🔧 Variáveis de ambiente

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `3000` | Porta HTTP |
| `DATA_DIR` | `./data` | Pasta do banco e do segredo de sessão |
| `JWT_SECRET` | gerado | Segredo das sessões |
| `FOOTBALL_PROVIDER` | `sofascore,espn,apifootball,footballdata,demo` | Ordem dos provedores |
| `API_FOOTBALL_KEY` | — | Chave da API-Football |
| `FOOTBALL_DATA_KEY` | — | Chave da football-data.org |
| `SOFASCORE_PROXY_URL` | — | Proxy com `{url}` para o Sofascore |
| `CACHE_LIVE` | `45000` | Cache dos jogos ao vivo (ms) |
| `AUTO_SETTLE_INTERVAL` | `60000` | Intervalo do fechamento automático (ms) |
| `PROVIDER_COOLDOWN_MS` | `300000` | Quarentena de provedores que falharam |

---

## 🧠 Como o cálculo de probabilidade funciona

1. As odds do mercado são convertidas em probabilidades e a **margem da casa é
   removida** (normalização proporcional).
2. Um modelo de **Poisson bivariado** estima os gols esperados (λ) do mandante e
   do visitante. Quando há estatísticas disponíveis, os λ vêm de forças de
   ataque/defesa com **xG** (ou gols pró/contra) e regressão à média; sem
   estatísticas, os λ são ajustados sobre as próprias odds do mercado.
3. Com os λ, derivamos **todos** os mercados: 1X2, dupla chance, Over/Under de
   0.5 a 5.5, ambas marcam etc.
4. O resultado final é uma **combinação ponderada** do modelo com o mercado — o
   peso do modelo só é alto quando há estatísticas reais por trás dele.
5. A partir da probabilidade calculamos **odd justa**, **EV** e a **stake de
   Kelly** sugerida.

---

## 📡 API (resumo)

| Método | Rota | Descrição |
|---|---|---|
| POST | `/api/auth/register` | Criar conta |
| POST | `/api/auth/login` | Entrar |
| GET | `/api/auth/me` | Dados da sessão |
| GET/POST | `/api/bets` | Listar / criar apostas |
| PATCH/DELETE | `/api/bets/:id` | Editar / excluir |
| POST | `/api/bets/:id/settle` | Fechar (won/lost/void/cashout/pending) |
| POST | `/api/bets/probability` | Calcular probabilidade de uma seleção |
| GET/POST | `/api/bookmakers` | Casas de apostas |
| GET/POST | `/api/transactions` | Depósitos / saques / bônus |
| GET | `/api/stats/dashboard` | Todos os números do dashboard |
| GET | `/api/live?date=YYYY-MM-DD` | Jogos, oportunidades, bilhetes e ticker |
| GET | `/api/stream` | SSE com atualizações em tempo real |

---

## 🧪 Testes

```bash
node scripts/check-syntax.js   # verifica a sintaxe de todos os arquivos
node scripts/smoke.js          # sobe a página em jsdom e valida o fluxo completo
```

> Requer o servidor rodando em `localhost:3000` para o teste de fumaça.

---

## 📁 Estrutura

```
server.js                  # servidor Express + SSE + worker
src/
  config.js                # variáveis de ambiente
  db.js                    # schema SQLite e seed das casas
  auth.js                  # bcrypt, JWT e middleware de autenticação
  worker.js                # fechamento automático + broadcast ao vivo
  hub.js                   # hub de eventos (SSE por usuário)
  routes/                  # auth, bets, bookmakers, transactions, stats, live, settings
  services/
    probability.js         # Poisson, remoção de margem, Kelly, EV
    settle.js              # fechamento por placar (1X2, Over/Under, BTTS, handicaps)
    opportunities.js       # value bets e bilhetes sugeridos
  providers/               # sofascore, espn, apifootball, footballdata, demo
public/
  index.html  app.js  styles.css
```

---

## ⚠️ Aviso

Ferramenta de **controle e gestão** de apostas. Aposte com responsabilidade e
apenas em casas autorizadas (verifique a lista oficial da SPA/MF). O modelo
estatístico é uma estimativa, não uma garantia de resultado. Jogo responsável:
maiores de 18 anos.
