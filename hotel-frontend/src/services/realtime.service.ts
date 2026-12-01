import {
  io,
  type Socket,
} from 'socket.io-client';

const SOCKET_URL =
  import.meta.env.VITE_SOCKET_URL ??
  'http://localhost:3000/realtime';

let socket: Socket | null = null;

let socketAccessToken: string | null = null;

const REALTIME_EVENTS = {
  'payment:success':
    'realtime:payment-success',

  'booking:confirmed':
    'realtime:booking-confirmed',

  'booking:cancelled':
    'realtime:booking-cancelled',

  'booking:checked_in':
    'realtime:booking-checked-in',

  'booking:checked_out':
    'realtime:booking-checked-out',

  'booking:room_transferred':
    'realtime:booking-room-transferred',

  'notification:new':
    'realtime:notification-new',
} as const;

export function connectRealtime(
  accessToken: string,
): Socket {
  const token = accessToken.trim();

  if (!token) {
    throw new Error(
      'Không có access token để kết nối realtime.',
    );
  }

  if (
    socket &&
    socketAccessToken === token
  ) {
    if (
      !socket.connected &&
      !socket.active
    ) {
      socket.auth = {
        token,
      };

      socket.connect();
    }

    return socket;
  }

  disconnectRealtime();

  const newSocket = io(
    SOCKET_URL,
    {
      auth: {
        token,
      },

      transports: [
        'websocket',
        'polling',
      ],

      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000,
    },
  );

  socket = newSocket;
  socketAccessToken = token;

  for (
    const [
      serverEvent,
      browserEvent,
    ] of Object.entries(REALTIME_EVENTS)
  ) {
    newSocket.on(
      serverEvent,
      (payload: unknown) => {
        window.dispatchEvent(
          new CustomEvent(
            browserEvent,
            {
              detail: payload,
            },
          ),
        );
      },
    );
  }

  newSocket.on(
    'connect',
    () => {
      console.log(
        'Socket connected:',
        newSocket.id,
      );
    },
  );

  newSocket.on(
    'connection:ready',
    (payload: unknown) => {
      console.log(
        'Realtime ready:',
        payload,
      );
    },
  );

  newSocket.on(
    'connection:error',
    (error: unknown) => {
      console.error(
        'Realtime authentication error:',
        error,
      );
    },
  );

  newSocket.on(
    'connect_error',
    (error: Error) => {
      console.error(
        'Socket connection error:',
        error.message,
      );
    },
  );

  return newSocket;
}

export function getRealtimeSocket():
  Socket | null {
  return socket;
}

export function disconnectRealtime(): void {
  const currentSocket = socket;

  socket = null;
  socketAccessToken = null;

  if (!currentSocket) {
    return;
  }

  currentSocket.removeAllListeners();
  currentSocket.disconnect();
}