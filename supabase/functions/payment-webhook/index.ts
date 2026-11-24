// =============================================================================
// EDGE FUNCTION: payment-webhook
// Descrição: Recebe webhooks de pagamento (Pix / Cartão / Boleto) do gateway Asaas
// e dispara a emissão de ingressos no Supabase em tempo real com idempotência.
// =============================================================================

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

serve(async (req: Request) => {
  // Apenas aceita requisições do tipo POST
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Método não permitido' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const webhookToken = Deno.env.get('ASAAS_WEBHOOK_TOKEN') || Deno.env.get('ASAAS_WEBHOOK_SECRET') || '';

    // Validação de segurança via header 'asaas-access-token'
    const receivedToken = req.headers.get('asaas-access-token');
    if (webhookToken && receivedToken !== webhookToken) {
      console.warn('Tentativa de acesso com token de webhook Asaas inválido.');
      return new Response(JSON.stringify({ error: 'Acesso não autorizado' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const payload = await req.json();
    console.log('Webhook Asaas recebido:', payload.event, payload.payment?.id);

    const eventType = payload.event; // 'PAYMENT_RECEIVED' | 'PAYMENT_CONFIRMED'
    const payment = payload.payment;

    if (!payment) {
      return new Response(JSON.stringify({ error: 'Payload sem objeto de pagamento' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Apenas eventos de pagamento concluído (PIX recebido, Cartão aprovado)
    if (eventType !== 'PAYMENT_CONFIRMED' && eventType !== 'PAYMENT_RECEIVED') {
      return new Response(JSON.stringify({ received: true, ignored: true, reason: `Evento ${eventType} não conclusivo` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const orderId = payment.externalReference;
    const paymentId = payment.id;

    // 1. Localiza o pedido correspondente por externalReference ou payment_gateway_id
    let query = supabase.from('orders').select('*, order_items(*), profiles(*)');

    if (orderId) {
      query = query.eq('id', orderId);
    } else {
      query = query.eq('payment_gateway_id', paymentId);
    }

    const { data: order, error: orderError } = await query.maybeSingle();

    if (orderError || !order) {
      console.error('Pedido não encontrado para o webhook:', orderId, paymentId);
      return new Response(JSON.stringify({ received: true, error: 'Pedido não encontrado' }), {
        status: 200, // Retorna 200 para evitar retentativas infinitas de pedidos inexistentes
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // 2. Se já estiver pago, verifica se os ingressos já foram gerados (Idempotência)
    if (order.status === 'paid') {
      const { data: existingTickets } = await supabase
        .from('tickets')
        .select('id')
        .eq('order_id', order.id);

      if (existingTickets && existingTickets.length > 0) {
        return new Response(JSON.stringify({ received: true, already_processed: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    // 3. Atualiza o status do pedido para 'paid'
    await supabase
      .from('orders')
      .update({
        status: 'paid',
        payment_gateway_id: paymentId,
        payment_error_message: null,
      })
      .eq('id', order.id);

    // 4. Emite os ingressos se ainda não foram gerados
    const { data: existingTickets } = await supabase
      .from('tickets')
      .select('id')
      .eq('order_id', order.id);

    if (!existingTickets || existingTickets.length === 0) {
      // Monta participantes padrão a partir dos itens do pedido e perfil do comprador
      const buyerName = order.profiles?.full_name || 'Participante';
      const buyerEmail = order.profiles?.email || 'contato@novatickets.com';

      const attendeesPayload = (order.order_items || []).map((item: any) => ({
        batch_id: item.batch_id,
        attendees: Array.from({ length: item.quantity }).map(() => ({
          name: buyerName,
          cpf: '000.000.000-00',
          email: buyerEmail,
        })),
      }));

      if (attendeesPayload.length > 0) {
        const { error: rpcErr } = await supabase.rpc('confirm_order_payment', {
          p_order_id: order.id,
          p_attendees: attendeesPayload,
        });

        if (rpcErr) {
          console.error('Erro ao emitir ingressos no webhook:', rpcErr);
        } else {
          console.log(`Ingressos emitidos com sucesso via Webhook para o pedido #${order.id}`);
        }
      }
    }

    console.log(`Pedido #${order.id} confirmado com sucesso via Webhook Asaas.`);

    return new Response(JSON.stringify({ received: true, order_id: order.id }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('Erro inesperado no payment-webhook:', err);
    return new Response(JSON.stringify({ received: false, error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
