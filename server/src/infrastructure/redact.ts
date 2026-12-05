/**
 * Turns a connection string into something safe to log: scheme and host(s)
 * only. Credentials, database path and query options are dropped.
 *
 *   mongodb+srv://user:pass@cluster0.ab1cd.mongodb.net/eventra?retryWrites=true
 *   -> mongodb+srv://cluster0.ab1cd.mongodb.net
 */
export function redactConnectionString(uri: string): string {
  const match = /^([a-z][a-z0-9+.-]*:\/\/)(?:[^@/]*@)?([^/?#]*)/i.exec(uri);
  return match ? `${match[1]}${match[2]}` : '[unparseable connection string]';
}
