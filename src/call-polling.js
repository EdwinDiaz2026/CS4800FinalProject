/** Polling adapter with bounded requests and database-backed leases. */
export class CallPolling {
  constructor(eventsUrl) {
    this.url = new URL(eventsUrl, location.origin);
    this.closed = false;
    this.cursor = 0;
    this.controller = new AbortController();
    // Install handlers before delivering the first response.
    this.timer = setTimeout(() => void this.poll(true), 0);
  }

  async poll(join = false) {
    try {
      const url = new URL(this.url);
      url.pathname = `/api/calls/${join ? 'join' : 'poll'}`;
      url.searchParams.set('cursor', this.cursor);
      const timeout = setTimeout(() => this.controller.abort(), 15000);
      let response;
      let data;
      try {
        response = await fetch(url, {
          method: 'POST',
          signal: this.controller.signal,
        });
        data = await response.json();
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) {
        throw new Error(data.message || 'Meeting connection lost.');
      }
      if (this.closed) {
        return;
      }
      this.cursor = data.cursor;
      for (const message of data.messages) {
        this.onmessage?.({data: JSON.stringify(message)});
      }
      if (!this.closed) {
        this.timer = setTimeout(() => void this.poll(), 2000);
      }
    } catch (error) {
      if (!this.closed) {
        this.onerror?.(error);
        this.close();
      }
    }
  }

  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    clearTimeout(this.timer);
    this.controller.abort();
    const url = new URL(this.url);
    url.pathname = '/api/calls/leave';
    // Abrupt tab/process loss is handled by the server's 45-second lease.
    void fetch(url, {method: 'POST', keepalive: true}).catch(() => {});
  }
}
