import type {
  ClientWsMessage,
  PlayerProfile,
  ServerWsMessage,
} from './types';

export type NetworkStatus = 'disconnected' | 'connecting' | 'connected';

export interface NetworkCallbacks {
  onMessage?: (msg: ServerWsMessage) => void;
  onStatusChange?: (status: NetworkStatus) => void;
}

export class PoolNetworkClient {
  private ws: WebSocket | null = null;
  private status: NetworkStatus = 'disconnected';
  private callbacks: NetworkCallbacks;

  constructor(callbacks: NetworkCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public getStatus(): NetworkStatus {
    return this.status;
  }

  private setStatus(status: NetworkStatus): void {
    this.status = status;
    this.callbacks.onStatusChange?.(status);
  }

  public connect(profile: PlayerProfile): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({
        type: 'hello',
        playerId: profile.id,
        name: profile.name,
        cueSkin: profile.equippedCue,
        tableModel: profile.equippedTableModel,
      });
      return Promise.resolve();
    }

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    this.setStatus('connecting');

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.setStatus('connected');
        this.send({
          type: 'hello',
          playerId: profile.id,
          name: profile.name,
          cueSkin: profile.equippedCue,
        });
        resolve();
      });

      ws.addEventListener('message', (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as ServerWsMessage;
          this.callbacks.onMessage?.(msg);
        } catch {
          // Ignore malformed payloads
        }
      });

      ws.addEventListener('close', () => {
        if (this.ws === ws) {
          this.ws = null;
          this.setStatus('disconnected');
        }
      });

      ws.addEventListener('error', (err) => {
        this.setStatus('disconnected');
        reject(err);
      });
    });
  }

  public send(msg: ClientWsMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  public disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setStatus('disconnected');
  }
}
