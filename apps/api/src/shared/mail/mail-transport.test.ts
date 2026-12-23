import { createServer, type Server } from 'node:net';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogMailTransport, MailRejectedError, type MailMessage } from './mail-transport.js';
import { createSmtpTransport } from './smtp.js';

const msg: MailMessage = {
  to: 'jo@example.com',
  replyTo: null,
  subject: 'Invoice INV-000001',
  text: 'SECRET BODY',
  html: '<p>SECRET BODY</p>',
  attachments: [],
};

/** A tiny SMTP server that answers RCPT TO with `rcpt` (e.g. `550 5.1.1 no such user`). */
function smtpServer(rcpt: string): Promise<{ server: Server; url: string }> {
  const server = createServer((sock) => {
    sock.write('220 test ESMTP\r\n');
    let buf = '';
    let data = false;
    sock.on('data', (chunk: Buffer) => {
      buf += chunk.toString();
      let i: number;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (data) {
          if (line === '.') {
            data = false;
            sock.write('250 2.0.0 queued as abc\r\n');
          }
          continue;
        }
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO' || verb === 'HELO') sock.write('250 test\r\n');
        else if (verb === 'MAIL') sock.write('250 ok\r\n');
        else if (verb === 'RCPT') sock.write(`${rcpt}\r\n`);
        else if (verb === 'DATA') {
          data = true;
          sock.write('354 go\r\n');
        } else if (verb === 'QUIT') sock.end('221 bye\r\n');
        else sock.write('250 ok\r\n');
      }
    });
    sock.on('error', () => undefined);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
      resolve({ server, url: `smtp://127.0.0.1:${String(port)}` });
    });
  });
}

let servers: Server[] = [];
afterEach(() => {
  for (const s of servers) s.close();
  servers = [];
});

const transportFor = async (rcpt: string) => {
  const { server, url } = await smtpServer(rcpt);
  servers.push(server);
  return createSmtpTransport({ url, from: 'Shop <shop@example.com>' });
};

describe('MailTransport', () => {
  it('the SMTP adapter sends, maps a 550 to MailRejectedError and a 421 to a plain error', async () => {
    const ok = await transportFor('250 ok');
    expect((await ok.send(msg)).messageId).toMatch(/@/);
    const rejected = await transportFor('550 5.1.1 no such user');
    const err550 = await rejected.send(msg).catch((e: unknown) => e);
    expect(err550).toBeInstanceOf(MailRejectedError);
    expect((err550 as MailRejectedError).response).toMatch(/550 5\.1\.1 no such user/);
    const busy = await transportFor('421 try later');
    const err421 = await busy.send(msg).catch((e: unknown) => e);
    expect(err421).toBeInstanceOf(Error);
    expect(err421).not.toBeInstanceOf(MailRejectedError);
  });

  it('the log transport never logs the body', async () => {
    const lines: string[] = [];
    const log = pino({ level: 'info' }, { write: (s: string) => lines.push(s) });
    const t = createLogMailTransport(log);
    expect(t.kind).toBe('log');
    await t.send(msg);
    const out = lines.join('');
    expect(out).toContain('jo@example.com');
    expect(out).toContain('Invoice INV-000001');
    expect(out).not.toContain('SECRET BODY');
  });
});
