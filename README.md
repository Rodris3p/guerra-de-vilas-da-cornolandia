# 🌽 Guerra de Vilas da Cornolândia

Jogo de estratégia original para celular, em português, para Dabrucs, ritter, coxinha, vini, varinat e tutu.

## Teste local

Abra `web/index.html` em um servidor HTTP (por exemplo, `python3 -m http.server 8000 --directory web`). Escolha um nome e toque em **Explorar modo demonstração**. O progresso local não é sincronizado nem utilizado no multiplayer.

## Ativar multiplayer no Supabase

1. Crie um projeto Supabase (plano gratuito, se disponível).
2. No SQL Editor, execute `sql/001_game.sql`. Cria as seis vilas, as tabelas, as funções transacionais, as regras RLS e o Realtime.
3. Em Authentication → Providers/Sign In, desative a opção de cadastro público. Em Authentication → Users, crie manualmente seis usuários, marque a confirmação automática do e-mail e use senhas iniciais fortes e distintas. Os e-mails são aliases reservados do jogo:
   - dabrucs@cornolandia.example
   - ritter@cornolandia.example
   - coxinha@cornolandia.example
   - vini@cornolandia.example
   - varinat@cornolandia.example
   - tutu@cornolandia.example
4. Execute `sql/002_link_accounts.sql`. Confirme que aparecem os seis nomes. O vínculo é feito pelo UUID do usuário, não por um nome informado ao navegador.
5. Em Settings/API, copie a URL do projeto e a chave publicável (ou a chave anon legada) para `web/config.js`. **Nunca** use uma secret key, service_role, token administrativo ou senha nesse arquivo. A chave pública é apropriada para o cliente graças às políticas RLS.
6. Entregue as senhas iniciais de forma individual e privada aos jogadores. Cada jogador pode trocar sua senha no aplicativo. Os e-mails fictícios não recebem mensagens; para recuperação de senha, o administrador deve usar o painel. Não publique senhas.

## GitHub Pages e APK

- Envie esta pasta inteira (inclusive a pasta oculta `.github`) para um repositório público vazio, na branch `main`.
- Em Settings → Pages → Build and deployment, selecione **GitHub Actions**.
- Em Actions, execute **Publicar jogo e compilar APK** (ou faça um push para main). O job pages publica a pasta web, e o job apk compila a versão Android.
- O arquivo **Guerra-de-Vilas-da-Cornolandia.apk** aparece em Artifacts da execução bem-sucedida e na release de teste `teste`.
- A versão Android empacota os arquivos web usando WebView com origem HTTPS local. Ela precisa de internet para o multiplayer online; o modo demo funciona sem internet.
- O APK da automação usa assinatura debug, indicada para testes entre amigos. Para distribuição estável e atualizações sem reinstalação, configure uma chave de assinatura de release persistente. Não publique essa chave.

## Regras de jogo e segurança

- Cada jogador começa com 200 ouro, 0 troféus e nível 1 em tudo.
- A mina acumula em minutos completos até 12h, ouro entra no saldo ao coletar.
- Melhoria custa nível atual × 100, ataque custa 30, força aleatória entre 0,8 e 1,2. Estrelas e saque seguem o enunciado. Frações de ouro roubado são arredondadas para baixo.
- A identidade do atacante é obtida de auth.uid(). Tabelas não aceitam gravações diretas via anon/authenticated. Funções reservam bloqueios por ordem de nome para evitar duplicação de ouro ou disputas simultâneas.
- O ouro armazenado na mina não pode ser roubado até ser coletado.
- Todas as seis vilas e as últimas 100 batalhas são visíveis pelos seis membros. Não há cadastro ou acesso anônimo ao banco.
- Realtime atualiza as telas; consulta periódica a cada 10 segundos cobre reconexões.
- O modo local é uma demonstração separada; ele não permite enviar pontuação para o servidor.

## Testes

`node tests/rules.cjs` testa fórmulas e limites no cliente.
`node tests/smoke.cjs` testa a navegação no Chromium com Playwright instalado. Opcionalmente defina CHROMIUM_PATH.
Depois de configurar o Supabase, teste as seis contas, ataque simultâneo, tentativa de update direto com a chave pública e reatividade em dois celulares. A migração SQL precisa ser executada no projeto real antes de declarar o multiplayer operacional.

