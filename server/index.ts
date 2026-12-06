import express from 'express';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { ClientToServerEvents, ServerToClientEvents } from '../shared/types.js';
import { GameManager } from './gameManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents>(server, {
  cors: {
    origin: '*',
  },
});

const PORT = Number(process.env.PORT || 3001);

function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const addresses: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push(net.address);
      }
    }
  }
  return addresses;
}

const manager = new GameManager({
  onRoomUpdate: (roomCode) => {
    const publicState = manager.getPublicState(roomCode);
    if (!publicState) return;
    io.to(roomCode).emit('room:state', publicState);

    for (const { playerId, socketId } of manager.getRoomPlayerSockets(roomCode)) {
      const personal = manager.getPersonalState(roomCode, playerId);
      if (personal) {
        io.to(socketId).emit('player:personal', personal);
      }
    }
  },
  onSoundCue: (roomCode, cue) => {
    io.to(roomCode).emit('sound:cue', { cue });
  },
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: Date.now() });
});

app.get('/api/network-info', (_req, res) => {
  res.json({ lanIps: getLanAddresses(), port: PORT });
});

// Serve production built frontend if present
const clientDistPath = path.resolve(__dirname, '../client');
app.use(express.static(clientDistPath));

io.on('connection', (socket) => {
  socket.on('room:create', (payload, cb) => {
    try {
      const result = manager.createRoom(socket.id, payload.hostName, payload.hostRole, payload.config);
      socket.join(result.roomCode);
      const state = manager.getPublicState(result.roomCode);
      if (state) socket.emit('room:state', state);
      if (result.playerId) {
        const personal = manager.getPersonalState(result.roomCode, result.playerId);
        if (personal) socket.emit('player:personal', personal);
      }
      cb({ ok: true, ...result });
    } catch {
      cb({ ok: false, error: 'ルームの作成に失敗しました。' });
    }
  });

  socket.on('room:join', (payload, cb) => {
    const res = manager.joinRoom(socket.id, payload.roomCode, payload.playerName, payload.token);
    if (!res.ok) {
      cb(res);
      return;
    }
    socket.join(res.roomCode);
    const state = manager.getPublicState(res.roomCode);
    if (state) socket.emit('room:state', state);
    const personal = manager.getPersonalState(res.roomCode, res.playerId);
    if (personal) socket.emit('player:personal', personal);
    cb(res);
  });

  socket.on('room:join_monitor', (payload, cb) => {
    const res = manager.joinMonitor(socket.id, payload.roomCode, payload.token);
    if (!res.ok) {
      cb(res);
      return;
    }
    socket.join(res.roomCode);
    const state = manager.getPublicState(res.roomCode);
    if (state) socket.emit('room:state', state);
    cb(res);
  });

  socket.on('room:update_config', ({ roomCode, config }) => {
    const err = manager.updateConfig(socket.id, roomCode, config);
    if (err) socket.emit('room:error', { message: err });
  });

  socket.on('room:kick_player', ({ roomCode, targetPlayerId }) => {
    const { kickedSocketId, error } = manager.kickPlayer(socket.id, roomCode, targetPlayerId);
    if (error) {
      socket.emit('room:error', { message: error });
      return;
    }
    if (kickedSocketId) {
      io.to(kickedSocketId).emit('room:kicked');
      const targetSocket = io.sockets.sockets.get(kickedSocketId);
      targetSocket?.leave(roomCode.trim().toUpperCase());
    }
  });

  socket.on('game:start', ({ roomCode }) => {
    const err = manager.startGame(socket.id, roomCode);
    if (err) socket.emit('room:error', { message: err });
  });

  socket.on('game:force_countdown', ({ roomCode }) => {
    const err = manager.forceStartCountdown(socket.id, roomCode);
    if (err) socket.emit('room:error', { message: err });
  });

  socket.on('game:next_round', ({ roomCode }) => {
    const err = manager.nextRound(socket.id, roomCode);
    if (err) socket.emit('room:error', { message: err });
  });

  socket.on('game:reset_to_lobby', ({ roomCode }) => {
    const err = manager.resetToLobby(socket.id, roomCode);
    if (err) socket.emit('room:error', { message: err });
  });

  socket.on('player:press', ({ roomCode }) => {
    manager.pressButton(socket.id, roomCode);
  });

  socket.on('player:release', ({ roomCode }) => {
    manager.releaseButton(socket.id, roomCode);
  });

  socket.on('disconnect', () => {
    manager.handleDisconnect(socket.id);
  });
});

// SPA fallback for production
app.get('*', (_req, res) => {
  res.sendFile(path.join(clientDistPath, 'index.html'));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Time Auction] Server listening on http://localhost:${PORT}`);
  const lanIps = getLanAddresses();
  if (lanIps.length > 0) {
    console.log(`[Time Auction] LAN access: http://${lanIps[0]}:${PORT}`);
  }
});
