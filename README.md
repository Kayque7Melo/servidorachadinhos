# Servidor Achadinhos

Integração para uma conta vendedora do Mercado Livre Brasil. A loja consome apenas o catálogo normalizado. Tokens OAuth e dados de sincronização ficam no Vercel Blob privado. Nenhum pagamento, dado de comprador ou pedido passa por este serviço.

## Configuração

1. No [DevCenter](https://developers.mercadolivre.com.br/), cadastre a URL de redirecionamento `https://servidorachadinhos.vercel.app/api/callback`, habilite PKCE S256 e leitura de anúncios. Para o tópico `items`, use `https://servidorachadinhos.vercel.app/api/webhook`.
2. Na Vercel, configure em Production `MELI_CLIENT_ID` e `MELI_CLIENT_SECRET` como variáveis protegidas e refaça o deploy. Mantenha o Blob privado vinculado, as variáveis automáticas do sistema habilitadas e a chave aleatória `BRIDGE_KEY` somente nos dois servidores.
3. No projeto local da loja, rode `npm run conectar`. Abra o link retornado e autorize a conta. Uma nova autorização substitui a conta conectada. O token é renovado sob demanda.
4. Verifique `GET /api/health`. O campo configured indica configuração do ambiente, sem testar o consentimento. Apenas `GET /api/products` autenticado confirma o catálogo.

## Uso

O servidor da loja envia Authorization Bearer com a chave interna em `POST /api/connect` e `GET /api/products`. A consulta aceita `?q=termo`. Os preços são inteiros em centavos. Apenas itens ativos em BRL com imagem do domínio permitido são exibidos.

Eventos são validados por tópico, aplicativo, vendedor e recurso. O webhook confirma o evento e consulta a API em segundo plano. O conteúdo da notificação nunca define o preço. Na leitura, um catálogo com mais de cinco minutos é reconstruído. A atualização completa é indicada para catálogos pequenos, limitada pela duração da função e pelo tamanho da resposta na Vercel. Para alto volume, paginar a saída e separar a importação em lotes persistentes.

Execute `npm ci` e `npm test`. Os testes usam respostas simuladas. Consulte a [autorização oficial](https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao), a [busca por vendedor](https://developers.mercadolivre.com.br/itens-e-buscas) e as [notificações](https://developers.mercadolivre.com.br/pt_br/desenvolvimento-in-house).
