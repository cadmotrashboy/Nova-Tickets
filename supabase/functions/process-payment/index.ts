// =============================================================================
// EDGE FUNCTION: process-payment
// Descrição: Integração Oficial com API v3 do Asaas (Pix, Cartão de Crédito e Débito + Split)
// =============================================================================

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

serve(async (req: Request) => {
  // 1. Tratamento de preflight CORS
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const asaasApiKey = Deno.env.get('ASAAS_API_KEY') ?? '';
    const asaasEnv = Deno.env.get('ASAAS_ENVIRONMENT')?.toLowerCase() ?? 'sandbox';
    
    // Define a URL base do Asaas conforme o ambiente
    const asaasApiUrl = asaasEnv === 'production'
      ? 'https://api.asaas.com/v3'
      : 'https://sandbox.asaas.com/api/v3';

    if (!supabaseUrl || !supabaseServiceKey) {
      throw new Error('Configurações internas do Supabase ausentes no servidor.');
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const body = await req.json();

    const {
      order_id,
      payment_method, // 'pix' | 'credit_card' | 'debit_card'
      installments = 1,
      card_data,
      holder_info,
      attendees,
    } = body;

    if (!order_id || !payment_method) {
      return new Response(
        JSON.stringify({ success: false, error: 'Parâmetros order_id e payment_method são obrigatórios.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // 2. Busca dados do Pedido e do Evento no Supabase
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('*, events (*)')
      .eq('id', order_id)
      .single();

    if (orderError || !order) {
      return new Response(
        JSON.stringify({ success: false, error: 'Pedido não localizado no banco de dados.' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (order.status === 'paid') {
      return new Response(
        JSON.stringify({ success: true, message: 'Este pedido já se encontra pago.' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (order.status === 'expired') {
      return new Response(
        JSON.stringify({ success: false, error: 'O prazo de 10 minutos para pagar este pedido expirou.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Identifica o IP do cliente para o antifraude do gateway
    const remoteIp = req.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
      req.headers.get('cf-connecting-ip') ||
      '127.0.0.1';

    // Determina o primeiro participante pagador
    const firstAttendee = attendees?.[0]?.attendees?.[0] || {
      name: 'Comprador Nova Tickets',
      cpf: '00000000000',
      email: 'comprador@novatickets.com',
    };

    const payerName = (holder_info?.name || card_data?.holder_name || firstAttendee.name).trim();
    const payerCpf = (holder_info?.cpf_cnpj || card_data?.cpf_cnpj || firstAttendee.cpf).replace(/\D/g, '');
    const payerEmail = (holder_info?.email || firstAttendee.email).trim();
    const payerPhone = (holder_info?.phone || '').replace(/\D/g, '');
    const postalCode = (holder_info?.postal_code || '').replace(/\D/g, '');
    const addressNumber = (holder_info?.address_number || '').trim();

    // 3. Fallback Sandbox Local se a API Key do Asaas não estiver configurada no Vault
    if (!asaasApiKey) {
      console.warn('ASAAS_API_KEY não configurada. Executando emulação Sandbox local.');

      if (payment_method === 'pix') {
        const dummyCopyPaste = `00020126580014br.gov.bcb.pix0136${order.id}5204000053039865405${Number(order.total_amount).toFixed(2)}5802BR5925NOVA TICKETS INGRESSOS6009SAO PAULO62070503***6304ABCD`;
        
        await supabase
          .from('orders')
          .update({
            payment_method: 'pix',
            pix_copy_paste: dummyCopyPaste,
            payment_gateway_id: `sandbox_pix_${Date.now()}`,
          })
          .eq('id', order_id);

        return new Response(
          JSON.stringify({
            success: true,
            payment_id: `sandbox_pix_${Date.now()}`,
            pix_copy_paste: dummyCopyPaste,
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      } else {
        const last4 = card_data?.number ? card_data.number.replace(/\D/g, '').slice(-4) : '1234';

        await supabase
          .from('orders')
          .update({
            status: 'paid',
            payment_method,
            installments: payment_method === 'credit_card' ? installments : 1,
            card_last_digits: last4,
            payment_gateway_id: `sandbox_card_${Date.now()}`,
            payment_error_message: null,
          })
          .eq('id', order_id);

        if (attendees && attendees.length > 0) {
          await supabase.rpc('confirm_order_payment', {
            p_order_id: order_id,
            p_attendees: attendees,
          });
        }

        return new Response(
          JSON.stringify({ success: true, transaction_id: `sandbox_${Date.now()}` }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    // =========================================================================
    // PASSO A: Buscar ou Criar Cliente no Asaas pelo CPF/CNPJ
    // =========================================================================
    let asaasCustomerId = '';
    const findCustomerUrl = `${asaasApiUrl}/customers?cpfCnpj=${payerCpf}`;
    const findCustRes = await fetch(findCustomerUrl, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        access_token: asaasApiKey,
      },
    });

    if (findCustRes.ok) {
      const custData = await findCustRes.json();
      if (custData.data && custData.data.length > 0) {
        asaasCustomerId = custData.data[0].id;
      }
    }

    // Se o cliente não existir no Asaas, cria automaticamente
    if (!asaasCustomerId) {
      const createCustRes = await fetch(`${asaasApiUrl}/customers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          access_token: asaasApiKey,
        },
        body: JSON.stringify({
          name: payerName,
          cpfCnpj: payerCpf,
          email: payerEmail,
          mobilePhone: payerPhone || undefined,
          postalCode: postalCode || undefined,
          addressNumber: addressNumber || undefined,
          externalReference: order.user_id,
        }),
      });

      const newCustData = await createCustRes.json();
      if (!createCustRes.ok) {
        const errorDetail = newCustData?.errors?.[0]?.description || 'Erro ao cadastrar cliente no Asaas.';
        return new Response(
          JSON.stringify({ success: false, error: errorDetail }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      asaasCustomerId = newCustData.id;
    }

    // =========================================================================
    // PASSO B: Configurar Regra de Split de Pagamento
    // =========================================================================
    const organizerId = order.events?.organizer_id;
    let organizerWalletId: string | null = null;

    if (organizerId) {
      const { data: orgData } = await supabase
        .from('organizers')
        .select('wallet_id, company_name')
        .eq('id', organizerId)
        .single();

      if (orgData?.wallet_id && orgData.wallet_id.trim() !== '') {
        organizerWalletId = orgData.wallet_id.trim();
      }
    }

    const splitRules = organizerWalletId && Number(order.organizer_amount) > 0
      ? [
          {
            walletId: organizerWalletId,
            fixedValue: Number(order.organizer_amount),
          },
        ]
      : undefined;

    // =========================================================================
    // PASSO C: Criação da Cobrança (Pix ou Cartão)
    // =========================================================================
    const today = new Date().toISOString().slice(0, 10);
    const eventTitle = order.events?.title || 'Nova Tickets';

    // ---- FLUXO 1: PIX ----
    if (payment_method === 'pix') {
      const pixPaymentPayload = {
        customer: asaasCustomerId,
        billingType: 'PIX',
        value: Number(order.total_amount),
        dueDate: today,
        description: `Ingressos Pedido #${order.id.slice(0, 8)} - ${eventTitle}`,
        externalReference: order.id,
        split: splitRules,
      };

      const createPaymentRes = await fetch(`${asaasApiUrl}/payments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          access_token: asaasApiKey,
        },
        body: JSON.stringify(pixPaymentPayload),
      });

      const paymentData = await createPaymentRes.json();
      if (!createPaymentRes.ok) {
        const errorMsg = paymentData?.errors?.[0]?.description || 'Erro ao gerar cobrança Pix no Asaas.';
        return new Response(
          JSON.stringify({ success: false, error: errorMsg }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const paymentId = paymentData.id;

      // Obtém o QR Code e código Copia e Cola do Pix
      const qrRes = await fetch(`${asaasApiUrl}/payments/${paymentId}/pixQrCode`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          access_token: asaasApiKey,
        },
      });

      const qrData = await qrRes.json();
      const pixQrCode = qrData.encodedImage || null; // base64
      const pixCopyPaste = qrData.payload || null;   // código copia-e-cola

      // Atualiza a order no Supabase com os dados gerados
      await supabase
        .from('orders')
        .update({
          payment_method: 'pix',
          payment_gateway_id: paymentId,
          pix_qr_code: pixQrCode,
          pix_copy_paste: pixCopyPaste,
          payment_error_message: null,
        })
        .eq('id', order_id);

      return new Response(
        JSON.stringify({
          success: true,
          payment_id: paymentId,
          pix_qr_code: pixQrCode,
          pix_copy_paste: pixCopyPaste,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ---- FLUXO 2: CARTÃO DE CRÉDITO OU DÉBITO ----
    const isCredit = payment_method === 'credit_card';
    const cleanCardNumber = (card_data?.number || '').replace(/\D/g, '');

    const cardPaymentPayload: any = {
      customer: asaasCustomerId,
      billingType: isCredit ? 'CREDIT_CARD' : 'DEBIT_CARD',
      value: Number(order.total_amount),
      dueDate: today,
      description: `Ingressos Pedido #${order.id.slice(0, 8)} - ${eventTitle}`,
      externalReference: order.id,
      remoteIp,
      split: splitRules,
      creditCard: {
        holderName: card_data.holder_name,
        number: cleanCardNumber,
        expiryMonth: card_data.expiry_month,
        expiryYear: card_data.expiry_year.length === 2 ? `20${card_data.expiry_year}` : card_data.expiry_year,
        ccv: card_data.ccv,
      },
      creditCardHolderInfo: {
        name: payerName,
        email: payerEmail,
        cpfCnpj: payerCpf,
        postalCode: postalCode || '01310-100',
        addressNumber: addressNumber || '1',
        phone: payerPhone || '11999999999',
      },
    };

    if (isCredit && installments > 1) {
      cardPaymentPayload.installmentCount = installments;
      cardPaymentPayload.installmentValue = Number((order.total_amount / installments).toFixed(2));
    }

    const cardRes = await fetch(`${asaasApiUrl}/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        access_token: asaasApiKey,
      },
      body: JSON.stringify(cardPaymentPayload),
    });

    const cardResData = await cardRes.json();

    if (!cardRes.ok) {
      const errorMsg =
        cardResData?.errors?.[0]?.description ||
        'Cartão não autorizado pela operadora. Verifique os dados ou tente outra forma de pagamento.';

      await supabase
        .from('orders')
        .update({
          payment_error_message: errorMsg,
          payment_method,
        })
        .eq('id', order_id);

      return new Response(
        JSON.stringify({ success: false, error: errorMsg }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Se o pagamento for confirmado na hora
    if (cardResData.status === 'CONFIRMED' || cardResData.status === 'RECEIVED') {
      const last4 = cleanCardNumber.slice(-4);

      await supabase
        .from('orders')
        .update({
          status: 'paid',
          payment_method,
          installments: isCredit ? installments : 1,
          card_last_digits: last4,
          payment_gateway_id: cardResData.id,
          payment_error_message: null,
        })
        .eq('id', order_id);

      // Emite os ingressos chamando a RPC confirm_order_payment
      if (attendees && attendees.length > 0) {
        await supabase.rpc('confirm_order_payment', {
          p_order_id: order_id,
          p_attendees: attendees,
        });
      }

      return new Response(
        JSON.stringify({
          success: true,
          transaction_id: cardResData.id,
          status: cardResData.status,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Caso o cartão fique em análise pendente
    return new Response(
      JSON.stringify({
        success: true,
        transaction_id: cardResData.id,
        status: cardResData.status,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('Erro na Edge Function process-payment:', err);
    return new Response(
      JSON.stringify({ success: false, error: err.message || 'Erro interno no processamento do pagamento.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
