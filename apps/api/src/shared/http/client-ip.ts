import { BlockList, isIP } from 'node:net';

/** RFC 6598 shared address space, which tailnets use for their peers. */
export const RFC6598_CIDR = '100.64.0.0/10';

/** RFC 1918, RFC 6598 and loopback: the only clients allowed to sign in over plain HTTP. */
export const DEFAULT_PLAIN_HTTP_CLIENTS: readonly string[] = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  RFC6598_CIDR,
  '127.0.0.0/8',
  '::1/128',
];

const family = (ip: string): 'ipv4' | 'ipv6' => (isIP(ip) === 6 ? 'ipv6' : 'ipv4');
/** `::ffff:10.0.0.1` is how a dual-stack socket reports an IPv4 peer. */
const unmap = (ip: string): string =>
  ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;

/** True when `ip` is inside one of `cidrs`; anything that is not an IP is outside. */
export function isPrivateClient(ip: string, cidrs: readonly string[]): boolean {
  const addr = unmap(ip.trim());
  if (isIP(addr) === 0) return false;
  const list = new BlockList();
  for (const cidr of cidrs) {
    const [net = '', bits = ''] = cidr.split('/');
    list.addSubnet(net, Number(bits), family(net));
  }
  return list.check(addr, family(addr));
}

/** The last X-Forwarded-For hop that is not one of our proxies; headers count only from a proxy. */
export function clientIp(
  remoteAddr: string,
  forwardedFor: string | undefined,
  trustedProxies: readonly string[],
): string {
  if (forwardedFor === undefined || !isPrivateClient(remoteAddr, trustedProxies)) return remoteAddr;
  const hops = forwardedFor.split(',').map((h) => h.trim());
  return hops.findLast((h) => !isPrivateClient(h, trustedProxies)) ?? remoteAddr;
}

/** Proxies append to X-Forwarded-Proto, so only the last value is ours. */
export function requestIsHttps(
  remoteAddr: string,
  forwardedProto: string | undefined,
  trustedProxies: readonly string[],
): boolean {
  const proto = forwardedProto?.split(',').at(-1)?.trim().toLowerCase();
  return proto === 'https' && isPrivateClient(remoteAddr, trustedProxies);
}
