# Guia de Configuração da Integração Oficial Asaas v3

Este documento orienta o passo a passo para conectar o **Nova Tickets** à **API v3 do Asaas**, com suporte a pagamentos via **Pix**, **Cartão de Crédito**, **Cartão de Débito**, **Split Automático de Pagamentos** e confirmação via **Webhooks**.

---

## 1. Variáveis de Ambiente no Supabase (Secrets)

Para que as Edge Functions se comuniquem com o Asaas com segurança, defina as variáveis no Supabase usando o Supabase CLI:

```bash
# Se ainda não estiver logado no Supabase CLI:
supabase login
supabase link --project-ref ohezenjztmxphjwyiotw

# Defina as variáveis de ambiente com os dados da sua conta Asaas:
supabase secrets set ASAAS_API_KEY="$aact_YTU5YTE0M2M6N2Z..." \
                     ASAAS_ENVIRONMENT="sandbox" \
                     ASAAS_WEBHOOK_TOKEN="seu_token_secreto_webhook_aqui"
```

> **Dica**: Para ambiente de produção, altere `ASAAS_ENVIRONMENT="production"`.

### Onde obter as chaves no Asaas:
1. Acesse sua conta em [sandbox.asaas.com](https://sandbox.asaas.com) ou [asaas.com](https://www.asaas.com).
2. No menu lateral, acesse **Minha Conta** > **Integrações**.
3. Em **Chaves de API**, clique em **Gerar Chave de API** e copie o valor para `ASAAS_API_KEY`.
4. Em **Webhooks**, crie uma chave secreta no campo **Token de Autenticação** e defina como `ASAAS_WEBHOOK_TOKEN`.

---

## 2. Deploy das Edge Functions

Com o Supabase CLI instalado e vinculado ao projeto:

```bash
# 1. Edge function de processamento de pagamentos (Pix, Cartão e Split):
supabase functions deploy process-payment --no-verify-jwt

# 2. Edge function de recebimento de webhooks do Asaas:
supabase functions deploy payment-webhook --no-verify-jwt
```

---

## 3. Configuração do Webhook no Painel do Asaas

1. No painel do Asaas, acesse **Minha Conta** > **Integrações** > **Webhooks**.
2. Clique em **Configurar Webhook** para Cobranças.
3. Preencha os campos:
   - **URL do Webhook**:  
     `https://ohezenjztmxphjwyiotw.supabase.co/functions/v1/payment-webhook`
   - **Versão da API**: `v3`
   - **Token de Autenticação**: O mesmo valor inserido em `ASAAS_WEBHOOK_TOKEN`
   - **Situação**: `Ativo`
   - **Eventos Selecionados**:
     - `PAYMENT_RECEIVED` (Pagamento recebido)
     - `PAYMENT_CONFIRMED` (Pagamento confirmado)
4. Clique em **Salvar**.
5. Teste o envio de um webhook de teste diretamente pelo painel do Asaas.

---

## 4. Regras de Split de Pagamento por Produtor

O Nova Tickets divide automaticamente cada venda de ingressos:
- `platform_fee_amount`: 8% reservado à conta principal/administrativa da plataforma.
- `organizer_amount`: 92% repassado ao produtor; essa é a parcela disponível para saque.

### Como o organizador configura o Split:
1. O produtor acessa `/dashboard` > **Configurações Financeiras**.
2. No campo **ID da Carteira no Gateway (Wallet ID / Split)**, insere o identificador da sua conta Asaas (ex: `rec_...` ou `c839f...`).
3. Quando este campo estiver preenchido, a Edge Function `process-payment` enviará a regra de Split de 92%:
   ```json
   {
     "split": [
       {
         "walletId": "organizer_wallet_id",
         "fixedValue": 184.00
       }
     ]
   }
   ```
4. Em uma venda de R$ 200,00, o Asaas repassará R$ 184,00 para a carteira do produtor. Os R$ 16,00 restantes não entram na carteira do produtor e ficam na conta principal da plataforma.

> Após atualizar uma instalação existente, execute novamente a definição da função `public.reserve_tickets` da seção 4 do arquivo `supabase_schema.sql` no SQL Editor do Supabase. Novos pedidos terão a divisão de 92%/8%; pedidos já criados mantêm os valores gravados anteriormente.

---

## 5. Modo Fallback (Sandbox Local)

Caso o projeto seja executado localmente sem as chaves do Asaas configuradas no servidor:
- O frontend detecta a indisponibilidade ou simulação e utiliza o **Modo Fallback Seguro**:
  - Valida o cartão com algoritmo de Luhn e validações de validade/CVV.
  - Se o nome impresso for **RECUSADO**, simula recusa por saldo insuficiente.
  - Se for aprovado, chama a RPC `confirm_order_payment` no Supabase para emitir os ingressos com HMAC-SHA256 e QR Codes funcionais.
  - No Pix, gera um código Pix Copia e Cola funcional de teste e permite simulação de confirmação com 1 clique.
