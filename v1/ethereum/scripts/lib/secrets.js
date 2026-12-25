// Keeps keys and RPC URLs out of the output. Errors of the RPC client can contain the URL, and the URL of a
// provider usually contains an access key.

const SECRET_NAME = /(PRIVATE_KEY|API_KEY|MNEMONIC|RPC_URL)$/;
const PLACEHOLDERS = new Set(['unnecessary']);
const MIN_LENGTH = 8;

function urlParts(value) {
  if (!URL.canParse(value)) return [];
  const url = new URL(value);
  return [
    url.href,
    url.host,
    url.hostname,
    url.username,
    url.password,
    url.pathname,
    ...url.pathname.split('/'),
    ...url.searchParams.values()
  ];
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function secretValues(env) {
  const values = Object.entries(env)
    .filter(([name, value]) => SECRET_NAME.test(name) && value && !PLACEHOLDERS.has(value))
    .flatMap(([, value]) => [value, value.replace(/^0x/i, ''), ...urlParts(value)])
    .filter((value) => value.length >= MIN_LENGTH);
  // The longest first, so that a part never breaks up the whole
  return [...new Set(values)].sort((a, b) => b.length - a.length);
}

/** The text without any value of an environment variable that holds a key or an RPC URL. */
export function hideSecrets(text, env = process.env) {
  return secretValues(env).reduce(
    (result, secret) => result.replace(new RegExp(escapeRegExp(secret), 'gi'), '[hidden]'),
    String(text)
  );
}

/** One line for an error and one for each cause, without keys and RPC URLs. */
export function describeError(error, env = process.env) {
  const lines = [];
  for (let current = error; current && lines.length < 5; current = current.cause) {
    lines.push(String(current.shortMessage ?? current.message ?? current));
  }
  return hideSecrets([...new Set(lines)].join('\n   caused by: '), env);
}
