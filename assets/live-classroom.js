'use strict';

const myRoadLive = (() => {
  const base = 'https://yeqjjzxopfhtqnbcxqot.supabase.co';
  const publishableKey = 'sb_publishable_zhOcn_liYMxE1wnYLdvOfg_XR0Cosdx';

  async function request(op, room, access, body = {}, { keepalive = false } = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let response;
    try {
      response = await fetch(base + '/rest/v1/rpc/my_road_live', {
        method: 'POST',
        headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_op: op, p_room: room, p_access: access, p_body: body }),
        signal: controller.signal,
        keepalive,
      });
    } catch {
      throw new Error('live_connection');
    } finally {
      clearTimeout(timeout);
    }
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.code === 'P0001' ? result.message : 'live_connection');
    return result;
  }

  function listen(room, refresh) {
    const url = new URL(base.replace('https:', 'wss:') + '/realtime/v1/websocket');
    url.searchParams.set('apikey', publishableKey);
    url.searchParams.set('vsn', '1.0.0');
    const topic = 'realtime:my-road:' + room;
    let socket;
    let closed = false;
    let retry;
    let heartbeat;
    let pendingHeartbeat;
    let nextRef = 1;

    function connect() {
      socket = new WebSocket(url);
      const joinRef = String(nextRef++);
      const send = (event, target, payload, ref) => {
        socket.send(JSON.stringify({ topic: target, event, payload, ref, join_ref: target === topic ? joinRef : null }));
      };
      socket.addEventListener('open', () => {
        send('phx_join', topic, { config: { broadcast: { self: false }, presence: { enabled: false }, private: false } }, joinRef);
        heartbeat = setInterval(() => {
          if (socket.readyState !== WebSocket.OPEN) return;
          if (pendingHeartbeat) {
            socket.close();
            return;
          }
          pendingHeartbeat = String(nextRef++);
          send('heartbeat', 'phoenix', {}, pendingHeartbeat);
        }, 25000);
      });
      socket.addEventListener('message', (event) => {
        if (typeof event.data !== 'string') return;
        const message = JSON.parse(event.data);
        if (message.event === 'phx_reply') {
          if (message.ref === pendingHeartbeat) pendingHeartbeat = null;
          if (message.ref === joinRef && message.payload.status === 'ok') refresh();
          if (message.ref === joinRef && message.payload.status !== 'ok') socket.close();
        }
        if (message.topic === topic && message.event === 'broadcast' && message.payload.event === 'changed') refresh();
        if (message.topic === topic && ['phx_error', 'phx_close'].includes(message.event)) socket.close();
      });
      socket.addEventListener('close', () => {
        clearInterval(heartbeat);
        pendingHeartbeat = null;
        if (!closed) retry = setTimeout(connect, 4000);
      });
    }

    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(heartbeat);
      socket?.close();
    };
  }

  return { request, listen };
})();
